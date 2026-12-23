/**
 * Drawing of the schematic view.
 *
 * The same engine idea as the formboard renderer: content changes redraw
 * from the model while camera updates retain the SVG elements. Requests are
 * coalesced onto a frame. This view has a viewport of its own: in the
 * side-by-side mode the two views are panned and zoomed
 * separately, because they are two readings of the harness and not two windows
 * onto one sheet.
 *
 * The model itself is rebuilt only when the document changes: routing every
 * wire costs a walk of the harness graph, and a pan must not pay for it.
 */
import { colorsOf } from "@/core/colors";
import { equipmentComponent, equipmentForNode } from "@/core/equipment";
import {
  buildSchematic,
  connectorProjectionsSize,
  boardHighlight,
  schematicHighlight,
  EQUIPMENT_INTERNAL_ROW,
  equipmentInternalPanelHeight,
  HEAD_H,
  PIN_H,
  portOffset,
  targetAt,
} from "@/core/schematic";
import type {
  EquipmentInternal,
  Schematic,
  SchemBox,
  SchemJoint,
  SchemTarget,
  SchemWire,
} from "@/core/schematic";
import { clamp } from "@/core/geometry";
import { overlaps } from "@/core/overlap";
import type { Store } from "@/core/store";
import type { Point, Rect, Viewport } from "@/core/types";
import { getLocale, type Translate } from "@/i18n";
import { drawConnectorProjections } from "./connector-projections";
import { drawEquipmentArtwork } from "./equipment";
import { palette, wireHalo } from "./palette";
import { sameView } from "./renderer";
import { el, ellipsize, text, textWidth } from "./svg";
import { filletedPath } from "./wires";

/**
 * A schematic spreads its boxes out to keep the wires apart, so it is wider
 * than the sheet it comes from, often much wider than half a screen. The floor
 * has to be low enough for a whole one to be fitted into the side-by-side view,
 * or the fit stops at the floor and quietly leaves a connector off the edge.
 */
const MIN_ZOOM = 0.08;
const MAX_ZOOM = 3;
const FIT_ZOOM = 1.4;
/**
 * Radius the wires turn their corners on.
 *
 * Asked for generously and cut down where it does not fit: a corner is rounded
 * by at most half of the shorter run meeting at it, so a wire with room turns
 * in a wide arc and one stepping between two lanes a hair apart still turns as
 * roundly as that hair allows. Nothing has to be worked out per corner: the
 * path builder already holds a radius to what the geometry can take.
 */
const CORNER_R = 22;
const WIRE_W = 2;
const WIRE_HIT = 12;
/** Radius of the handle on the end of a wire: small, because it sits on the edge of a box that is also dragged. */
const END_GRAB = 5;
const FREE_PORT_RADIUS = 4.5;
const ADD_PORT_RADIUS = 6;
const ADD_PORT_OFFSET = END_GRAB + ADD_PORT_RADIUS + 2;
const ADD_PORT_CLEARANCE = 2 * (ADD_PORT_OFFSET + ADD_PORT_RADIUS) + 2;
const ADD_PORT_INSET = ADD_PORT_OFFSET + ADD_PORT_RADIUS - 3;
/** Colour of a wire whose cell names nothing that can be recognized. */
const UNKNOWN_WIRE = "#9aa3ad";
/** Size of the colour swatch at the end of a cavity row. */
const SWATCH_W = 20;
const SWATCH_H = 9;
/** The arrow that marks a mated pair: how long its heads are, and how far off
 *  the two boxes it starts, so a head is never drawn against a border. */
const JOINT_ARROW = 7;
const JOINT_GAP = 5;
/**
 * How far inside a splice the wires reaching it converge.
 *
 * Room enough for the curve that takes them there: they come in spread across
 * the face of the box and leave as one line, and the turn between the two is
 * the whole of what says they are joined.
 */
const SPLICE_INSET = 32;

export interface SchematicOptions {
  store: Store;
  t: Translate;
  svg: SVGSVGElement;
  world: SVGGElement;
  zoomLabel?: HTMLElement | null;
}

/**
 * A wire being dragged by one end: the line from the end that stays to the
 * pointer, and the cavity it would land on. It is drawn over the schematic and
 * is not part of the document until it is dropped.
 */
export interface SchemGhost {
  from: Point;
  to: Point;
  /** what is under the pointer; `ok` says whether the wire may land there */
  hot: { box: string; pin: number; ok: boolean } | null;
}

/** Where a wire ends on a box, and which end of which wire it is. */
interface EndDot {
  at: Point;
  wire: string;
  end: 0 | 1;
}

/** Stable key for hiding the neutral joint while its highlighted copy is on top. */
const jointKey = (joint: SchemJoint): string =>
  joint.a < joint.b ? `${joint.a}|${joint.b}` : `${joint.b}|${joint.a}`;

/** Use the space outside a box unless another box or its opposite handle needs it. */
export function occupiedPortX(box: SchemBox, pin: number, edge: number, boxes: readonly SchemBox[]): number {
  const direction = edge === 0 ? -1 : 1;
  const x = box.x + edge;
  const y = box.y + portOffset(box, pin);
  const clearance = {
    x: direction < 0 ? x - ADD_PORT_CLEARANCE : x,
    y: y - ADD_PORT_RADIUS,
    w: ADD_PORT_CLEARANCE,
    h: 2 * ADD_PORT_RADIUS,
  };
  const blocked = boxes.some((other) => other.id !== box.id && overlaps(clearance, other));
  return edge + direction * ADD_PORT_OFFSET * (blocked ? -1 : 1);
}

