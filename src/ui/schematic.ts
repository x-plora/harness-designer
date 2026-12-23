/**
 * Interaction in the schematic view.
 *
 * The schematic is derived from the formboard and the physical wires. This
 * view supports navigation, box placement and wire edits.
 *
 * Everything picked goes through the ordinary selection, so the sheet lights up
 * without knowing this view exists. A wire is held by the schematic renderer
 * and read back by the sheet rather than using the ordinary selection.
 */
import { desktopBridge } from "@/app/desktop";
import { snapTo } from "@/core/geometry";
import {
  canConnectEnds,
  canMoveWireEnd,
  connectEnds,
  connectViaSplice,
  detailsConflict,
  moveWireEnd,
} from "@/core/rewire";
import type { DetailsConflict, Prefer, RewireOutcome, WireOp } from "@/core/rewire";
import type { Store } from "@/core/store";
import type { HarnessDoc, Point, Selection } from "@/core/types";
import { portOffset, targetLabel } from "@/core/schematic";
import type { SchemBox, SchemTarget, SchemWire } from "@/core/schematic";
import { updatePhysicalWire } from "@/core/wire-edit";
import { t } from "@/i18n";
import { schematicDropTarget, schematicEndAt } from "@/render/schematic";
import type { SchematicRenderer } from "@/render/schematic";
import { openColorPicker } from "./colorpicker";
import { isDialogOpen } from "./dialogs";
import { isComposingKey, isTypingEvent } from "./focus";
import { openMenu } from "./menu";
import { attachNavigation } from "./navigation";
import { settleSchematicDrop } from "./separate";
import type { MenuItem } from "./menu";
import type { WireEditorRequest } from "./wire-editor";
import { onViewModeChange } from "./viewmode";

/** Below this the movement was a click, not a drag. */
const DRAG_THRESHOLD_PX = 3;

interface BoxDrag {
  pointerId: number;
  name: string;
  /** offset between pointer and box corner, in schematic coordinates */
  ox: number;
  oy: number;
  sx: number;
  sy: number;
  pointer: Point;
  live: boolean;
}

/**
 * A wire in hand: picked up by an end that is already on a cavity (it moves),
 * or started from a cavity's port (it is new). Either way the other
 * end is what has to be dropped on a cavity.
 */
interface WireDrag {
  pointerId: number;
  /** the point the line is drawn from: the end that stays, or the cavity it starts at */
  fixed: Point;
  sx: number;
  sy: number;
  pointer: Point;
  live: boolean;
  /** the cavity last asked about and the answer, so the drawing is only asked when the pointer changes cavity */
  asked?: { key: string; ok: boolean };
  /** what is being done, with the endpoints as the tables write them */
  op: { kind: "move"; wire: SchemWire; moving: 0 | 1 } | { kind: "new"; from: string };
}

interface PanState {
  pointerId: number;
  x: number;
  y: number;
}

/** What a right click landed on, other than a wire. */
export type SchematicMenuTarget =
  | { kind: "background"; at?: Point }
  /** `hasTable`: the name has a cavity table, which a splice does not */
  | { kind: "box"; name: string; nodeId?: string; hasTable?: boolean };

export interface SchematicInteractionOptions {
  store: Store;
  schematic: SchematicRenderer;
  svg: SVGSVGElement;
  /** the wire in hand changed: the sheet has to light up, or stop */
  onFocusChange(): void;
  /** double click on a box: show the same connector on the sheet */
  onReveal?(selection: Selection): void;
  /** edit the selected physical wire using the shared wire editor */
  onEditWire?(request: WireEditorRequest): void;
  /** Confirm and remove the selected wires using the shared editor operation. */
  onDeleteWires?(ids: readonly string[]): Promise<boolean>;
  /** the right-click menu for the background and for a box; a wire's is built here */
  menuFor?(target: SchematicMenuTarget): MenuItem[];
  /** something to tell the person: what was done, or why it could not be */
  notify?(message: string, kind: "info" | "error"): void;
  /**
   * The wire and the cavity it was dropped on describe it differently: which
   * details it takes, or a splice between them, or null to leave it undone.
   */
  askDetails?(conflict: DetailsConflict): Promise<Prefer | "splice" | null>;
}

export interface WireMenuActions {
  recolor(value: string): void;
  edit(mode: WireEditorRequest["mode"]): void;
  remove(): void;
}

