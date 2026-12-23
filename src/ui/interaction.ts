/**
 * Interaction on the drawing sheet.
 *
 * Pointer Events handle picking, drags and direct touchscreen gestures. Wheel
 * and trackpad gestures use the shared navigation router. Drags use the store's
 * beginLive/live/endLive so the whole movement counts as one undo step, and
 * redrawing is always deferred by the renderer.
 */
import type { RendererApi } from "@/app/context";
import { desktopBridge } from "@/app/desktop";
import {
  connectNodes,
  createJunction,
  deleteEntity,
  findInline,
  findNode,
  findSegment,
  FACINGS,
  faceNode,
  findTable,
  nodeDegree,
  segmentPath,
} from "@/core/doc";
import { projectPolyline, snapTo } from "@/core/geometry";
import { equipmentForNode, isCableEquipmentInstance } from "@/core/equipment";
import type { Store } from "@/core/store";
import type { Facing } from "@/core/doc";
import type { EntityType, Point, Selection } from "@/core/types";
import type { Translate } from "@/i18n";
import { notePointer } from "./pointer";
import { settleSheetDrop } from "./separate";
import { isDialogOpen } from "./dialogs";
import { deepActiveElement, isComposingKey, isTypingEvent } from "./focus";
import { attachNavigation } from "./navigation";
import { onViewModeChange } from "./viewmode";

/** Node snap radius, in screen pixels, converted through the zoom. */
const SNAP_RADIUS_PX = 14;
/** Below this threshold the movement counts as a click, not a drag. */
const DRAG_THRESHOLD_PX = 3;
/** How far a node has to be dragged before its corners take the direction from it. */
const TURN_AFTER = 12;
const ENTITY_TYPES: readonly string[] = ["node", "segment", "inline", "table"];

type DragKind = "node" | "table" | "inline" | "bend";

interface DragState {
  pointerId: number;
  kind: DragKind;
  id: string;
  /** which bend of the branch, when the thing being dragged is one */
  bend?: number;
  /** offset between pointer and element origin, in document coordinates */
  ox: number;
  oy: number;
  /** where the element started, so the direction of the drag can be read off it */
  fx: number;
  fy: number;
  /** starting position on screen, for the drag threshold */
  sx: number;
  sy: number;
  /** true once the continuous edit has been started on the store */
  live: boolean;
}

interface PanState {
  pointerId: number;
  x: number;
  y: number;
}

interface PinchState {
  distance: number;
  mid: Point;
}