/** Existing end handles overlap when several wires land on nearby contacts. */
export function schematicEndAt(model: Schematic, at: Point): { wire: SchemWire; moving: 0 | 1 } | null {
  let nearest: { wire: SchemWire; moving: 0 | 1 } | null = null;
  let nearestDistance = Infinity;
  for (const wire of model.wires) {
    for (const [moving, point] of [
      [0, wire.points[0]],
      [1, wire.points.at(-1)],
    ] as const) {
      if (!point) continue;
      const distance = Math.hypot(at.x - point.x, at.y - point.y);
      if (distance > END_GRAB || distance >= nearestDistance) continue;
      nearestDistance = distance;
      nearest = { wire, moving };
    }
  }
  return nearest;
}

/** Resolve a drop on a cavity, including handles that extend beyond its box or row. */
export function schematicDropTarget(model: Schematic, at: Point): SchemTarget | null {
  // Use the physical contact of the nearest end, rather than the topmost
  // SVG circle or the row under an offset handle.
  const end = schematicEndAt(model, at);
  if (end) {
    const port = end.moving === 0 ? end.wire.from : end.wire.to;
    const box = model.byName.get(port.box);
    if (box && (port.pin >= 0 ? box.pins[port.pin] : !box.pins.length)) return { box, pin: port.pin };
  }
  const inside = targetAt(model, at);
  if (inside) return inside;

  // Outside a box, the circle and the transparent hover bridge are still
  // targets. Use the same geometry as the renderer, even before a queued
  // camera update has reached the SVG DOM.
  for (const box of model.boxes) {
    const x = at.x - box.x;
    const y = at.y - box.y;
    if (x >= 0 && x <= box.w) continue;
    const edge = x < 0 ? 0 : box.w;
    if (Math.abs(x - edge) > ADD_PORT_OFFSET + ADD_PORT_RADIUS + 0.8) continue;
    const pin = box.pins.length ? Math.round((y - portOffset(box, 0)) / PIN_H) : -1;
    if (box.pins.length && !box.pins[pin]) continue;
    const offsetY = y - portOffset(box, pin);
    if (Math.abs(offsetY) > ADD_PORT_RADIUS + 0.8) continue;
    const occupied = model.wires.some(
      ({ from, to }) => (from.box === box.id && from.pin === pin) || (to.box === box.id && to.pin === pin),
    );
    const center = occupied ? occupiedPortX(box, pin, edge, model.boxes) : edge;
    const radius = occupied ? ADD_PORT_RADIUS : FREE_PORT_RADIUS;
    const circle = Math.hypot(x - center, offsetY) <= radius + 0.8;
    const bridge =
      occupied && x >= Math.min(center, edge) && x <= Math.max(center, edge) && Math.abs(offsetY) <= radius;
    if (circle || bridge) return { box, pin };
  }
  return null;
}

export class SchematicRenderer {
  /** Wire picked in this view: it is not a document element, so it lives here. */
  focusedWire: string | null = null;
  /** The wire being dragged, if one is. */
  ghost: SchemGhost | null = null;

  private readonly store: Store;
  private readonly t: Translate;
  private readonly svg: SVGSVGElement;
  private readonly world: SVGGElement;
  private readonly zoomLabel: HTMLElement | null;

  private view = { x: 0, y: 0, k: 1 };
  private frame: number | null = null;
  private needsRedraw = true;
  private needsViewUpdate = false;
  private needsGhostRedraw = false;
  private needsSelectionUpdate = false;
  private hasDrawn = false;
  private cached: Schematic | null = null;
  private cachedLocale = getLocale();
  private ghostLayer: SVGGElement | null = null;
  private selectionLayer: SVGGElement | null = null;
  private boxSelectionLayer: SVGGElement | null = null;
  private jointElements = new Map<string, SVGElement[]>();
  private wirePaint = new Map<
    string,
    { halo: SVGPathElement | undefined; main: SVGPathElement; tracer: SVGPathElement | undefined }
  >();
  private wireRowHighlights = new Map<string, SVGElement[]>();
  /** Size of the view at the last draw, to keep the middle where it was. */
  private size = { w: 0, h: 0 };
  /** What the last fit produced, to tell a chosen view from an offered one. */
  private fittedView: Viewport | null = null;

  constructor(opts: SchematicOptions) {
    this.store = opts.store;
    this.t = opts.t;
    this.svg = opts.svg;
    this.world = opts.world;
    this.zoomLabel = opts.zoomLabel ?? null;
  }

  /* ---------------- model ---------------- */

  /** The document changed: the model has to be built again before the next draw. */
  invalidate(): void {
    this.cached = null;
    this.needsRedraw = true;
  }

  model(): Schematic {
    if (!this.cached || this.cachedLocale !== getLocale()) {
      this.cached = buildSchematic(this.store.doc, this.t);
      this.cachedLocale = getLocale();
    }
    return this.cached;
  }

  /** Everything lit on the formboard by what is picked here. */
  boardHighlight(): { nodes: Set<string>; segments: Set<string> } {
    return boardHighlight(this.model(), this.focusedWire);
  }

  /* ---------------- draw cycle ---------------- */

  requestRedraw(): void {
    this.needsRedraw = true;
    this.scheduleFrame();
  }

  private requestViewUpdate(): void {
    this.needsViewUpdate = true;
    this.scheduleFrame();
  }

  requestGhostRedraw(): void {
    this.needsGhostRedraw = true;
    this.scheduleFrame();
  }

  /**
   * Selection or focus changed without touching the document model: refresh
   * only the highlight layer and wire dimming when the view is already drawn.
   */
  requestSelectionUpdate(): void {
    if (!this.cached || !this.hasDrawn) {
      this.needsRedraw = true;
      return;
    }
    if (!this.selectionLayer) return;
    this.needsSelectionUpdate = true;
    this.scheduleFrame();
  }