/** Entries of the editable wire menu: colour, details, renaming and deletion. */
export function wireMenuItems(
  wire: Pick<SchemWire, "id" | "fromLabel" | "toLabel" | "color">,
  actions: WireMenuActions,
): MenuItem[] {
  return [
    { header: `${wire.fromLabel} → ${wire.toLabel}` },
    {
      label: t("menu.wireColor"),
      run: () => openColorPicker({ value: wire.color, onPick: actions.recolor }),
    },
    {
      label: t("menu.wireColorClear"),
      disabled: wire.color.trim() === "",
      run: () => actions.recolor(""),
    },
    { label: t("menu.wireSection"), run: () => actions.edit("section") },
    { label: t("menu.wireEditConnection"), run: () => actions.edit("connection") },
    { label: t("menu.wireRename"), run: () => actions.edit("label") },
    { separator: true },
    { label: t("menu.wireDelete"), shortcut: "Del", danger: true, run: actions.remove },
  ];
}

export function attachSchematicInteraction(opts: SchematicInteractionOptions): () => void {
  const { store, schematic, svg } = opts;
  let drag: BoxDrag | null = null;
  let wireDrag: WireDrag | null = null;
  let pan: PanState | null = null;
  let lastClick = { time: 0, x: 0, y: 0, wireId: null as string | null };

  const attrOf = (target: EventTarget | null, kind: string): string | null => {
    const el = target instanceof Element ? target.closest(`[data-sch="${kind}"]`) : null;
    return el?.getAttribute("data-id") ?? null;
  };
  /** Either a box or one of its cavity rows: both stand for the same connector. */
  const boxIdOf = (target: EventTarget | null): string | null =>
    attrOf(target, "pin") ?? attrOf(target, "box");

  /** What picking a box means to the rest of the application. */
  const selectionForBox = (box: SchemBox): Selection | null => {
    if (box.nodeId) return { type: "node", id: box.nodeId };
    return box.tableId ? { type: "table", id: box.tableId } : null;
  };

  const focusWire = (id: string | null): void => {
    if (schematic.focusedWire === id) return;
    schematic.focusedWire = id;
    schematic.requestSelectionUpdate();
    opts.onFocusChange();
  };

  const releaseCapture = (pointerId: number): void => {
    try {
      if (svg.hasPointerCapture(pointerId)) svg.releasePointerCapture(pointerId);
    } catch {
      // already released: harmless
    }
  };

  /** The two endpoints of a wire as the tables write them, in the order a move names them. */
  const endsOf = (wire: SchemWire): [string, string] => [wire.fromLabel, wire.toLabel];

  /** Does the drawing take this wire? Asked without writing anything into the document. */
  const outcomeOf = (op: WireDrag["op"], to: string): RewireOutcome =>
    op.kind === "move"
      ? canMoveWireEnd(store.doc, endsOf(op.wire), op.moving, to, undefined, op.wire.id)
      : canConnectEnds(store.doc, op.from, to);

  const clearGhost = (): void => {
    if (!schematic.ghost) return;
    schematic.ghost = null;
    schematic.requestGhostRedraw();
  };

  /** Picks up a wire by one of its ends, or starts a separate wire from a port. */
  const startWireDrag = (ev: PointerEvent): boolean => {
    if (store.readOnly || ev.button !== 0 || !(ev.target instanceof Element)) return false;
    const model = schematic.model();

    const endEl = ev.target.closest('[data-sch="end"]');
    if (endEl) {
      // The DOM may report a neighboring overlapping circle. Choose the
      // physical end closest to the pointer in schematic coordinates.
      const end = schematicEndAt(model, schematic.screenToWorld(ev));
      if (!end) return false;
      const { wire, moving } = end;
      const fixed = wire.points[moving === 0 ? wire.points.length - 1 : 0];
      if (!fixed) return false;
      wireDrag = {
        pointerId: ev.pointerId,
        fixed,
        sx: ev.clientX,
        sy: ev.clientY,
        pointer: { x: ev.clientX, y: ev.clientY },
        live: false,
        op: { kind: "move", wire, moving },
      };
      svg.setPointerCapture(ev.pointerId);
      return true;
    }

    const portEl = ev.target.closest('[data-sch="port"]');
    if (portEl) {
      const box = model.byName.get(portEl.getAttribute("data-id") ?? "");
      const pin = Number(portEl.getAttribute("data-pin"));
      const cavity = box?.pins[pin];
      // a cavity, or a box that has none and is joined to as a whole
      if (!box || (pin >= 0 ? !cavity : box.pins.length > 0)) return false;
      const right = portEl.getAttribute("data-x") !== "0";
      wireDrag = {
        pointerId: ev.pointerId,
        fixed: { x: right ? box.x + box.w : box.x, y: box.y + portOffset(box, pin) },
        sx: ev.clientX,
        sy: ev.clientY,
        pointer: { x: ev.clientX, y: ev.clientY },
        live: false,
        op: { kind: "new", from: cavity ? `${box.id}.${cavity.cavity}` : box.id },
      };
      svg.setPointerCapture(ev.pointerId);
      return true;
    }
    return false;
  };

  /** Follows the wire in hand: the line, and whether the cavity under it would take it. */
  const moveWireDrag = (ev: PointerEvent, d: WireDrag): void => {
    d.pointer = { x: ev.clientX, y: ev.clientY };
    if (!d.live) {
      if (
        Math.abs(ev.clientX - d.sx) < DRAG_THRESHOLD_PX &&
        Math.abs(ev.clientY - d.sy) < DRAG_THRESHOLD_PX
      ) {
        return;
      }
      d.live = true;
      focusWire(d.op.kind === "move" ? d.op.wire.id : null);
    }
    updateWirePreview(d);
  };

  const worldAt = (screen: Point): Point => schematic.screenToWorld({ clientX: screen.x, clientY: screen.y });

  const targetUnderPointer = (screen: Point): SchemTarget | null => {
    const rect = svg.getBoundingClientRect();
    if (screen.x < rect.left || screen.x > rect.right || screen.y < rect.top || screen.y > rect.bottom)
      return null;
    return schematicDropTarget(schematic.model(), worldAt(screen));
  };

  const updateWirePreview = (d: WireDrag): void => {
    const at = worldAt(d.pointer);
    const target = targetUnderPointer(d.pointer);
    let hot: { box: string; pin: number; ok: boolean } | null = null;
    if (target) {
      // asked of the drawing itself, without mutating it, so the colour says what a drop would really do;
      // the answer only changes with the cavity, so it is asked once for each one the pointer enters
      const key = targetLabel(target);
      if (d.asked?.key !== key) d.asked = { key, ok: outcomeOf(d.op, key).ok };
      hot = { box: target.box.id, pin: target.pin, ok: d.asked.ok };
    }
    schematic.ghost = { from: d.fixed, to: at, hot };
    schematic.requestGhostRedraw();
  };

  const navigate = (changeView: () => void): void => {
    const before = drag && worldAt(drag.pointer);
    changeView();
    if (drag && before) {
      const after = worldAt(drag.pointer);
      drag.ox += after.x - before.x;
      drag.oy += after.y - before.y;
    }
    lastClick.time = 0;
    // Keep an already held wire under the pointer without starting a drag
    // when the person has only pressed its endpoint.
    if (wireDrag?.live) updateWirePreview(wireDrag);
  };

  const panBy = (dx: number, dy: number): void => {
    if (!dx && !dy) return;
    navigate(() => {
      const view = schematic.pan();
      schematic.setPan(view.x + dx, view.y + dy);
    });
  };

  /** Drops the wire: on a cavity it is written into the tables, anywhere else it is let go. */
  const dropWire = (ev: PointerEvent, d: WireDrag): void => {
    clearGhost();
    if (!d.live) {
      // never moved: a click on the end of a wire is a click on the wire
      if (d.op.kind === "move") focusWire(d.op.wire.id);
      return;
    }
    const target = targetUnderPointer({ x: ev.clientX, y: ev.clientY });
    if (!target) return;
    const to = targetLabel(target);
    // let go on the cavity it started from: nothing was asked, so nothing is said
    if (d.op.kind === "new" && to === d.op.from) return;
    const op: WireOp =
      d.op.kind === "move"
        ? { kind: "move", ends: endsOf(d.op.wire), moving: d.op.moving, wireId: d.op.wire.id }
        : { kind: "new", from: d.op.from };

    // the drawing is asked first, without mutating it: a drop it would refuse is not worth a question
    const outcome = outcomeOf(d.op, to);
    const conflict = outcome.ok && opts.askDetails ? detailsConflict(store.doc, op, to) : null;
    if (!conflict) {
      commitWire(op, to);
      return;
    }
    void opts.askDetails?.(conflict).then((choice) => {
      if (choice) commitWire(op, to, choice);
    });
  };

  /** Writes the wire into the tables, and says what came of it. */
  const commitWire = (op: WireOp, to: string, choice?: Prefer | "splice"): void => {
    if (store.readOnly) return;
    let outcome = { ok: false, reason: "no-end" } as RewireOutcome & { splice?: string; split?: string };
    const prefer = choice === "splice" ? undefined : choice;
    const changed = store.edit((doc) => {
      if (choice === "splice") outcome = connectViaSplice(doc, op, to);
      else if (op.kind === "move") outcome = moveWireEnd(doc, op.ends, op.moving, to, prefer, op.wireId);
      else outcome = connectEnds(doc, op.from, to, prefer);
    }, "rewire");

    if (!outcome.ok) {
      if (outcome.reason === "unchanged") return;
      const other = outcome.reason === "occupied" ? outcome.other : "";
      opts.notify?.(t(`toast.rewire.${outcome.reason}`, { to, other }), "error");
      return;
    }
    if (!changed) return;
    const kept = op.kind === "move" ? op.ends[op.moving === 0 ? 1 : 0] : op.from;
    if (outcome.splice) {
      focusWire(null);
      opts.notify?.(t("toast.rewire.splice", { from: kept, to, splice: outcome.splice }), "info");
      if (outcome.split) opts.notify?.(t("toast.branchSplit", { len: outcome.split }), "info");
      return;
    }
    const wires = schematic.model().wires;
    const wireId = outcome.wireId;
    const made =
      (wireId ? wires.find((w) => w.id === wireId) : undefined) ??
      (op.kind === "move" ? wires.find((w) => w.id === op.wireId) : undefined) ??
      wires.find(
        (w) => (w.fromLabel === kept && w.toLabel === to) || (w.fromLabel === to && w.toLabel === kept),
      );
    focusWire(made?.id ?? null);
    opts.notify?.(
      t(op.kind === "move" ? "toast.rewire.moved" : "toast.rewire.made", { from: kept, to }),
      "info",
    );
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 && ev.button !== 1) return;
    if (ev.button === 1) {
      ev.preventDefault();
      lastClick.time = 0;
      pan = { pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY };
      svg.setPointerCapture(ev.pointerId);
      return;
    }
    if (!ev.ctrlKey && !ev.metaKey && startWireDrag(ev)) {
      lastClick.time = 0;
      return;
    }
    const at = schematic.screenToWorld(ev);
    // Wire endpoints still identify an existing wire when its connection is locked.
    if (store.readOnly && ev.target instanceof Element && ev.target.closest('[data-sch="end"]')) {
      const end = schematicEndAt(schematic.model(), at);
      if (end) {
        store.select(null);
        focusWire(end.wire.id);
        return;
      }
    }

    // The first click redraws the schematic, replacing the wire's SVG element.
    // Match pointer downs by time, position and physical wire ID.
    const wireId = ev.button === 0 ? attrOf(ev.target, "wire") : null;
    const now = ev.timeStamp;
    const second =
      ev.button === 0 &&
      lastClick.time > 0 &&
      lastClick.wireId === wireId &&
      now - lastClick.time < 400 &&
      Math.abs(ev.clientX - lastClick.x) < 6 &&
      Math.abs(ev.clientY - lastClick.y) < 6;
    lastClick = { time: ev.button === 0 ? now : 0, x: ev.clientX, y: ev.clientY, wireId };

    const boxId = wireId ? null : boxIdOf(ev.target);
    const box = boxId ? schematic.model().byName.get(boxId) : null;

    if (box && ev.button === 0) {
      const selection = selectionForBox(box);
      if (selection && (ev.ctrlKey || ev.metaKey)) {
        store.toggle(selection);
        focusWire(null);
        lastClick.time = 0;
        return;
      }
      store.select(selection);
      focusWire(null);
      if (second) {
        lastClick.time = 0;
        if (selection) opts.onReveal?.(selection);
        return;
      }
      if (store.readOnly) return;
      drag = {
        pointerId: ev.pointerId,
        name: box.id,
        ox: at.x - box.x,
        oy: at.y - box.y,
        sx: ev.clientX,
        sy: ev.clientY,
        pointer: { x: ev.clientX, y: ev.clientY },
        live: false,
      };
      svg.setPointerCapture(ev.pointerId);
      return;
    }

    if (wireId) {
      // Only one primary selection or wire can light up the sheet at a time.
      store.select(null);
      if (second && (store.readOnly || opts.onEditWire)) {
        lastClick.time = 0;
        focusWire(wireId);
        if (!store.readOnly) opts.onEditWire?.({ wireId, mode: "connection" });
        return;
      }
      focusWire(schematic.focusedWire === wireId ? null : wireId);
      return;
    }

    if (ev.button === 0) {
      store.select(null);
      focusWire(null);
    }
    pan = { pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY };
    svg.setPointerCapture(ev.pointerId);
  };

  const onPointerMove = (ev: PointerEvent): void => {
    if (wireDrag && wireDrag.pointerId === ev.pointerId) {
      moveWireDrag(ev, wireDrag);
      return;
    }
    if (pan && pan.pointerId === ev.pointerId) {
      const dx = ev.clientX - pan.x;
      const dy = ev.clientY - pan.y;
      pan.x = ev.clientX;
      pan.y = ev.clientY;
      panBy(dx, dy);
      return;
    }
    if (!drag || drag.pointerId !== ev.pointerId) return;
    drag.pointer = { x: ev.clientX, y: ev.clientY };

    if (!drag.live) {
      if (
        Math.abs(ev.clientX - drag.sx) < DRAG_THRESHOLD_PX &&
        Math.abs(ev.clientY - drag.sy) < DRAG_THRESHOLD_PX
      ) {
        return;
      }
      store.beginLive();
      drag.live = true;
    }

    const at = schematic.screenToWorld(ev);
    const name = drag.name;
    const x = snapTo(at.x - drag.ox, store.snapEnabled);
    const y = snapTo(at.y - drag.oy, store.snapEnabled);
    store.live((doc) => {
      const placed: Record<string, Point> = doc.schematic ?? (doc.schematic = {});
      placed[name] = { x, y };
    }, "schematic");
    schematic.invalidate();
    schematic.requestRedraw();
  };

  const endPointer = (ev: PointerEvent, aborted: boolean): void => {
    if (wireDrag && wireDrag.pointerId === ev.pointerId) {
      const held = wireDrag;
      wireDrag = null;
      if (aborted) clearGhost();
      else dropWire(ev, held);
    }
    if (pan && pan.pointerId === ev.pointerId) pan = null;
    if (drag && drag.pointerId === ev.pointerId) {
      if (drag.live) {
        if (aborted) store.cancelLive();
        else {
          // dropped on another box: it goes to the nearest place that is free, in the same undo step
          settleSchematicDrop({ store }, drag.name);
          store.endLive("schematic");
        }
      }
      drag = null;
    }
    releaseCapture(ev.pointerId);
  };

  /** Change the canonical wire and update its projections, like the wire editor. */
  const setColor = (wire: SchemWire, value: string): void => {
    if (store.readOnly) return;
    store.edit((doc) => {
      updatePhysicalWire(doc, wire.id, { color: value });
    }, "wire-color");
  };

  const deleteWire = async (wire: SchemWire): Promise<void> => {
    if (store.readOnly) return;
    const deleted = await opts.onDeleteWires?.([wire.id]);
    if (deleted && schematic.focusedWire === wire.id) focusWire(null);
  };

  const wireMenu = (wire: SchemWire, opened: HarnessDoc): MenuItem[] =>
    wireMenuItems(wire, {
      recolor: (value) => {
        if (store.doc === opened) setColor(wire, value);
      },
      edit: (mode) => opts.onEditWire?.({ wireId: wire.id, mode }),
      remove: () => {
        if (store.doc === opened) void deleteWire(wire);
      },
    });

  /** Right click on a box or on the background: what the application offers there. */
  const otherMenu = (ev: MouseEvent): void => {
    const boxId = boxIdOf(ev.target);
    const box = boxId ? schematic.model().byName.get(boxId) : undefined;
    const selection = box ? selectionForBox(box) : null;
    const items = opts.menuFor?.(
      box
        ? {
            kind: "box",
            name: box.id,
            ...(box.nodeId ? { nodeId: box.nodeId } : {}),
            ...(box.tableId ? { hasTable: true } : {}),
          }
        : { kind: "background", at: schematic.screenToWorld(ev) },
    );
    if (!items?.length) return;
    ev.preventDefault();
    focusWire(null);
    // what the menu is about stays picked, so it is clear which one it is
    if (!selection || !store.isSelected(selection)) store.select(selection);
    openMenu(ev.clientX, ev.clientY, items);
  };

  const onContextMenu = (ev: MouseEvent): void => {
    const endpoint =
      store.readOnly && ev.target instanceof Element && ev.target.closest('[data-sch="end"]')
        ? schematicEndAt(schematic.model(), schematic.screenToWorld(ev))
        : null;
    const wireId = endpoint?.wire.id ?? attrOf(ev.target, "wire");
    if (!wireId) {
      otherMenu(ev);
      return;
    }
    const wire = schematic.model().wires.find((w) => w.id === wireId);
    if (!wire) return;
    ev.preventDefault();
    // the wire the menu is about stays lit, so it is clear which one it is
    store.select(null);
    focusWire(wire.id);
    if (store.readOnly) {
      openMenu(ev.clientX, ev.clientY, [
        { header: `${wire.fromLabel} → ${wire.toLabel}` },
        { header: t("file.error.revisionReadOnly") },
      ]);
      return;
    }
    openMenu(ev.clientX, ev.clientY, wireMenu(wire, store.doc));
  };

  const onPointerUp = (ev: PointerEvent): void => endPointer(ev, false);
  const onPointerCancel = (ev: PointerEvent): void => endPointer(ev, true);
  const onLostCapture = (ev: PointerEvent): void => {
    if ([drag?.pointerId, wireDrag?.pointerId, pan?.pointerId].includes(ev.pointerId)) endPointer(ev, true);
  };

  const cancelGestures = (): void => {
    const captures = [drag?.pointerId, wireDrag?.pointerId, pan?.pointerId];
    if (drag?.live) store.cancelLive();
    drag = null;
    pan = null;
    if (wireDrag) clearGhost();
    wireDrag = null;
    for (const id of captures) if (id !== undefined) releaseCapture(id);
  };
  // Escape puts a wire in hand back where it was
  // Delete takes out the wire in hand. A wire is not a selection, so the
  // sheet's own Delete has nothing to act on while one is picked; this does,
  // but only while the schematic is on screen and nobody is typing
  const onKeyDown = (ev: KeyboardEvent): void => {
    if (isDialogOpen() || isComposingKey(ev) || isTypingEvent(ev)) return;
    if (ev.key === "Escape" && (wireDrag || drag)) {
      cancelGestures();
      return;
    }
    if (store.readOnly || (ev.key !== "Delete" && ev.key !== "Backspace")) return;
    const id = schematic.focusedWire;
    if (!id || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (svg.getBoundingClientRect().width === 0) return;
    const wire = schematic.model().wires.find((w) => w.id === id);
    if (!wire) return;
    ev.preventDefault();
    void deleteWire(wire);
  };

  const navigation = attachNavigation(svg, {
    panBy,
    zoomBy: (factor, anchor) => navigate(() => schematic.zoomBy(factor, anchor)),
    enabled: () => !isDialogOpen() && !svg.closest("[inert]") && svg.clientWidth > 0 && svg.clientHeight > 0,
  });
  const resetNavigation = (): void => {
    navigation.reset();
    lastClick.time = 0;
  };
  const offLoad = store.on("load", () => {
    cancelGestures();
    resetNavigation();
  });
  const offViewMode = onViewModeChange(resetNavigation);
  const offActivate = desktopBridge?.tabs?.onActivate(resetNavigation);
  svg.addEventListener("pointerdown", onPointerDown);
  svg.addEventListener("pointermove", onPointerMove);
  svg.addEventListener("pointerup", onPointerUp);
  svg.addEventListener("pointercancel", onPointerCancel);
  svg.addEventListener("lostpointercapture", onLostCapture);
  svg.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("blur", cancelGestures);
  window.addEventListener("keydown", onKeyDown);
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointercancel", onPointerCancel);

  return () => {
    window.removeEventListener("keydown", onKeyDown);
    svg.removeEventListener("pointerdown", onPointerDown);
    svg.removeEventListener("pointermove", onPointerMove);
    svg.removeEventListener("pointerup", onPointerUp);
    svg.removeEventListener("pointercancel", onPointerCancel);
    svg.removeEventListener("lostpointercapture", onLostCapture);
    svg.removeEventListener("contextmenu", onContextMenu);
    navigation.dispose();
    window.removeEventListener("blur", cancelGestures);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", onPointerCancel);
    offLoad();
    offViewMode();
    offActivate?.();
    cancelGestures();
  };
}