export function attachInteraction(opts: {
  store: Store;
  renderer: RendererApi;
  svg: SVGSVGElement;
  t: Translate;
  onContextMenu: (target: Selection | null, world: Point, ev: MouseEvent, bendIndex?: number) => void;
  /** double click on the sheet: opens in-place editing for the element hit */
  onEdit?: (ev: MouseEvent) => void;
  /** a short message for the person: a drop that could not be nudged clear */
  notify?: (message: string) => void;
  /** a click on a fuse slot of a direct equipment block */
  onEquipmentSlot?: (nodeId: string, slotId: string) => void;
}): () => void {
  const { store, renderer, svg, t } = opts;

  /** Active pointers in screen coordinates, used to recognize a pinch. */
  const pointers = new Map<number, Point>();
  /** The last click, so a double click can be spotted without relying on the DOM. */
  let lastClick = { time: 0, x: 0, y: 0 };
  let drag: DragState | null = null;
  let pan: PanState | null = null;
  let pinch: PinchState | null = null;
  let pointerScreen: Point | null = null;
  let hoverScreen: Point | null = null;
  let hoverFrame: number | null = null;

  /** Node the branch being drawn carries on from. */
  let branchPrev: string | null = null;
  /** Node born during this drawing session: if it stays isolated it goes on exit. */
  let branchNew: string | null = null;

  /* ---------------- utilità ---------------- */

  const snapRadius = (): number => SNAP_RADIUS_PX / (store.view.k || 1);
  const snap = (v: number): number => snapTo(v, store.snapEnabled);

  const selectionFromTarget = (target: EventTarget | null): Selection | null => {
    const el = target instanceof Element ? target.closest("[data-ent]") : null;
    const type = el?.getAttribute("data-ent") ?? "";
    const id = el?.getAttribute("data-id") ?? "";
    if (!id || !ENTITY_TYPES.includes(type)) return null;
    return { type: type as EntityType, id };
  };

  /**
   * One of the buttons that point a connector. Pressing it is an edit and not a
   * pick, so it is looked for before anything else and changes no selection:
   * the connector stays selected and the buttons stay where they are, which is
   * what lets the four be tried one after another.
   */
  const facingFromTarget = (target: EventTarget | null): { id: string; facing: Facing } | null => {
    const el = target instanceof Element ? target.closest('[data-ent="facing"]') : null;
    const id = el?.getAttribute("data-id") ?? "";
    const facing = el?.getAttribute("data-facing") ?? "";
    return id && (FACINGS as readonly string[]).includes(facing) ? { id, facing: facing as Facing } : null;
  };

  /** The bend handle under the pointer, if the pointer is on one. */
  const bendFromTarget = (target: EventTarget | null): { seg: string; index: number } | null => {
    const el = target instanceof Element ? target.closest('[data-ent="bend"]') : null;
    const seg = el?.getAttribute("data-id") ?? "";
    const index = Number(el?.getAttribute("data-bend"));
    return seg && Number.isInteger(index) ? { seg, index } : null;
  };

  const setHover = (id: string | null): void => {
    if (renderer.hoverNodeId === id) return;
    renderer.hoverNodeId = id;
    renderer.requestOverlayRedraw();
  };

  const worldAt = (screen: Point): Point => renderer.screenToWorld({ clientX: screen.x, clientY: screen.y });

  const clearPointer = (): void => {
    pointerScreen = null;
    hoverScreen = null;
    notePointer(null);
    setHover(null);
    if (renderer.branchPreviewTo) {
      renderer.branchPreviewTo = null;
      renderer.requestOverlayRedraw();
    }
  };

  const updateBranchPreview = (world: Point): void => {
    setHover(renderer.nodeNear(world, snapRadius()));
    if (branchPrev) {
      renderer.branchPreviewTo = world;
      renderer.requestOverlayRedraw();
    }
  };

  /**
   * Keep held elements stationary in document coordinates while the camera
   * moves. The next pointer move then continues the same drag from there.
   */
  const navigate = (anchor: Point, changeView: () => void): void => {
    const held = drag ? pointers.get(drag.pointerId) : undefined;
    const before = held && worldAt(held);
    const view = store.view;
    changeView();
    if (store.view === view) return;
    if (drag && held && before) {
      const after = worldAt(held);
      drag.ox += after.x - before.x;
      drag.oy += after.y - before.y;
    }
    lastClick.time = 0;
    const screen = pointerScreen ?? anchor;
    if (
      !pointerScreen &&
      !drag &&
      !pinch &&
      !pan &&
      !svg.contains(document.elementFromPoint(screen.x, screen.y))
    ) {
      clearPointer();
      return;
    }
    const world = worldAt(screen);
    notePointer(world);
    if (!store.readOnly && store.tool === "branch") updateBranchPreview(world);
    else if (!drag && !pinch) {
      hoverScreen = screen;
      if (hoverFrame !== null) return;
      // The deferred redraw moves the SVG hit targets with the camera. Read
      // them afterwards, using the latest pointer position in this frame.
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = null;
        const at = pointerScreen ?? hoverScreen;
        if (!at || drag || pinch || store.tool === "branch") return;
        const hit = document.elementFromPoint(at.x, at.y);
        const node = svg.contains(hit) ? hit?.closest('[data-ent="node"]') : null;
        setHover(node?.getAttribute("data-id") ?? null);
      });
    }
  };

  const panBy = (dx: number, dy: number, anchor: Point): void => {
    if (!dx && !dy) return;
    navigate(anchor, () => {
      const view = store.view;
      store.setView({ x: view.x + dx, y: view.y + dy, k: view.k });
    });
  };

  const releaseCapture = (pointerId: number): void => {
    try {
      if (svg.hasPointerCapture(pointerId)) svg.releasePointerCapture(pointerId);
    } catch {
      // some browsers throw if the pointer was already released, which is harmless
    }
  };

  /** A node just placed and still unconnected: removing it loses nothing. */
  const isDisposableJunction = (id: string): boolean => {
    const n = findNode(store.doc, id);
    return !!n && n.kind === "junction" && !n.name && nodeDegree(store.doc, id) === 0;
  };

  /* ---------------- branch tool ---------------- */

  /**
   * Entering the branch tool resumes from the selected node, which is how the
   * right-click menu starts drawing ("start a branch here") without needing an
   * API of its own. An isolated, unnamed node is almost always the one the menu
   * just created, so it counts as removable.
   */
  const startBranch = (): void => {
    const sel = store.selection;
    branchPrev = sel && sel.type === "node" && findNode(store.doc, sel.id) ? sel.id : null;
    branchNew = branchPrev && isDisposableJunction(branchPrev) ? branchPrev : null;
    renderer.branchPreviewTo = null;
  };

  const finishBranch = (): void => {
    const orphan = branchPrev;
    branchPrev = null;
    renderer.branchPreviewTo = null;
    if (orphan && orphan === branchNew && isDisposableJunction(orphan)) {
      const sel = store.selection;
      if (sel && sel.type === "node" && sel.id === orphan) store.select(null);
      store.edit((doc) => deleteEntity(doc, "node", orphan), "branch-cancel");
    }
    branchNew = null;
  };

  const branchBlocked = (id: string | null): boolean => {
    const equipment = id ? equipmentForNode(store.doc, id) : undefined;
    return !!equipment && isCableEquipmentInstance(equipment);
  };

  /** One click of the branch tool: snaps to or creates a node and links it to the previous one. */
  const branchStep = (world: Point): void => {
    const nearId = renderer.nodeNear(world, snapRadius());
    if (branchBlocked(nearId) || branchBlocked(branchPrev)) {
      opts.notify?.(t("equipment.ownershipConflict"));
      return;
    }
    let targetId = nearId;
    store.edit((doc) => {
      if (!targetId) {
        const created = createJunction(doc, snap(world.x), snap(world.y));
        targetId = created.id;
        branchNew = created.id;
      } else if (targetId !== branchPrev) {
        branchNew = null;
      }
      if (branchPrev && branchPrev !== targetId) connectNodes(doc, branchPrev, targetId);
    }, "branch");
    if (!targetId) return;
    branchPrev = targetId;
    renderer.branchPreviewTo = world;
    store.select({ type: "node", id: targetId });
    renderer.requestOverlayRedraw();
  };

  /* ---------------- gesti ---------------- */

  const cancelGestures = (): void => {
    if (drag) {
      const held = drag;
      drag = null;
      if (held.live) {
        store.cancelLive();
        renderer.endLiveDrag();
      }
      releaseCapture(held.pointerId);
    }
    if (pan) {
      const held = pan;
      pan = null;
      releaseCapture(held.pointerId);
    }
    pinch = null;
    pointers.clear();
    if (hoverFrame !== null) cancelAnimationFrame(hoverFrame);
    hoverFrame = null;
    clearPointer();
  };

  const pinchGeometry = (): PinchState | null => {
    const [a, b] = Array.from(pointers.values());
    if (!a || !b) return null;
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  };

  /** A second finger cancels the gesture in progress and switches to zoom plus pan. */
  const beginPinch = (): void => {
    if (drag) {
      const held = drag;
      drag = null;
      if (held.live) {
        store.endLive("move");
        renderer.endLiveDrag();
      }
      releaseCapture(held.pointerId);
    }
    if (pan) {
      const held = pan;
      pan = null;
      releaseCapture(held.pointerId);
    }
    pinch = pinchGeometry();
  };

  const updatePinch = (): void => {
    const next = pinchGeometry();
    if (!pinch || !next) return;
    if (pinch.distance > 0 && next.distance > 0) {
      renderer.zoomBy(next.distance / pinch.distance, next.mid);
    }
    const view = store.view;
    store.setView({
      x: view.x + (next.mid.x - pinch.mid.x),
      y: view.y + (next.mid.y - pinch.mid.y),
      k: view.k,
    });
    pinch = next;
  };

  /* ---------------- gestori ---------------- */

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button === 2) return; // il tasto destro è servito dall'evento contextmenu

    pointerScreen = { x: ev.clientX, y: ev.clientY };
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size >= 2) {
      beginPinch();
      return;
    }

    const middleOrAlt = ev.button === 1 || (ev.button === 0 && ev.altKey);
    if (middleOrAlt) {
      ev.preventDefault(); // suppress autoscroll and preserve any active text editor
      lastClick.time = 0;
      pan = { pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY };
      svg.setPointerCapture(ev.pointerId);
      return;
    }
    if (ev.button !== 0) return;

    // an edit in progress is closed before acting on the sheet
    const active = deepActiveElement();
    if (active && active !== document.body) active.blur();

    const slot = ev.target instanceof Element ? ev.target.closest('[data-ent="equipment-slot"]') : null;
    if (slot) {
      const nodeId = slot.getAttribute("data-id") ?? "";
      const slotId = slot.getAttribute("data-slot") ?? "";
      if (!store.readOnly && opts.onEquipmentSlot && nodeId && slotId) {
        lastClick.time = 0;
        opts.onEquipmentSlot(nodeId, slotId);
        return;
      }
      if (store.readOnly && nodeId) {
        const target: Selection = { type: "node", id: nodeId };
        if (ev.ctrlKey || ev.metaKey) {
          lastClick.time = 0;
          store.toggle(target);
        } else store.select(target);
        return;
      }
    }

    // The double click is recognized here rather than through the browser's
    // `dblclick`: the sheet is redrawn between the two clicks, so `dblclick`
    // bubbles to the SVG and loses the element that was hit. The first
    // `pointerdown`, by contrast, still has the real element under it.
    const now = ev.timeStamp;
    const isSecondClick =
      ev.button === 0 &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      lastClick.time > 0 &&
      now - lastClick.time < 400 &&
      Math.abs(ev.clientX - lastClick.x) < 6 &&
      Math.abs(ev.clientY - lastClick.y) < 6;
    lastClick = { time: now, x: ev.clientX, y: ev.clientY };
    if (!store.readOnly && isSecondClick && store.tool === "select") {
      lastClick.time = 0; // un terzo clic non riapre l'editor
      opts.onEdit?.(ev);
      return;
    }

    const world = renderer.screenToWorld(ev);

    if (!store.readOnly && store.tool === "branch") {
      branchStep(world);
      return;
    }

    // Pressing one of the buttons that point a connector: an edit, taken before
    // anything else and leaving the selection alone. Choosing the way it is
    // already pointing puts it back to following its branch, so the same button
    // both sets and clears.
    const face = facingFromTarget(ev.target);
    if (!store.readOnly && face) {
      store.edit((doc) => {
        const node = findNode(doc, face.id);
        if (!node) return;
        if (node.facing === face.facing) delete node.facing;
        else node.facing = face.facing;
      }, "facing");
      return;
    }

    // A bend handle sits on top of the branch it belongs to and is only there
    // while that branch is selected, so it is looked for first and does not
    // change the selection: dragging one is an edit to the branch already in
    // hand, not the picking of something else.
    const handle = bendFromTarget(ev.target);
    if (!store.readOnly && handle) {
      const bend = findSegment(store.doc, handle.seg)?.points?.[handle.index];
      drag = {
        pointerId: ev.pointerId,
        kind: "bend",
        id: handle.seg,
        bend: handle.index,
        ox: 0,
        oy: 0,
        fx: bend?.x ?? world.x,
        fy: bend?.y ?? world.y,
        sx: ev.clientX,
        sy: ev.clientY,
        live: false,
      };
      svg.setPointerCapture(ev.pointerId);
      return;
    }

    const target = selectionFromTarget(ev.target);
    if (!target) {
      store.select(null);
      pan = { pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY };
      svg.setPointerCapture(ev.pointerId);
      return;
    }

    // Ctrl gathers several nodes for the actions that need more than one, and
    // starts no drag: dragging a group would be a different feature, and doing
    // it by accident while collecting the group is worse than not having it.
    if (ev.ctrlKey || ev.metaKey) {
      lastClick.time = 0;
      store.toggle(target);
      return;
    }

    store.select(target);
    if (store.readOnly) return;
    const base = { pointerId: ev.pointerId, id: target.id, sx: ev.clientX, sy: ev.clientY, live: false };
    if (target.type === "node") {
      const n = findNode(store.doc, target.id);
      if (n) drag = { ...base, kind: "node", ox: world.x - n.x, oy: world.y - n.y, fx: n.x, fy: n.y };
    } else if (target.type === "table") {
      const tb = findTable(store.doc, target.id);
      if (tb) drag = { ...base, kind: "table", ox: world.x - tb.x, oy: world.y - tb.y, fx: tb.x, fy: tb.y };
    } else if (target.type === "inline") {
      drag = { ...base, kind: "inline", ox: 0, oy: 0, fx: world.x, fy: world.y };
    }
    if (drag) svg.setPointerCapture(ev.pointerId);
  };

  const applyDrag = (state: DragState, ev: PointerEvent, world: Point): void => {
    if (!state.live) {
      if (
        Math.abs(ev.clientX - state.sx) < DRAG_THRESHOLD_PX &&
        Math.abs(ev.clientY - state.sy) < DRAG_THRESHOLD_PX
      ) {
        return;
      }
      store.beginLive();
      renderer.beginLiveDrag(state.kind, state.id);
      state.live = true;
    }
    store.live((doc) => {
      if (state.kind === "node") {
        const n = findNode(doc, state.id);
        if (!n) return;
        n.x = snap(world.x - state.ox);
        n.y = snap(world.y - state.oy);
        // In a square drawing the corner follows the hand: drag a connector
        // sideways and its cable comes out of it sideways. Until the movement
        // has a direction worth reading, nothing is aimed at all.
        const gone = Math.hypot(n.x - state.fx, n.y - state.fy);
        if (doc.square && gone > TURN_AFTER) {
          faceNode(doc, n.id, Math.abs(n.x - state.fx) >= Math.abs(n.y - state.fy));
        }
      } else if (state.kind === "bend") {
        const bend = findSegment(doc, state.id)?.points?.[state.bend ?? -1];
        if (!bend) return;
        bend.x = snap(world.x - state.ox);
        bend.y = snap(world.y - state.oy);
      } else if (state.kind === "table") {
        const tb = findTable(doc, state.id);
        if (!tb) return;
        tb.x = snap(world.x - state.ox);
        tb.y = snap(world.y - state.oy);
      } else {
        const inline = findInline(doc, state.id);
        const seg = inline ? findSegment(doc, inline.seg) : undefined;
        const path = seg ? segmentPath(doc, seg) : null;
        if (!inline || !path) return;
        inline.t = projectPolyline(path, { x: world.x - state.ox, y: world.y - state.oy });
      }
    }, "move");
  };

  const updateHover = (ev: PointerEvent, world: Point): void => {
    if (!store.readOnly && store.tool === "branch") {
      updateBranchPreview(world);
      return;
    }
    const el = ev.target instanceof Element ? ev.target.closest('[data-ent="node"]') : null;
    setHover(el?.getAttribute("data-id") ?? null);
  };

  const onPointerMove = (ev: PointerEvent): void => {
    pointerScreen = { x: ev.clientX, y: ev.clientY };
    const tracked = pointers.get(ev.pointerId);
    if (tracked) {
      tracked.x = ev.clientX;
      tracked.y = ev.clientY;
    }
    if (pinch) {
      updatePinch();
      return;
    }
    if (pan) {
      if (ev.pointerId !== pan.pointerId) return;
      const dx = ev.clientX - pan.x;
      const dy = ev.clientY - pan.y;
      pan.x = ev.clientX;
      pan.y = ev.clientY;
      panBy(dx, dy, pointerScreen);
      return;
    }
    const world = renderer.screenToWorld(ev);
    notePointer(world);
    if (drag) {
      if (ev.pointerId !== drag.pointerId) return;
      applyDrag(drag, ev, world);
      return;
    }
    updateHover(ev, world);
  };

  const endPointer = (ev: PointerEvent, aborted: boolean): void => {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pan && pan.pointerId === ev.pointerId) pan = null;
    if (drag && drag.pointerId === ev.pointerId) {
      if (drag.live) {
        if (aborted) store.cancelLive();
        else {
          // a drop on top of something is nudged to the nearest free place, in the same undo step
          if (
            (drag.kind === "node" || drag.kind === "table") &&
            settleSheetDrop({ store, renderer }, drag.kind, drag.id) === "far"
          )
            opts.notify?.(t("toast.dropFar"));
          store.endLive("move");
        }
        renderer.endLiveDrag();
      }
      drag = null;
    }
    releaseCapture(ev.pointerId);
  };

  const onPointerUp = (ev: PointerEvent): void => endPointer(ev, false);
  const onPointerCancel = (ev: PointerEvent): void => endPointer(ev, true);
  const onLostCapture = (ev: PointerEvent): void => {
    if (drag?.pointerId === ev.pointerId || pan?.pointerId === ev.pointerId) endPointer(ev, true);
  };

  const onPointerLeave = (): void => {
    if (drag || pan || pinch) return;
    clearPointer();
  };

  const onDoubleClick = (ev: MouseEvent): void => {
    if (store.readOnly || isDialogOpen() || ev.ctrlKey || ev.metaKey) return;
    if (store.tool === "branch") {
      store.setTool("select");
      return;
    }
    // the double click is how editing happens straight on the sheet
    opts.onEdit?.(ev);
  };

  const onContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
    if (!store.readOnly && store.tool === "branch") {
      store.setTool("select"); // il tasto destro chiude il disegno del ramo
      return;
    }
    const world = renderer.screenToWorld(ev);
    const handle = bendFromTarget(ev.target);
    let target: Selection | null = handle
      ? { type: "segment", id: handle.seg }
      : selectionFromTarget(ev.target);
    if (!handle && (!target || target.type === "segment")) {
      // many elements sit along a branch: a nearby node is the one that was meant
      const nearId = renderer.nodeNear(world, snapRadius());
      if (nearId) target = { type: "node", id: nearId };
    }
    // right-clicking inside a group keeps the group: the menu is being opened
    // to act on it, and collapsing it to one element would undo the gathering
    // the user just did
    if (target && !store.isSelected(target)) store.select(target);
    opts.onContextMenu(target, world, ev, handle?.index);
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key !== "Escape" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.defaultPrevented || isDialogOpen() || isComposingKey(ev) || isTypingEvent(ev)) return;
    if (drag) {
      cancelGestures();
      return;
    }
    if (store.tool === "branch") store.setTool("select");
  };

  /* ---------------- strumento ---------------- */

  const syncTool = (): void => {
    const branching = !store.readOnly && store.tool === "branch";
    svg.classList.toggle("is-drawing", branching);
    svg.classList.toggle("is-readonly", store.readOnly);
  };

  const offTool = store.on("tool", ({ tool }) => {
    if (tool === "branch" && !store.readOnly) startBranch();
    else finishBranch();
    syncTool();
    renderer.requestOverlayRedraw();
  });

  const offLoad = store.on("load", () => {
    navigation.reset();
    lastClick.time = 0;
    branchPrev = null;
    branchNew = null;
    renderer.branchPreviewTo = null;
    setHover(null);
    cancelGestures();
    if (store.readOnly) store.setTool("select");
    syncTool();
  });

  /* ---------------- collegamento ---------------- */

  const navigation = attachNavigation(svg, {
    panBy,
    zoomBy: (factor, anchor) => navigate(anchor, () => renderer.zoomBy(factor, anchor)),
    enabled: () => !isDialogOpen() && !svg.closest("[inert]") && svg.clientWidth > 0 && svg.clientHeight > 0,
  });
  const resetNavigation = (): void => {
    navigation.reset();
    lastClick.time = 0;
    clearPointer();
  };
  const offViewMode = onViewModeChange(resetNavigation);
  const offActivate = desktopBridge?.tabs?.onActivate(resetNavigation);
  svg.addEventListener("pointerdown", onPointerDown);
  svg.addEventListener("pointermove", onPointerMove);
  svg.addEventListener("pointerup", onPointerUp);
  svg.addEventListener("pointercancel", onPointerCancel);
  svg.addEventListener("lostpointercapture", onLostCapture);
  svg.addEventListener("pointerleave", onPointerLeave);
  svg.addEventListener("dblclick", onDoubleClick);
  svg.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("blur", cancelGestures);
  // capture is released during a pinch, so if a finger lifts outside the sheet
  // the event would never reach the SVG and the gesture would stay open
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointercancel", onPointerCancel);

  if (!store.readOnly && store.tool === "branch") startBranch();
  syncTool();

  return () => {
    svg.removeEventListener("pointerdown", onPointerDown);
    svg.removeEventListener("pointermove", onPointerMove);
    svg.removeEventListener("pointerup", onPointerUp);
    svg.removeEventListener("pointercancel", onPointerCancel);
    svg.removeEventListener("lostpointercapture", onLostCapture);
    svg.removeEventListener("pointerleave", onPointerLeave);
    navigation.dispose();
    svg.removeEventListener("dblclick", onDoubleClick);
    svg.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("blur", cancelGestures);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", onPointerCancel);
    offTool();
    offLoad();
    offViewMode();
    offActivate?.();
    cancelGestures();
  };
}