  private scheduleFrame(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      const redraw = this.needsRedraw;
      const updateView = this.needsViewUpdate;
      const redrawGhost = this.needsGhostRedraw;
      const updateSelection = this.needsSelectionUpdate;
      this.needsRedraw = false;
      this.needsViewUpdate = false;
      this.needsGhostRedraw = false;
      this.needsSelectionUpdate = false;
      try {
        if (redraw || updateView) {
          this.keepCentre();
          this.applyView();
        }
        if (redraw) this.draw();
        else {
          if (updateSelection) this.updateSelection();
          if (redrawGhost && this.ghostLayer && this.cached) {
            this.ghostLayer.replaceChildren();
            if (this.ghost) this.drawGhost(this.ghost, this.cached, this.ghostLayer);
          }
        }
      } catch (error) {
        this.needsRedraw = true;
        throw error;
      }
    });
  }

  /**
   * Holds the middle of the view still when the view itself changes size.
   *
   * Half the screen and the whole screen are both ordinary states here, so
   * going from one to the other must not leave the schematic hanging off an
   * edge. One nobody has touched since it was fitted is fitted again to the
   * size it now has; one somebody panned or zoomed keeps what was in the middle
   * and the scale they picked, which is what happens when you make a window
   * wider on any other program.
   */
  private keepCentre(): void {
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = (rect.width - this.size.w) / 2;
    const dy = (rect.height - this.size.h) / 2;
    const known = this.size.w > 0;
    this.size = { w: rect.width, h: rect.height };
    if (!known || (!dx && !dy)) return;
    if (this.fittedView && sameView(this.view, this.fittedView)) {
      this.fitView();
      return;
    }
    this.view = { ...this.view, x: this.view.x + dx, y: this.view.y + dy };
  }

  private applyView(): void {
    this.world.setAttribute("transform", `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`);
    if (this.zoomLabel) {
      this.zoomLabel.textContent = this.t("canvas.zoom", { percent: Math.round(this.view.k * 100) });
    }
  }

  private draw(): void {
    const model = this.model();
    const world = this.world;
    world.replaceChildren();
    this.hasDrawn = true;
    this.ghostLayer = null;
    this.selectionLayer = null;
    this.boxSelectionLayer = null;
    this.jointElements.clear();
    this.wirePaint.clear();
    this.wireRowHighlights.clear();

    if (!model.boxes.length) {
      // in the middle of the box an empty model reports, so fitting the view
      // puts the sentence where the drawing would have been
      const box = model.bbox;
      text(
        box.x + box.w / 2,
        box.y + box.h / 2,
        this.t("schematic.empty"),
        { "font-size": 15, fill: palette().textDim, "text-anchor": "middle" },
        world,
      );
      return;
    }

    const gWires = el("g", {}, world);
    const gBoxes = el("g", {}, world);
    const gBoxSelection = el("g", { "pointer-events": "none" }, world);
    const gJoints = el("g", { "pointer-events": "none" }, world);
    const gSelection = el("g", { "pointer-events": "none" }, world);
    const gGhost = el("g", { "pointer-events": "none" }, world);
    this.boxSelectionLayer = gBoxSelection;
    this.selectionLayer = gSelection;
    this.ghostLayer = gGhost;

    // where the wires really land, gathered once: a dot is drawn from the line
    // itself, so it can never sit at a port nothing arrives at
    const ends = new Map<string, EndDot[]>();
    /** Occupied cavities need a separate handle for starting another wire. */
    const wired = new Set<string>();
    const land = (name: string, pin: number, dot: EndDot | undefined): void => {
      wired.add(`${name}:${pin}`);
      if (!dot) return;
      const list = ends.get(name);
      if (list) list.push(dot);
      else ends.set(name, [dot]);
    };
    const endOf = (wire: SchemWire, end: 0 | 1): EndDot | undefined => {
      const at = wire.points[end === 0 ? 0 : wire.points.length - 1];
      return at ? { at, wire: wire.id, end } : undefined;
    };

    for (const wire of model.wires) {
      this.drawWire(wire, gWires, false, false, true);
      land(wire.from.box, wire.from.pin, endOf(wire, 0));
      land(wire.to.box, wire.to.pin, endOf(wire, 1));
    }
    for (const box of model.boxes) {
      this.drawBox(box, ends.get(box.id) ?? [], gBoxes, false, wired, model.boxes);
    }
    for (const joint of model.joints) {
      this.drawJoint(joint, gJoints, false, true);
    }
    this.applySelection(model);
    if (this.ghost) this.drawGhost(this.ghost, model, gGhost);
  }

  /** Everything the document selection and focused wire light up. */
  private highlighted(model: Schematic): { boxes: Set<string>; wires: Set<string> } {
    const lit = schematicHighlight(model, this.store.selection, this.store.doc);
    for (const selection of this.store.also) {
      const additional = schematicHighlight(model, selection, this.store.doc);
      for (const id of additional.boxes) lit.boxes.add(id);
      for (const id of additional.wires) lit.wires.add(id);
    }
    if (this.focusedWire) lit.wires.add(this.focusedWire);
    return lit;
  }

  private updateSelection(): void {
    if (!this.cached || !this.selectionLayer) return;
    this.applySelection(this.cached);
  }

  /** Refreshes only selection-dependent pixels; the static layers keep their nodes. */
  private applySelection(model: Schematic): void {
    const lit = this.highlighted(model);
    const focused = lit.wires.size > 0 || lit.boxes.size > 0;

    for (const wire of model.wires) {
      const paint = this.wirePaint.get(wire.id);
      if (!paint) continue;
      const dimmed = focused && !lit.wires.has(wire.id);
      if (paint.halo) {
        const opacity = dimmed ? "0.12" : "0.85";
        if (paint.halo.getAttribute("opacity") !== opacity) paint.halo.setAttribute("opacity", opacity);
      }
      const opacity = dimmed ? "0.18" : "1";
      if (paint.main.getAttribute("opacity") !== opacity) paint.main.setAttribute("opacity", opacity);
      if (paint.tracer && paint.tracer.getAttribute("opacity") !== opacity)
        paint.tracer.setAttribute("opacity", opacity);
    }

    for (const [wireId, rows] of this.wireRowHighlights) {
      const selected = this.focusedWire === wireId;
      const fill = selected ? palette().selection : "transparent";
      const opacity = selected ? "0.18" : "1";
      for (const row of rows) {
        if (row.getAttribute("fill") !== fill) row.setAttribute("fill", fill);
        if (row.getAttribute("fill-opacity") !== opacity) row.setAttribute("fill-opacity", opacity);
      }
    }

    for (const [key, elements] of this.jointElements) {
      const litJoint = model.joints.some(
        (joint) => jointKey(joint) === key && (lit.boxes.has(joint.a) || lit.boxes.has(joint.b)),
      );
      const display = litJoint ? "none" : "inline";
      for (const element of elements) {
        if (element.getAttribute("display") !== display) element.setAttribute("display", display);
      }
    }

    this.boxSelectionLayer?.replaceChildren();
    this.selectionLayer?.replaceChildren();
    if (this.boxSelectionLayer) {
      for (const box of model.boxes) {
        if (!lit.boxes.has(box.id)) continue;
        el(
          "rect",
          {
            x: box.x,
            y: box.y,
            width: box.w,
            height: box.h,
            rx: 7,
            fill: "none",
            stroke: palette().selection,
            "stroke-width": 2.2,
            ...(box.unknown ? { "stroke-dasharray": "5 3" } : {}),
          },
          this.boxSelectionLayer,
        );
      }
    }
    if (!this.selectionLayer) return;
    for (const joint of model.joints) {
      if (!lit.boxes.has(joint.a) && !lit.boxes.has(joint.b)) continue;
      this.drawJoint(joint, this.selectionLayer, true);
    }
    // a lit wire is drawn a second time over the boxes: what is being followed
    // must not disappear behind the connectors it passes
    for (const wire of model.wires) {
      if (lit.wires.has(wire.id)) this.drawWire(wire, this.selectionLayer, false, true);
    }
  }

  /** The wire in hand, and the cavity it is over. */
  private drawGhost(ghost: SchemGhost, model: Schematic, parent: SVGGElement): void {
    const accent = palette().selection;
    const box = ghost.hot ? model.byName.get(ghost.hot.box) : undefined;
    if (ghost.hot && box) {
      const whole = ghost.hot.pin < 0;
      const colour = ghost.hot.ok ? accent : palette().errorStroke;
      el(
        "rect",
        {
          x: box.x,
          y: whole ? box.y : box.y + portOffset(box, ghost.hot.pin) - PIN_H / 2,
          width: box.w,
          height: whole ? box.h : PIN_H,
          rx: whole ? 7 : 3,
          fill: colour,
          "fill-opacity": 0.18,
          stroke: colour,
          "stroke-width": 1.6,
        },
        parent,
      );
    }
    el(
      "line",
      {
        x1: ghost.from.x,
        y1: ghost.from.y,
        x2: ghost.to.x,
        y2: ghost.to.y,
        stroke: ghost.hot && !ghost.hot.ok ? palette().errorStroke : accent,
        "stroke-width": 2.2,
        "stroke-dasharray": "6 4",
        "stroke-linecap": "round",
      },
      parent,
    );
    el("circle", { cx: ghost.to.x, cy: ghost.to.y, r: 4.5, fill: accent }, parent);
  }

  /* ---------------- boxes ---------------- */

  private drawBox(
    box: SchemBox,
    ends: readonly EndDot[],
    parent: SVGGElement,
    _lit: boolean,
    wired: ReadonlySet<string>,
    boxes: readonly SchemBox[],
  ): void {
    // a table left behind by a connector that became a splice
    const orphan = !!box.orphan;
    const equipment = box.nodeId && equipmentForNode(this.store.doc, box.nodeId);
    const g = el(
      "g",
      {
        transform: `translate(${box.x},${box.y})`,
        "data-sch": "box",
        "data-id": box.id,
        ...(equipment && equipment.equipmentNodeId === box.nodeId ? { "data-tip": box.title } : {}),
        style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
      },
      parent,
    );

    el(
      "rect",
      {
        x: 0,
        y: 0,
        width: box.w,
        height: box.h,
        rx: 7,
        fill: palette().tableBg,
        stroke: palette().tableBorder,
        "stroke-width": 1.2,
        ...(box.unknown ? { "stroke-dasharray": "5 3" } : {}),
      },
      g,
    );
    el(
      "path",
      {
        d: `M0,7 A7,7 0 0 1 7,0 L${box.w - 7},0 A7,7 0 0 1 ${box.w},7 L${box.w},${HEAD_H} L0,${HEAD_H} Z`,
        fill: palette().tableTitleBg,
        stroke: "none",
      },
      g,
    );
    el(
      "line",
      { x1: 0, y1: HEAD_H, x2: box.w, y2: HEAD_H, stroke: palette().tableBorder, "stroke-width": 1 },
      g,
    );
    // the box is sized for its title, so this only ever has to shorten one that
    // the estimate the layout works in could not quite measure
    text(
      box.w / 2,
      HEAD_H - 8,
      ellipsize(box.title, 12.5, box.w - (orphan ? 40 : 14), true),
      {
        "font-size": 12.5,
        "font-weight": 700,
        "text-anchor": "middle",
        fill: orphan ? palette().errorStroke : palette().text,
      },
      g,
    );
    if (orphan) {
      text(8, HEAD_H - 8, "⚠", { "font-size": 12.5, fill: palette().errorStroke }, g).setAttribute(
        "data-tip",
        this.t("table.noConnector"),
      );
    }

    if (box.connectorType) {
      drawConnectorProjections(g, box.connectorType, this.t, {
        x: (box.w - connectorProjectionsSize(box.connectorType).w) / 2,
        y: HEAD_H,
        components: this.store.doc.components,
        componentAssignments: this.store.doc.componentAssignments,
      });
    }
    if (box.nodeId && box.equipmentArtworkHeight) {
      const equipment = equipmentForNode(this.store.doc, box.nodeId);
      const component = equipment && equipmentComponent(this.store.doc, equipment);
      if (component) {
        drawEquipmentArtwork(g, component, {
          x: 6,
          y: HEAD_H + 4,
          w: box.w - 12,
          h: box.equipmentArtworkHeight - 8,
        });
      }
    }
    if (box.equipmentInternal) this.drawEquipmentInternal(box, box.equipmentInternal, g);

    const terminationX = box.w - (box.terminationWidth ?? 0);
    const gridY = box.pins.length ? portOffset(box, 0) - PIN_H / 2 : HEAD_H;
    const cavityW = Math.max(12, ...box.pins.map((pin) => textWidth(pin.cavity, 10.5, true)));
    const sharedCavities = box.pins.some((pin) => (pin.cavitySpan ?? 1) > 1);
    // A shared contact column needs the same left margin on every row,
    // including vacant pins. Reserve it only when a handle is inside the box.
    const sharedInset =
      sharedCavities &&
      box.pins.some((_, index) => wired.has(`${box.id}:${index}`) && occupiedPortX(box, index, 0, boxes) > 0)
        ? ADD_PORT_INSET
        : 0;
    const contactX = 11 + cavityW + (sharedCavities ? sharedInset + 4 : ADD_PORT_INSET);
    if (sharedCavities) {
      el(
        "line",
        { x1: contactX - 4, y1: gridY, x2: contactX - 4, y2: box.h - 6, stroke: palette().tableLine },
        g,
      );
    }
    if (box.terminationWidth) {
      el("rect", { x: 0, y: gridY - PIN_H, width: box.w, height: PIN_H, fill: palette().tableHeadBg }, g);
      text(
        terminationX + 5,
        gridY - 5,
        this.t("table.head.termination"),
        { "font-size": 10.5, "font-weight": 600, fill: palette().text },
        g,
      );
      el("line", { x1: 0, y1: gridY, x2: box.w, y2: gridY, stroke: palette().tableLine }, g);
      el(
        "line",
        { x1: terminationX, y1: gridY - PIN_H, x2: terminationX, y2: box.h - 6, stroke: palette().tableLine },
        g,
      );
    }
    box.pins.forEach((pin, index) => {
      const y = portOffset(box, index);
      const occupied = wired.has(`${box.id}:${index}`);
      const left = occupied ? occupiedPortX(box, index, 0, boxes) : 0;
      const right = occupied ? occupiedPortX(box, index, box.w, boxes) : box.w;
      const leftInset = left > 0 ? ADD_PORT_INSET : 0;
      const rightInset = right < box.w ? ADD_PORT_INSET : 0;
      const cavitySpan = pin.cavitySpan ?? 1;
      const terminationSpan = pin.terminationSpan ?? 1;
      if (index) {
        el(
          "line",
          {
            x1: cavitySpan ? 6 : contactX - 4,
            y1: y - PIN_H / 2,
            x2: terminationSpan ? box.w - 6 : terminationX,
            y2: y - PIN_H / 2,
            stroke: palette().tableLine,
            "stroke-width": 0.7,
            opacity: 0.7,
          },
          g,
        );
      }
      const row = el(
        "g",
        { "data-sch": "pin", "data-id": box.id, "data-pin": index, "data-row": pin.row },
        g,
      );
      if (cavitySpan) {
        text(
          7 + (sharedCavities ? sharedInset : leftInset),
          y + ((cavitySpan - 1) * PIN_H) / 2 + 3.6,
          pin.cavity,
          { "font-size": 10.5, "font-weight": 700, fill: palette().textDim },
          row,
        );
      }
      const labelX = sharedCavities ? contactX : 11 + cavityW + leftInset;
      const swatchX = terminationX - SWATCH_W - 6 - (box.terminationWidth ? 0 : rightInset);
      const room = swatchX - labelX - 6;
      const wireRow = pin.wireId
        ? el("g", { "data-sch": "wire", "data-id": pin.wireId, style: "cursor:pointer" }, row)
        : row;
      if (pin.wireId) {
        const highlight = el(
          "rect",
          {
            x: Math.min(labelX - 4, contactX - 4),
            y: y - PIN_H / 2 + 1,
            width: Math.max(0, swatchX + SWATCH_W + 3 - Math.min(labelX - 4, contactX - 4)),
            height: PIN_H - 2,
            fill: "transparent",
            "fill-opacity": 1,
          },
          wireRow,
        );
        const rows = this.wireRowHighlights.get(pin.wireId);
        if (rows) rows.push(highlight);
        else this.wireRowHighlights.set(pin.wireId, [highlight]);
      }
      const label = [pin.wireLabel, pin.label].filter(Boolean).join(" · ");
      if (room > 10 && label) {
        text(labelX, y + 3.6, ellipsize(label, 11, room), { "font-size": 11, fill: palette().text }, wireRow);
      }
      this.drawSwatch(pin.color, swatchX, y - SWATCH_H / 2, wireRow);
      if (box.terminationWidth && terminationSpan && pin.termination) {
        text(
          terminationX + 5,
          y + ((terminationSpan - 1) * PIN_H) / 2 + 3.6,
          ellipsize(pin.termination, 11, box.terminationWidth - 10 - ADD_PORT_INSET),
          { "font-size": 11, fill: palette().text },
          row,
        );
      }
      this.drawPort(g, box, index, 0, left, y, occupied);
      this.drawPort(g, box, index, box.w, right, y, occupied);
    });

    this.drawSplice(
      box,
      ends.map((e) => e.at),
      g,
    );
    // a box with no cavities is one electrical point, and a wire can start from
    // it on either side; the handles of the wires already on it are drawn after
    // these, so they win where the two meet
    if (!box.pins.length) {
      const y = portOffset(box, -1);
      const occupied = wired.has(`${box.id}:-1`);
      for (const edge of [0, box.w])
        this.drawPort(g, box, -1, edge, occupied ? occupiedPortX(box, -1, edge, boxes) : edge, y, occupied);
    }
    for (const end of ends) {
      const cx = end.at.x - box.x;
      const cy = end.at.y - box.y;
      el("circle", { cx, cy, r: 3, fill: palette().tableBorder, "pointer-events": "none" }, g);
      // the end of a wire is a handle: picked up, it moves the wire to another cavity
      el(
        "circle",
        {
          cx,
          cy,
          r: END_GRAB,
          fill: "transparent",
          "data-sch": "end",
          "data-wire": end.wire,
          "data-end": end.end,
          style: this.store.readOnly ? "cursor:pointer" : "cursor:grab",
        },
        g,
      );
    }
  }

  private drawEquipmentInternal(box: SchemBox, internal: EquipmentInternal, parent: SVGGElement): void {
    const top = HEAD_H + (box.equipmentArtworkHeight ?? 0);
    const row = EQUIPMENT_INTERNAL_ROW;
    const height = equipmentInternalPanelHeight(internal);
    const panel = el("g", { "data-eq-panel": "internal" }, parent);
    el(
      "rect",
      {
        x: 4,
        y: top,
        width: Math.max(1, box.w - 8),
        height: Math.max(1, height),
        rx: 3,
        fill: palette().tableHeadBg,
        stroke: palette().tableLine,
        "stroke-width": 0.8,
      },
      panel,
    );
    const font = 9.5;
    const left = 8;
    const right = box.w - 8;
    internal.slots.forEach((slot, index) => {
      const y = top + index * row;
      const ratedCurrentA = slot.fuse?.ratedCurrentA;
      const group = el(
        "g",
        {
          "data-eq-slot": slot.id,
          "data-slot": slot.id,
          "data-fuse": slot.fuse ? "installed" : "empty",
          ...(ratedCurrentA !== undefined ? { "data-rating": String(ratedCurrentA) } : {}),
        },
        panel,
      );
      const baseline = y + 12.5;
      const title = `${slot.id} ${slot.from}→${slot.to}`;
      text(left, baseline, title, { "font-size": font, "font-weight": 600, fill: palette().text }, group);
      const statusX = Math.min(box.w - 40, Math.max(left + textWidth(title, font, true) + 8, 82));
      if (slot.fuse) {
        const color = slot.fuse.color ?? palette().selection;
        el(
          "rect",
          {
            x: statusX,
            y: y + 4,
            width: 4,
            height: row - 8,
            rx: 1,
            fill: color,
            stroke: palette().swatchBorder,
            "stroke-width": 0.6,
          },
          group,
        );
        const label = slot.fuse.label;
        const rating =
          ratedCurrentA !== undefined ? this.t("equipment.fuse.rating", { value: ratedCurrentA }) : "";
        const hasRating =
          ratedCurrentA !== undefined &&
          (label.includes(String(ratedCurrentA)) || label.includes(String(ratedCurrentA).replace(".", ",")));
        const caption = hasRating ? label : [label, rating].filter(Boolean).join(" · ");
        const textX = statusX + 8;
        if (right - textX > 4)
          text(
            textX,
            baseline,
            ellipsize(caption, font, right - textX),
            { "font-size": font, fill: palette().text },
            group,
          );
      } else {
        el(
          "line",
          {
            x1: statusX,
            y1: y + row / 2,
            x2: statusX + 12,
            y2: y + row / 2,
            stroke: palette().textDim,
            "stroke-width": 1,
            "stroke-dasharray": "2 2",
          },
          group,
        );
        const empty = this.t("equipment.fuse.empty");
        const textX = statusX + 16;
        if (right - textX > 4)
          text(
            textX,
            baseline,
            ellipsize(empty, font, right - textX),
            { "font-size": font, fill: palette().textDim },
            group,
          );
      }
    });
  }

  /** The handle can move inward or outward; its logical wire attachment stays on the edge. */
  private drawPort(
    parent: SVGGElement,
    box: SchemBox,
    pin: number,
    edge: number,
    x: number,
    y: number,
    occupied: boolean,
  ): void {
    if (this.store.readOnly) return;
    const port = {
      "data-sch": "port",
      "data-id": box.id,
      "data-pin": pin,
      "data-x": edge,
      style: "cursor:crosshair",
    };
    const attributes = {
      cx: x,
      cy: y,
      r: occupied ? ADD_PORT_RADIUS : FREE_PORT_RADIUS,
      fill: palette().tableBg,
      stroke: palette().selection,
      "stroke-width": 1.6,
    };
    if (!occupied) {
      el("circle", { ...port, ...attributes, class: "sch-port" }, parent);
      return;
    }
    const handle = el("g", { ...port, class: "sch-port--add" }, parent);
    // Keep the outside handle in the box's hover area while the pointer crosses the gap.
    if (x < 0 || x > box.w) {
      el(
        "rect",
        {
          x: Math.min(x, edge),
          y: y - ADD_PORT_RADIUS,
          width: Math.abs(x - edge),
          height: 2 * ADD_PORT_RADIUS,
          fill: "transparent",
        },
        handle,
      );
    }
    el("circle", attributes, handle);
    el(
      "path",
      {
        d: `M${x - 3},${y}h6 M${x},${y - 3}v6`,
        stroke: palette().selection,
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "pointer-events": "none",
      },
      handle,
    );
  }

  /**
   * What a splice or a ring terminal does to the wires that reach it: joins
   * them.
   *
   * A box with no cavities is one electrical point, and every wire arriving at
   * it is the same point. Drawn as a plain rectangle with lines stopping at its
   * edge, that is exactly what it does not say: it looks like a connector
   * whose pin-out somebody forgot to fill in. So the wires are taken inside and
   * brought onto a bar: the mark a schematic has always used for a splice, and
   * the reason the two sides are drawn joined right through the middle.
   */
  private drawSplice(box: SchemBox, ends: readonly Point[], parent: SVGGElement): void {
    if (box.pins.length || ends.length < 2) return;
    // Where the wires really arrive, which is not the middle of the box: the
    // header takes the top of it. A bar drawn down the middle of the box ends
    // in mid-air a few units above everything it is supposed to be joining.
    const centre = portOffset(box, -1);
    // the same weight as the wires it is joining: this is those wires carrying
    // on inside the connector, not a busbar they are bolted to
    const join = {
      fill: "none",
      stroke: palette().text,
      "stroke-width": WIRE_W,
      "stroke-linecap": "round",
      "pointer-events": "none",
    } as const;

    const sides = [
      { at: SPLICE_INSET, edge: 0, ys: [] as number[] },
      { at: box.w - SPLICE_INSET, edge: box.w, ys: [] as number[] },
    ];
    for (const end of ends) {
      const side = end.x < box.x + box.w / 2 ? sides[0]! : sides[1]!;
      side.ys.push(end.y - box.y);
    }
    const used = sides.filter((side) => side.ys.length);

    for (const side of used) {
      // each wire sweeps in from where it arrived to the one point they share,
      // the curve taking the whole of the run rather than turning a corner on it
      const reach = (side.at - side.edge) * 0.55;
      for (const y of side.ys) {
        el(
          "path",
          {
            ...join,
            d:
              `M${side.edge},${y} ` +
              `C${side.edge + reach},${y} ${side.at - reach},${centre} ${side.at},${centre}`,
          },
          parent,
        );
      }
      // and a dot where they meet, which is the mark for a junction, only
      // where something really does meet, never on a wire passing through
      if (side.ys.length > 1) {
        el(
          "circle",
          { cx: side.at, cy: centre, r: WIRE_W * 1.4, fill: palette().text, "pointer-events": "none" },
          parent,
        );
      }
    }
    if (used.length === 2) {
      el("path", { ...join, d: `M${used[0]!.at},${centre} L${used[1]!.at},${centre}` }, parent);
    }
  }

  /** The colour of a wire, as bands, the way the cavity tables draw it. */
  private drawSwatch(value: string, x: number, y: number, parent: SVGGElement): void {
    const bands = colorsOf(value);
    if (!bands) {
      if (!value) return;
      text(
        x + SWATCH_W,
        y + SWATCH_H - 1,
        ellipsize(value, 9, SWATCH_W + 8),
        { "font-size": 9, "text-anchor": "end", fill: palette().textDim },
        parent,
      );
      return;
    }
    const w = SWATCH_W / bands.length;
    bands.forEach((hex, i) => {
      el(
        "rect",
        { x: x + i * w, y, width: w, height: SWATCH_H, fill: hex, "pointer-events": "none" },
        parent,
      );
    });
    el(
      "rect",
      {
        x,
        y,
        width: SWATCH_W,
        height: SWATCH_H,
        rx: 1.5,
        fill: "none",
        stroke: palette().swatchBorder,
        "stroke-width": 0.8,
        "pointer-events": "none",
      },
      parent,
    );
  }

  /* ---------------- joints ---------------- */

  /**
   * A mated pair, drawn as one arrow with a head at each end.
   *
   * The same mark the sheet uses, for the same reason: neither of the two is
   * the source, they plug into each other. It is deliberately not a wire
   * (plain, thin, and in the colour of the writing rather than of a conductor)
   * because nothing is cut to this length and no circuit runs *along* it.
   */
  private drawJoint(joint: SchemJoint, parent: SVGGElement, lit: boolean, record = false): void {
    const dx = joint.to.x - joint.from.x;
    const dy = joint.to.y - joint.from.y;
    const span = Math.hypot(dx, dy);
    if (span < JOINT_GAP * 2 + 4) return; // nose to nose: the pairing is plain to see
    const ux = dx / span;
    const uy = dy / span;
    const line = {
      stroke: lit ? palette().selection : palette().textDim,
      "stroke-width": lit ? 2 : 1.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      fill: "none",
      "pointer-events": "none",
    };

    const elements: SVGElement[] = [];
    const add = (d: string): void => {
      const node = el("path", { ...line, d }, parent);
      if (record) elements.push(node);
    };
    const a = { x: joint.from.x + ux * JOINT_GAP, y: joint.from.y + uy * JOINT_GAP };
    const b = { x: joint.to.x - ux * JOINT_GAP, y: joint.to.y - uy * JOINT_GAP };
    add(`M${a.x},${a.y} L${b.x},${b.y}`);

    // a head at each end, pointing into the connector it belongs to
    for (const [at, dir] of [
      [a, -1],
      [b, 1],
    ] as const) {
      const back = { x: at.x - ux * dir * JOINT_ARROW, y: at.y - uy * dir * JOINT_ARROW };
      const wing = JOINT_ARROW * 0.5;
      add(
        `M${back.x - uy * wing},${back.y + ux * wing} L${at.x},${at.y} ` +
          `L${back.x + uy * wing},${back.y - ux * wing}`,
      );
    }
    if (record) this.jointElements.set(jointKey(joint), elements);
  }

  /* ---------------- wires ---------------- */

  private drawWire(wire: SchemWire, parent: SVGGElement, dimmed: boolean, lit = false, record = false): void {
    if (wire.points.length < 2) return;
    const d = filletedPath(wire.points, CORNER_R);
    const bands = wire.bands ?? [];
    const base = bands[0] ?? UNKNOWN_WIRE;
    const shape = { d, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };

    if (lit) {
      el(
        "path",
        { ...shape, stroke: palette().selection, "stroke-width": WIRE_W + 5, opacity: 0.45 },
        parent,
      );
    }
    // a black wire on the dark sheet is outlined, or it cannot be followed
    const halo = wireHalo(base);
    let haloNode: SVGPathElement | undefined;
    if (halo) {
      haloNode = el(
        "path",
        {
          ...shape,
          stroke: halo,
          "stroke-width": WIRE_W + 2.6,
          opacity: dimmed ? 0.12 : 0.85,
          "pointer-events": "none",
        },
        parent,
      );
    }
    const mainNode = el(
      "path",
      {
        ...shape,
        stroke: base,
        "stroke-width": WIRE_W,
        opacity: dimmed ? 0.18 : 1,
        ...(wire.unreachable ? { "stroke-dasharray": "7 5" } : {}),
        "pointer-events": "none",
      },
      parent,
    );
    // a banded wire carries its tracer along it, the same reading as on the sheet
    let tracerNode: SVGPathElement | undefined;
    if (bands.length > 1) {
      tracerNode = el(
        "path",
        {
          ...shape,
          stroke: bands[1]!,
          "stroke-width": WIRE_W,
          "stroke-dasharray": "4 7",
          opacity: dimmed ? 0.18 : 1,
          "pointer-events": "none",
        },
        parent,
      );
    }
    if (record) this.wirePaint.set(wire.id, { halo: haloNode, main: mainNode, tracer: tracerNode });
    if (lit) return;
    el(
      "path",
      {
        ...shape,
        stroke: "transparent",
        "stroke-width": WIRE_HIT,
        "data-sch": "wire",
        "data-id": wire.id,
        style: "cursor:pointer",
      },
      parent,
    );
  }

  /* ---------------- view ---------------- */

  fitView(): void {
    const box = this.model().bbox;
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return; // hidden view: nothing to fit to yet
    const raw = Math.min(rect.width / box.w, rect.height / box.h);
    const k = Number.isFinite(raw) && raw > 0 ? clamp(raw, MIN_ZOOM, FIT_ZOOM) : 1;
    // fitted to this size: the next draw has nothing left to make up for
    this.size = { w: rect.width, h: rect.height };
    this.view = {
      k,
      x: (rect.width - box.w * k) / 2 - box.x * k,
      y: (rect.height - box.h * k) / 2 - box.y * k,
    };
    this.fittedView = { ...this.view };
    this.requestViewUpdate();
  }

  centerOn(rect: Rect): void {
    const area = this.svg.getBoundingClientRect();
    if (!area.width) return;
    this.view = {
      k: this.view.k,
      x: area.width / 2 - (rect.x + rect.w / 2) * this.view.k,
      y: area.height / 2 - (rect.y + rect.h / 2) * this.view.k,
    };
    this.requestViewUpdate();
  }

  /** Brings the box of a connector into the middle of this view. */
  centerOnBox(name: string): boolean {
    const box = this.model().byName.get(name);
    if (!box) return false;
    this.centerOn({ x: box.x, y: box.y, w: box.w, h: box.h });
    return true;
  }

  setPan(x: number, y: number): void {
    this.view = { ...this.view, x, y };
    this.requestViewUpdate();
  }

  pan(): Point {
    return { x: this.view.x, y: this.view.y };
  }

  zoomBy(factor: number, pivotScreen?: Point): void {
    const k = clamp(this.view.k * factor, MIN_ZOOM, MAX_ZOOM);
    if (k === this.view.k) return;
    const rect = this.svg.getBoundingClientRect();
    const px = pivotScreen ? pivotScreen.x - rect.left : rect.width / 2;
    const py = pivotScreen ? pivotScreen.y - rect.top : rect.height / 2;
    this.view = {
      k,
      x: px - ((px - this.view.x) * k) / this.view.k,
      y: py - ((py - this.view.y) * k) / this.view.k,
    };
    this.requestViewUpdate();
  }

  screenToWorld(ev: { clientX: number; clientY: number }): Point {
    const rect = this.svg.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left - this.view.x) / this.view.k,
      y: (ev.clientY - rect.top - this.view.y) / this.view.k,
    };
  }
}
