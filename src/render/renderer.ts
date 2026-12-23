import type { LiveDragKind, RendererApi } from "@/app/context";
import { colorOf, isLightColor } from "@/core/colors";
import { documentComponentLabel } from "@/core/component-library";
import { sourceComponentId } from "@/core/document-components";
import { connectorTypeConflicts, connectorTypeForTable } from "@/core/connector-types";
import {
  equipmentAtConnector,
  equipmentComponent,
  equipmentForNode,
  equipmentSlots,
  fuseRating,
  isDirectEquipmentComponent,
  isDirectEquipmentInstance,
  isEquipmentBodyTable,
} from "@/core/equipment";
import {
  FACINGS,
  branchDirection,
  facingVector,
  findInline,
  findNode,
  findSegment,
  findTable,
  isOrphanTable,
  mateOf,
  nodeDegree,
  nodeForTable,
  segmentEnds,
  segmentPath,
  segmentsOf,
  tableForNode,
} from "@/core/doc";
import { alongPolyline, clamp, dist, readableAngle } from "@/core/geometry";
import type { Store } from "@/core/store";
import type {
  DirectEquipmentInstance,
  DocumentComponent,
  HarnessDoc,
  HNode,
  Inline,
  Point,
  Rect,
  Segment,
  Selection,
  Table,
  Viewport,
} from "@/core/types";
import type { Translate } from "@/i18n";
import { drawJunctionBoot } from "./boot";
import {
  drawConnectorEndBoot,
  layoutConnectorEndBoot,
  layoutTableEndProtection,
} from "./connector-end-protection";
import { connectorSymbol } from "./connectors";
import { componentArtwork, inlineComponentArtwork } from "./component-artwork";
import { drawEquipmentArtwork } from "./equipment";
import { drawJunctionFitting, layoutJunctionFittings } from "./junction-fittings";
import { drawRouteProtectionLabels, routeProtectionLabels } from "./route-protection";
import { drawTable, tableRowsBounds, tableSize } from "./tables";
import type { FoundMarks } from "./tables";
import { checkWireEnds } from "@/core/wireends";
import { el, text, textWidth } from "./svg";
import { palette, withPaper } from "./palette";
import { BEND_R, WirePreview, fillet, filletedPath } from "./wires";
import type { Sight } from "./wires";

/* ---------------- rendering constants ---------------- */

/** Thicknesses of the branch double line and of the transparent hit area. */
const W_OUTER = 9;
const W_INNER = 5.5;
const W_HIT = 16;
/** Radius of the invisible circle that makes a junction grabbable. */
const NODE_HIT_R = 11;
/** Length of the arrowheads that mark a mated pair. */
const JOINT_ARROW = 7;
/**
 * Clearance between the face of a connector and where the arrow of its joint
 * begins. Started any nearer, the arrowhead is drawn under the symbol, which is
 * painted over it: the arrow then looks as though it stops short of nothing.
 */
const JOINT_GAP = 4;
/** How far above its connector the name of a mated one sits. */
const LABEL_LIFT = 20;
const CONNECTOR_LABEL_FONT = 12.5;
const EQUIPMENT_BODY_W = 100;
const EQUIPMENT_BODY_H = 52;
const EQUIPMENT_DIRECT_W = 160;
const EQUIPMENT_DIRECT_VIEW_W = 620;
const EQUIPMENT_DIRECT_VIEW_H = 176;
const EQUIPMENT_DIRECT_H = (EQUIPMENT_DIRECT_W * EQUIPMENT_DIRECT_VIEW_H) / EQUIPMENT_DIRECT_VIEW_W;
const FUSE_ART_W = 36;
const FUSE_ART_H = 120;

function equipmentBodySize(component: DocumentComponent): { w: number; h: number } {
  return isDirectEquipmentComponent(component)
    ? { w: EQUIPMENT_DIRECT_W, h: EQUIPMENT_DIRECT_H }
    : { w: EQUIPMENT_BODY_W, h: EQUIPMENT_BODY_H };
}
/** The buttons that point a connector: how far past its nose, and how big. */
const FACE_PICK_OUT = 26;
const FACE_PICK_R = 11;
/** Size of the handle a bend is dragged by, shown only on a selected branch. */
const BEND_HANDLE_R = 5;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
/** Highest zoom the automatic fit may reach; beyond it the drawing blows up. */
const FIT_ZOOM = 2;
/** Margin around the content, in document units. */
const CONTENT_MARGIN = 70;
/** Box used when the document is empty. */
const EMPTY_BOX: Rect = { x: 0, y: 0, w: 800, h: 600 };

/** Choose an area outside the overlapping panel that best fits the selected object. */
export function reportViewport(
  area: Rect,
  avoid: Rect,
  target: Rect,
  zoom: number,
  fallback?: Rect,
): { area: Rect; zoom: number; target: Rect } {
  const left = Math.max(area.x, avoid.x);
  const right = Math.min(area.x + area.w, avoid.x + avoid.w);
  const top = Math.max(area.y, avoid.y);
  const bottom = Math.min(area.y + area.h, avoid.y + avoid.h);
  const regions =
    left < right && top < bottom
      ? [
          { ...area, w: left - area.x },
          { ...area, x: right, w: area.x + area.w - right },
          { ...area, h: top - area.y },
          { ...area, y: bottom, h: area.y + area.h - bottom },
        ]
      : [area];
  const fit = (region: Rect): number => {
    const margin = Math.min(12, region.w / 4, region.h / 4);
    return Math.min(
      zoom,
      (region.w - 2 * margin) / Math.max(1, target.w),
      (region.h - 2 * margin) / Math.max(1, target.h),
    );
  };
  const best = regions
    .filter((region) => region.w > 0 && region.h > 0)
    .sort((a, b) => fit(b) - fit(a) || b.w * b.h - a.w * a.h)[0];
  // A widely separated set of rows can span more room than the minimum zoom allows.
  // Bring one affected row into view instead of centring empty space between them.
  if (best && fallback && fit(best) < MIN_ZOOM) return reportViewport(area, avoid, fallback, zoom);
  return best
    ? { area: best, zoom: Math.min(zoom, Math.max(MIN_ZOOM, fit(best))), target }
    : { area, zoom, target };
}

/** A point `by` along the way from `from` towards `toward`. */
function stepFrom(from: Point, toward: Point, by: number): Point {
  const len = dist(from, toward);
  if (!len) return { ...from };
  return { x: from.x + ((toward.x - from.x) / len) * by, y: from.y + ((toward.y - from.y) / len) * by };
}

const gridPattern = (): string =>
  '<pattern id="gridP" width="20" height="20" patternUnits="userSpaceOnUse">' +
  `<path d="M20 0H0V20" fill="none" stroke="${palette().grid}" stroke-width="1"/></pattern>`;

export interface RendererOptions {
  store: Store;
  t: Translate;
  svg: SVGSVGElement;
  world: SVGGElement;
  zoomLabel?: HTMLElement | null;
}

/** Stable drawing layers kept by a full draw for incremental live updates. */
interface RendererLayers {
  tables: SVGGElement;
  protection: SVGGElement;
  endProtection: SVGGElement;
  segOuter: SVGGElement;
  segInner: SVGGElement;
  boot: SVGGElement;
  junctions: SVGGElement;
  strands: SVGGElement;
  segLabels: SVGGElement;
  inlines: SVGGElement;
  joints: SVGGElement;
  connectors: SVGGElement;
}

interface SegmentGroups {
  outer: SVGGElement;
  inner: SVGGElement;
  labels: SVGGElement;
}

/**
 * Drawing engine. Content changes rebuild `#world` from the document. Moving
 * the camera keeps the existing drawing and refreshes only the visible strands.
 *
 * Hover, cross-view highlights and the branch preview redraw only the overlay
 * layer. Requests made in the same frame are coalesced, with a content redraw
 * taking priority over camera and overlay updates.
 */
export class Renderer implements RendererApi {
  hoverNodeId: string | null = null;
  branchPreviewTo: Point | null = null;
  highlight: { nodes: ReadonlySet<string>; segments: ReadonlySet<string> } | null = null;
  /** what Find has turned up in the tables, while the Find panel is open */
  found: FoundMarks | null = null;
  reportRows: RendererApi["reportRows"] = null;

  private readonly store: Store;
  private readonly t: Translate;
  private readonly svg: SVGSVGElement;
  private readonly world: SVGGElement;
  private readonly zoomLabel: HTMLElement | null;

  private frame: number | null = null;
  private needsRedraw = true;
  private needsLiveGeometry = false;
  private needsViewUpdate = false;
  private needsOverlayRedraw = false;
  private liveDrag: { kind: LiveDragKind; id: string } | null = null;
  private layers: RendererLayers | null = null;
  private tableGroups = new Map<string, SVGGElement>();
  private segmentGroups = new Map<string, SegmentGroups>();
  private bendGroups = new Map<string, { outer: SVGGElement; inner: SVGGElement }>();
  private inlineGroups = new Map<string, SVGGElement>();
  private nodeGroups = new Map<string, SVGGElement>();
  private junctionGroups = new Map<string, SVGGElement>();
  private wirePreview: WirePreview | null = null;
  private wirePreviewLayer: SVGGElement | null = null;
  private selectionLayer: SVGGElement | null = null;
  private previewKey: string | null = null;
  private connectorLabels = new Map<string, SVGTextElement>();
  private overlay: SVGGElement | null = null;
  /** Grid box during export; outside export the grid is unbounded. */
  private exportRect: Rect | null = null;
  /** Size of the sheet at the last draw, to keep the middle where it was. */
  private size = { w: 0, h: 0 };
  /** What the last fit produced, to tell a chosen view from an offered one. */
  private fittedView: Viewport | null = null;

  constructor(opts: RendererOptions) {
    this.store = opts.store;
    this.t = opts.t;
    this.svg = opts.svg;
    this.world = opts.world;
    this.zoomLabel = opts.zoomLabel ?? null;
  }

  /* ---------------- draw cycle ---------------- */

  requestRedraw(): void {
    this.needsRedraw = true;
    this.scheduleFrame();
  }

  /** Moves the camera and refreshes the layer that depends on its visible area. */
  requestViewUpdate(): void {
    this.needsViewUpdate = true;
    this.scheduleFrame();
  }

  requestOverlayRedraw(): void {
    this.needsOverlayRedraw = true;
    this.scheduleFrame();
  }

  beginLiveDrag(kind: LiveDragKind, id: string): void {
    this.liveDrag = { kind, id };
  }

  endLiveDrag(): void {
    this.liveDrag = null;
    this.needsLiveGeometry = false;
  }

  requestLiveRedraw(): void {
    if (!this.liveDrag || !this.layers) {
      this.requestRedraw();
      return;
    }
    this.needsLiveGeometry = true;
    this.scheduleFrame();
  }

  private scheduleFrame(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.needsRedraw) {
        this.redrawNow();
        return;
      }
      const updateView = this.needsViewUpdate;
      const redrawOverlay = this.needsOverlayRedraw;
      const liveGeometry = this.needsLiveGeometry;
      this.needsViewUpdate = false;
      this.needsOverlayRedraw = false;
      this.needsLiveGeometry = false;
      try {
        if (liveGeometry) {
          let updated = false;
          try {
            updated = this.updateLiveGeometry();
          } catch {
            updated = false;
          }
          if (!updated) {
            this.needsRedraw = true;
            this.redrawNow();
            return;
          }
        }
        if (updateView) {
          this.keepCentre();
          this.applyView();
          this.wirePreview?.update(this.sight());
        }
        if (redrawOverlay && this.overlay) {
          const doc = this.store.doc;
          if (this.selectionKey() !== this.previewKey) this.rebuildWirePreview(doc);
          if (this.selectionLayer) {
            this.selectionLayer.replaceChildren();
            this.drawSelectionControls(doc, this.selectionLayer);
          }
          this.overlay.replaceChildren();
          this.drawOverlays(doc, this.overlay);
        }
      } catch (error) {
        this.needsRedraw = true;
        throw error;
      }
    });
  }

  redrawNow(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    this.needsRedraw = false;
    this.needsLiveGeometry = false;
    this.needsViewUpdate = false;
    this.needsOverlayRedraw = false;
    try {
      this.draw();
    } catch (error) {
      this.needsRedraw = true;
      throw error;
    }
  }

  /**
   * Holds the middle of the sheet still when the sheet changes size.
   *
   * The window being resized used to leave the drawing wherever the top left
   * corner happened to put it; with the schematic alongside, the sheet also
   * changes width every time the views are switched, and a drawing that slides
   * off the edge each time is not something anybody would put up with.
   */
  private keepCentre(): void {
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = (rect.width - this.size.w) / 2;
    const dy = (rect.height - this.size.h) / 2;
    const known = this.size.w > 0;
    const view = this.store.view;
    // put the new size away before moving the view: setView asks for a redraw,
    // and the one it asks for has to find nothing left to correct
    this.size = { w: rect.width, h: rect.height };
    if (!known || (!dx && !dy)) return;
    // A view still exactly as the last fit left it was never chosen by anybody,
    // so it is fitted again to the size it now has. One somebody panned or
    // zoomed themselves is theirs: it keeps what was in the middle, and the
    // scale they picked.
    if (this.fittedView && sameView(view, this.fittedView)) {
      this.fitView();
      return;
    }
    this.store.setView({ k: view.k, x: view.x + dx, y: view.y + dy });
  }

  private applyView(): void {
    const view = this.store.view;
    this.world.setAttribute("transform", `translate(${view.x},${view.y}) scale(${view.k})`);
    if (this.zoomLabel) {
      this.zoomLabel.textContent = this.t("canvas.zoom", { percent: Math.round(view.k * 100) });
    }
  }

  private draw(): void {
    // not while exporting: that draw runs at a fixed box of its own, and moving
    // the working view from inside it would be a side effect of saving a file
    if (this.exportRect === null) this.keepCentre();
    const doc = this.store.doc;
    const exporting = this.exportRect !== null;
    const world = this.world;

    world.replaceChildren();
    this.applyView();
    this.layers = null;
    this.tableGroups.clear();
    this.segmentGroups.clear();
    this.bendGroups.clear();
    this.inlineGroups.clear();
    this.nodeGroups.clear();
    this.junctionGroups.clear();

    // The grid is a pattern defined in the document, so its colour has to be
    // realigned with the theme, or it would stay the light one from the HTML and on
    // a dark background it would swamp the drawing.
    this.svg.querySelector("#gridP path")?.setAttribute("stroke", palette().grid);

    const grid = this.exportRect ?? { x: -5000, y: -5000, w: 12000, h: 12000 };
    el(
      "rect",
      { x: grid.x, y: grid.y, width: grid.w, height: grid.h, fill: "url(#gridP)", "pointer-events": "none" },
      world,
    );

    // layer order is the visual contract: whatever comes later covers
    const gTables = el("g", {}, world);
    const gProtection = el("g", {}, world);
    const gEndProtection = el("g", {}, world);
    const gSegOuter = el("g", {}, world);
    const gSegInner = el("g", {}, world);
    const gBoot = el("g", {}, world);
    const gJunctions = el("g", {}, world);
    // Strands run over the bundle and over the junction boots, so a wire is
    // followed from end to end without disappearing under every fitting on the
    // way. They stay under the dimensions and the inline labels, which is why
    // the branch labels have a layer of their own up here rather than sitting
    // with the branch that owns them.
    const gStrands = el("g", { "pointer-events": "none" }, world);
    this.wirePreview = null;
    this.previewKey = null;
    this.wirePreviewLayer = gStrands;
    const gSegLabels = el("g", {}, world);
    const gInlines = el("g", {}, world);
    const gJoints = el("g", {}, world);
    const gConnectors = el("g", {}, world);
    const gSelection = exporting ? null : el("g", { "pointer-events": "none" }, world);
    this.selectionLayer = gSelection;
    const gOverlay = el("g", { "pointer-events": "none" }, world);
    this.overlay = exporting ? null : gOverlay;
    this.connectorLabels.clear();

    // Share the optional rule's highlights across all tables for this draw.
    const wireWarnings = doc.wireEndsWarning === true ? checkWireEnds(doc).rowsByTable : undefined;
    const conflictingTableIds = new Set(connectorTypeConflicts(doc).map(({ tableId }) => tableId));
    for (const table of doc.tables) {
      if (isEquipmentBodyTable(doc, table.id)) continue;
      const group = el("g", { "data-table-id": table.id }, gTables);
      this.tableGroups.set(table.id, group);
      this.drawTableEntity(doc, table, group, exporting, wireWarnings, conflictingTableIds);
    }
    const protectionLabels = this.drawProtection(doc, gProtection);
    for (const seg of doc.segments) {
      const outer = el("g", { "data-seg-id": seg.id }, gSegOuter);
      const inner = el("g", { "data-seg-id": seg.id }, gSegInner);
      const labels = el("g", { "data-seg-id": seg.id }, gSegLabels);
      this.segmentGroups.set(seg.id, { outer, inner, labels });
      this.drawSegment(doc, seg, outer, inner, labels);
    }
    this.drawBends(doc, gSegOuter, gSegInner);
    this.drawEndProtectionAndBoots(doc, protectionLabels, gEndProtection, gBoot);
    for (const node of doc.nodes) {
      if (node.kind !== "connector") {
        const group = el("g", { "data-node-id": node.id }, gJunctions);
        this.junctionGroups.set(node.id, group);
        this.drawJunction(doc, node, group);
      }
    }
    for (const inline of doc.inlines) {
      const group = el("g", { "data-inline-id": inline.id }, gInlines);
      this.inlineGroups.set(inline.id, group);
      this.drawInline(doc, inline, group);
    }
    this.drawJoints(doc, gJoints);
    for (const node of doc.nodes) {
      if (node.kind === "connector") {
        const group = el("g", { "data-node-id": node.id }, gConnectors);
        this.nodeGroups.set(node.id, group);
        this.drawConnector(doc, node, group);
      }
    }

    // the selection controls and the wire preview are controls, not part of
    // the drawing: they live in layers of their own and never reach an export
    if (!exporting) {
      if (gSelection) this.drawSelectionControls(doc, gSelection);
      this.rebuildWirePreview(doc);
      this.drawOverlays(doc, gOverlay);
    }
    this.layers = {
      tables: gTables,
      protection: gProtection,
      endProtection: gEndProtection,
      segOuter: gSegOuter,
      segInner: gSegInner,
      boot: gBoot,
      junctions: gJunctions,
      strands: gStrands,
      segLabels: gSegLabels,
      inlines: gInlines,
      joints: gJoints,
      connectors: gConnectors,
    };
  }

  /** Draws one table in its stable group using the same full-draw rules. */
  private drawTableEntity(
    doc: HarnessDoc,
    table: Table,
    parent: SVGGElement,
    exporting: boolean,
    wireWarnings: ReadonlyMap<string, ReadonlySet<number>> | undefined,
    conflictingTableIds: ReadonlySet<string>,
  ): void {
    const current = this.found?.current;
    drawTable(
      table,
      doc.meta,
      this.t,
      parent,
      wireWarnings?.get(table.id),
      exporting ? undefined : this.found?.tables.get(table.id),
      current?.startsWith(table.id + "|") ? current.slice(table.id.length + 1) : undefined,
      !exporting && isOrphanTable(doc, table),
      connectorTypeForTable(doc, table, conflictingTableIds),
      layoutTableEndProtection(doc, table, this.t),
      doc.components,
      doc.componentAssignments,
      !exporting && this.reportRows?.tableId === table.id ? this.reportRows.rows : undefined,
    );
  }

  /** Draws the route protection labels and returns them for dependent layers. */
  private drawProtection(doc: HarnessDoc, parent: SVGGElement) {
    const labels = routeProtectionLabels(doc, this.t);
    drawRouteProtectionLabels(labels, parent);
    return labels;
  }

  /** Draws the connector end boots and the junction fittings/boots. */
  private drawEndProtectionAndBoots(
    doc: HarnessDoc,
    labels: ReturnType<typeof routeProtectionLabels>,
    endProtection: SVGGElement,
    boot: SVGGElement,
  ): void {
    const fittings = layoutJunctionFittings(
      doc,
      labels.map(({ bounds }) => bounds),
    );
    for (const item of this.connectorEndBoots(doc)) drawConnectorEndBoot(item, endProtection);
    for (const node of doc.nodes) {
      const fitting = fittings.get(node.id);
      if (fitting) drawJunctionFitting(fitting, boot);
      else if (!equipmentAtConnector(doc, node.id).length) drawJunctionBoot(doc, node, boot);
    }
  }

  /* ---------------- incremental live geometry ---------------- */

  /**
   * Refreshes only what the active gesture moved. Returns false when the state
   * cannot be updated safely, so the caller falls back to the full reference draw.
   */
  private updateLiveGeometry(): boolean {
    const drag = this.liveDrag;
    if (!drag || !this.layers || this.exportRect !== null) return false;
    const doc = this.store.doc;
    switch (drag.kind) {
      case "table":
        return this.updateLiveTable(doc, drag.id);
      case "inline":
        return this.updateLiveInline(doc, drag.id);
      case "bend":
        return this.updateLiveBend(doc, drag.id);
      case "node":
        return this.updateLiveNode(doc, drag.id);
    }
  }

  private updateLiveTable(doc: HarnessDoc, id: string): boolean {
    const table = findTable(doc, id);
    const group = this.tableGroups.get(id);
    if (!table || !group || isEquipmentBodyTable(doc, table.id)) return false;
    group.replaceChildren();
    const wireWarnings = doc.wireEndsWarning === true ? checkWireEnds(doc).rowsByTable : undefined;
    const conflictingTableIds = new Set(connectorTypeConflicts(doc).map(({ tableId }) => tableId));
    this.drawTableEntity(doc, table, group, false, wireWarnings, conflictingTableIds);
    this.refreshGeometryControls(doc, false);
    return true;
  }

  private updateLiveInline(doc: HarnessDoc, id: string): boolean {
    const inline = findInline(doc, id);
    if (!inline || !this.redrawInlineGroup(doc, inline)) return false;
    this.refreshGeometryControls(doc, false);
    return true;
  }

  private updateLiveBend(doc: HarnessDoc, id: string): boolean {
    const seg = findSegment(doc, id);
    if (!seg || !this.redrawSegment(doc, seg)) return false;
    for (const nodeId of new Set([seg.a, seg.b])) {
      if (!this.redrawBendNode(doc, nodeId)) return false;
      const node = findNode(doc, nodeId);
      if (!node) return false;
      if (node.kind === "connector" && !this.redrawNodeGroup(doc, node)) return false;
    }
    for (const inline of doc.inlines) {
      if (inline.seg === seg.id && !this.redrawInlineGroup(doc, inline)) return false;
    }
    if (!this.redrawProtectionAndBoots(doc)) return false;
    if (!this.redrawJoints(doc)) return false;
    this.refreshGeometryControls(doc, this.selectionShowsWires());
    return true;
  }

  private updateLiveNode(doc: HarnessDoc, id: string): boolean {
    const node = findNode(doc, id);
    if (!node) return false;
    const incident = segmentsOf(doc, node.id);
    const incidentIds = new Set(incident.map((seg) => seg.id));
    const neighborIds = new Set<string>();
    for (const seg of incident) neighborIds.add(seg.a === node.id ? seg.b : seg.a);

    // A moved node changes its own segments and the fillet trimming of the
    // siblings at their far ends, whose bend inset reads every attached length.
    const affectedSegments = new Set(incidentIds);
    for (const neighborId of neighborIds) {
      for (const seg of segmentsOf(doc, neighborId)) affectedSegments.add(seg.id);
    }
    const affectedNodes = new Set<string>([node.id, ...neighborIds]);
    for (const nodeId of affectedNodes) {
      const current = findNode(doc, nodeId);
      if (!current) return false;
      if (current.kind === "connector" || nodeId === node.id) {
        if (!this.redrawNodeGroup(doc, current)) return false;
      }
    }
    for (const segId of affectedSegments) {
      const seg = findSegment(doc, segId);
      if (!seg || !this.redrawSegment(doc, seg)) return false;
    }
    for (const inline of doc.inlines) {
      if (incidentIds.has(inline.seg) && !this.redrawInlineGroup(doc, inline)) return false;
    }
    for (const nodeId of affectedNodes) {
      if (!this.redrawBendNode(doc, nodeId)) return false;
    }
    if (!this.redrawProtectionAndBoots(doc)) return false;
    if (!this.redrawJoints(doc)) return false;
    this.refreshGeometryControls(doc, this.selectionShowsWires());
    return true;
  }

  private redrawSegment(doc: HarnessDoc, seg: Segment): boolean {
    const groups = this.segmentGroups.get(seg.id);
    if (!groups) return false;
    groups.outer.replaceChildren();
    groups.inner.replaceChildren();
    groups.labels.replaceChildren();
    this.drawSegment(doc, seg, groups.outer, groups.inner, groups.labels);
    return true;
  }

  private redrawBendNode(doc: HarnessDoc, nodeId: string): boolean {
    const node = findNode(doc, nodeId);
    if (!node) return false;
    const eligible = !equipmentAtConnector(doc, nodeId).length && segmentsOf(doc, nodeId).length === 2;
    const groups = this.bendGroups.get(nodeId);
    if (!eligible) return groups === undefined;
    if (!groups) return false;
    groups.outer.replaceChildren();
    groups.inner.replaceChildren();
    this.drawBend(doc, node, groups.outer, groups.inner);
    return true;
  }

  private redrawNodeGroup(doc: HarnessDoc, node: HNode): boolean {
    if (node.kind === "connector") {
      const group = this.nodeGroups.get(node.id);
      if (!group) return false;
      // The label element is about to be replaced; keep the map in step.
      this.connectorLabels.delete(node.id);
      group.replaceChildren();
      this.drawConnector(doc, node, group);
      return true;
    }
    const group = this.junctionGroups.get(node.id);
    if (!group) return false;
    group.replaceChildren();
    this.drawJunction(doc, node, group);
    return true;
  }

  private redrawInlineGroup(doc: HarnessDoc, inline: Inline): boolean {
    const group = this.inlineGroups.get(inline.id);
    if (!group) return false;
    group.replaceChildren();
    this.drawInline(doc, inline, group);
    return true;
  }

  private redrawProtectionAndBoots(doc: HarnessDoc): boolean {
    const layers = this.layers;
    if (!layers) return false;
    const labels = routeProtectionLabels(doc, this.t);
    layers.protection.replaceChildren();
    drawRouteProtectionLabels(labels, layers.protection);
    layers.endProtection.replaceChildren();
    layers.boot.replaceChildren();
    this.drawEndProtectionAndBoots(doc, labels, layers.endProtection, layers.boot);
    return true;
  }

  private redrawJoints(doc: HarnessDoc): boolean {
    const layers = this.layers;
    if (!layers) return false;
    layers.joints.replaceChildren();
    this.drawJoints(doc, layers.joints);
    return true;
  }

  private selectionShowsWires(): boolean {
    const selection = this.store.selection;
    return selection?.type === "node" || selection?.type === "segment" || selection?.type === "table";
  }

  private refreshGeometryControls(doc: HarnessDoc, rebuildPreview: boolean): void {
    if (rebuildPreview && this.wirePreviewLayer) this.rebuildWirePreview(doc);
    if (this.selectionLayer) {
      this.selectionLayer.replaceChildren();
      this.drawSelectionControls(doc, this.selectionLayer);
    }
    if (this.overlay) {
      this.overlay.replaceChildren();
      this.drawOverlays(doc, this.overlay);
    }
  }

  /** Identifies everything the wire preview and selection controls are drawn for. */
  private selectionKey(): string {
    const selected = this.store.selected();
    return `${selected.map((s) => `${s.type}:${s.id}`).join("|")}${this.store.readOnly ? "!" : ""}`;
  }

  private rebuildWirePreview(doc: HarnessDoc): void {
    const layer = this.wirePreviewLayer;
    if (!layer) return;
    layer.replaceChildren();
    const selection = this.store.selection;
    this.wirePreview = selection ? new WirePreview(doc, selection, layer) : null;
    this.wirePreview?.update(this.sight());
    this.previewKey = this.selectionKey();
  }

  private drawSelectionControls(doc: HarnessDoc, parent: SVGGElement): void {
    this.syncConnectorLabels(doc);
    if (!this.store.readOnly) {
      for (const sel of this.store.selected()) {
        if (sel.type !== "segment") continue;
        const seg = findSegment(doc, sel.id);
        (seg?.points ?? []).forEach((p, i) => {
          el(
            "circle",
            {
              cx: p.x,
              cy: p.y,
              r: BEND_HANDLE_R,
              fill: palette().bundleInner,
              stroke: palette().selection,
              "stroke-width": 2,
              "data-ent": "bend",
              "data-id": sel.id,
              "data-bend": i,
              style: "cursor:move",
              "pointer-events": "all",
            },
            parent,
          );
        });
      }
    }
    const picked = this.store.selection;
    if (this.store.readOnly || picked?.type !== "node") return;
    const node = findNode(doc, picked.id);
    if (node?.kind !== "connector") return;
    if (!mateOf(doc, node.id) && this.connectorLabels.has(node.id))
      this.drawConnectorLabel(doc, node, parent, true);
    this.drawFacingPicker(node, parent);
  }

  private syncConnectorLabels(doc: HarnessDoc): void {
    const selected = new Set(
      this.store
        .selected()
        .filter((s) => s.type === "node")
        .map((s) => s.id),
    );
    for (const [id, label] of this.connectorLabels) {
      const hidden = selected.has(id) && !mateOf(doc, id);
      const display = hidden ? "none" : "inline";
      if (label.getAttribute("display") !== display) label.setAttribute("display", display);
    }
  }

  /**
   * The window on the drawing, in the drawing's own units.
   *
   * Only the strands use it, and only to leave out what cannot be seen: they
   * are the one thing on the sheet whose cost is set by the length of what is
   * drawn rather than by how many things there are, so they are the one thing
   * worth measuring the window for.
   */
  private sight(): Sight {
    const box = this.svg.getBoundingClientRect();
    const view = this.store.view;
    const k = view.k || 1;
    return {
      scale: k,
      visible: { x: -view.x / k, y: -view.y / k, w: box.width / k, h: box.height / k },
    };
  }

  /* ---------------- branches ---------------- */

  /**
   * How far back a branch stops short of a node so a fillet can take the turn.
   * Zero unless exactly two branches meet there, and never more than half the
   * branch, so a short stretch between two bends cannot be eaten from both ends.
   */
  private bendInset(doc: HarnessDoc, nodeId: string, ownLength: number): number {
    if (equipmentAtConnector(doc, nodeId).length) return 0;
    const attached = segmentsOf(doc, nodeId);
    if (attached.length !== 2) return 0;
    const halves = attached.map((s) => {
      const e = segmentEnds(doc, s);
      return e ? Math.hypot(e[1].x - e[0].x, e[1].y - e[0].y) / 2 : 0;
    });
    return Math.min(BEND_R, ownLength / 2, ...halves);
  }

  /**
   * Fillets at the nodes where one run simply changes direction.
   *
   * Only where exactly two branches meet. Where three or more do, the boot is
   * the fitting and a fillet under it would be invisible anyway.
   *
   * The cut is `BEND_R` from `wires.ts` and the arc follows from it, which is
   * the same thing the strands inside the bundle are drawn on: a cable that
   * bends on one radius with its own wires on another reads as a mistake before
   * you can say why.
   */
  private drawBends(doc: HarnessDoc, outer: SVGGElement, inner: SVGGElement): void {
    for (const node of doc.nodes) {
      if (equipmentAtConnector(doc, node.id).length) continue;
      const attached = segmentsOf(doc, node.id);
      if (attached.length !== 2) continue;
      const outerGroup = el("g", { "data-bend-node": node.id }, outer);
      const innerGroup = el("g", { "data-bend-node": node.id }, inner);
      this.bendGroups.set(node.id, { outer: outerGroup, inner: innerGroup });
      this.drawBend(doc, node, outerGroup, innerGroup);
    }
  }

  private drawBend(doc: HarnessDoc, node: HNode, outer: SVGGElement, inner: SVGGElement): void {
    if (equipmentAtConnector(doc, node.id).length) return;
    const attached = segmentsOf(doc, node.id);
    if (attached.length !== 2) return;

    const arms: Point[] = [];
    for (const seg of attached) {
      // the way the cable leaves, which on a branch that bends is not the way
      // its far end lies
      const dir = branchDirection(doc, seg, node.id);
      const path = segmentPath(doc, seg);
      if (!dir || !path) continue;
      if (seg.b === node.id) path.reverse();
      const r = this.bendInset(doc, node.id, dist(path[0]!, path[1] ?? path[0]!));
      arms.push({ x: node.x + dir.x * r, y: node.y + dir.y * r });
    }
    if (arms.length !== 2) return;

    const d = `M${arms[0]!.x},${arms[0]!.y} ${fillet(arms[0]!, node, arms[1]!)}`;
    const shape = { d, fill: "none", "stroke-linecap": "round", "pointer-events": "none" };
    el("path", { ...shape, stroke: palette().bundleOuter, "stroke-width": W_OUTER }, outer);
    el("path", { ...shape, stroke: palette().bundleInner, "stroke-width": W_INNER }, inner);
  }

  private drawSegment(
    doc: HarnessDoc,
    seg: Segment,
    outer: SVGGElement,
    inner: SVGGElement,
    labels: SVGGElement,
  ): void {
    const path = segmentPath(doc, seg);
    const ends = segmentEnds(doc, seg);
    if (!path || !ends) return;
    const [a, b] = ends;

    // The drawn run stops short of the node so a fillet can take the turn there;
    // the hit run does not, so the branch stays grabbable right up to it. Bends
    // along the way are turned on the same fillet, so a branch that changes
    // direction looks the same whether it does it at a node or on its own.
    const trimmed = [...path];
    const first = trimmed[0]!;
    const second = trimmed[1]!;
    const beforeLast = trimmed[trimmed.length - 2]!;
    const last = trimmed[trimmed.length - 1]!;
    trimmed[0] = stepFrom(first, second, this.bendInset(doc, a.id, dist(first, second)));
    trimmed[trimmed.length - 1] = stepFrom(
      last,
      beforeLast,
      this.bendInset(doc, b.id, dist(beforeLast, last)),
    );

    const d = filletedPath(trimmed, BEND_R);
    const shape = { d, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };

    el(
      "path",
      { ...shape, stroke: palette().bundleOuter, "stroke-width": W_OUTER, "pointer-events": "none" },
      outer,
    );
    el(
      "path",
      { ...shape, stroke: palette().bundleInner, "stroke-width": W_INNER, "pointer-events": "none" },
      inner,
    );
    // invisible thick run: the branch stays grabbable with a fingertip too
    el(
      "path",
      {
        d: filletedPath(path, BEND_R),
        fill: "none",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        stroke: "transparent",
        "stroke-width": W_HIT,
        "data-ent": "segment",
        "data-id": seg.id,
        style: "cursor:pointer",
      },
      inner,
    );

    const label = [seg.len, seg.refs].filter(Boolean).join(" ");
    if (!label) return;

    // halfway along the run it actually takes, not halfway between its ends
    const middle = alongPolyline(path, 0.5);
    const angle = middle.angle;
    let nx = -Math.sin(angle);
    let ny = Math.cos(angle);
    // the label always sits above the branch, whichever way it was drawn
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const lx = middle.point.x + nx * 14;
    const ly = middle.point.y + ny * 14;
    const deg = readableAngle(angle);
    const rotate = `rotate(${deg} ${lx} ${ly})`;

    text(
      lx,
      ly,
      label,
      {
        "font-size": 12,
        fill: palette().text,
        "text-anchor": "middle",
        transform: rotate,
        "data-ent": "segment",
        "data-id": seg.id,
        style: "cursor:pointer",
      },
      labels,
    );

    // only the length is underlined, which sets it apart from note references
    if (seg.len) {
      const start = lx - textWidth(label, 12) / 2;
      el(
        "line",
        {
          x1: start,
          y1: ly + 2.5,
          x2: start + textWidth(seg.len, 12),
          y2: ly + 2.5,
          stroke: palette().text,
          "stroke-width": 1,
          transform: rotate,
          "pointer-events": "none",
        },
        labels,
      );
    }
  }

  /* ---------------- nodes ---------------- */

  private drawJunction(doc: HarnessDoc, node: HNode, parent: SVGGElement): void {
    // the small square is only for a lone node; otherwise the boot is enough
    if (nodeDegree(doc, node.id) === 0) {
      el(
        "rect",
        {
          x: node.x - 4.5,
          y: node.y - 4.5,
          width: 9,
          height: 9,
          fill: palette().bundleInner,
          stroke: palette().bundleOuter,
          "stroke-width": 1.4,
          "data-ent": "node",
          "data-id": node.id,
          style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
        },
        parent,
      );
    }
    el(
      "circle",
      {
        cx: node.x,
        cy: node.y,
        r: NODE_HIT_R,
        fill: "transparent",
        "data-ent": "node",
        "data-id": node.id,
        style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
      },
      parent,
    );
  }

  /**
   * Angle of the attached branch, from the node towards the bundle.
   *
   * A connector told where to point uses that instead: it faces the way it was
   * told, and the cable is behind it. Otherwise it faces along whatever branch
   * it has, which is right almost always and is what a drawing that has never
   * been asked the question gets.
   */
  private attachAngle(doc: HarnessDoc, node: HNode): number {
    if (node.facing) {
      const away = facingVector(node.facing);
      return Math.atan2(-away.y, -away.x);
    }
    const seg = segmentsOf(doc, node.id)[0];
    const dir = seg ? branchDirection(doc, seg, node.id) : null;
    return dir ? Math.atan2(dir.y, dir.x) : 0;
  }

  /**
   * The four ways a selected connector can be pointed, offered on the sheet.
   *
   * On the sheet and not in a menu, because it is a thing you look at while you
   * decide: the answer is which way the drawing reads better, and that is only
   * visible with the drawing in front of you. Only on a connector, and only
   * while it is the one selected, so nothing is added to what is on show the
   * rest of the time.
   */
  private drawFacingPicker(node: HNode, parent: SVGGElement): void {
    const equipment = equipmentForNode(this.store.doc, node.id);
    const component =
      equipment?.equipmentNodeId === node.id ? equipmentComponent(this.store.doc, equipment) : undefined;
    const reach =
      (component ? equipmentBodySize(component).w : (connectorSymbol(node.style)?.tip ?? 40)) + FACE_PICK_OUT;
    for (const facing of FACINGS) {
      const away = facingVector(facing);
      const cx = node.x + away.x * reach;
      const cy = node.y + away.y * reach;
      const on = node.facing === facing;
      const g = el(
        "g",
        {
          "data-ent": "facing",
          "data-id": node.id,
          "data-facing": facing,
          style: "cursor:pointer",
          "pointer-events": "all",
        },
        parent,
      );
      el(
        "circle",
        {
          cx,
          cy,
          r: FACE_PICK_R,
          fill: on ? palette().selection : palette().bundleInner,
          stroke: palette().selection,
          "stroke-width": 1.6,
          opacity: on ? 1 : 0.9,
        },
        g,
      );
      // an arrow pointing the way this choice would turn the connector
      const tip = { x: cx + away.x * FACE_PICK_R * 0.55, y: cy + away.y * FACE_PICK_R * 0.55 };
      const back = { x: cx - away.x * FACE_PICK_R * 0.3, y: cy - away.y * FACE_PICK_R * 0.3 };
      const wing = FACE_PICK_R * 0.42;
      el(
        "path",
        {
          d:
            `M${back.x - away.y * wing},${back.y + away.x * wing} L${tip.x},${tip.y} ` +
            `L${back.x + away.y * wing},${back.y - away.x * wing}`,
          fill: "none",
          stroke: on ? palette().bundleInner : palette().selection,
          "stroke-width": 2,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "pointer-events": "none",
        },
        g,
      );
    }
  }

  /**
   * The joints, drawn once each as an arrow with a head at both ends.
   *
   * A mated pair is not a wire and must not be drawn as one: nothing is cut to
   * this length and no colour runs along it. An arrow says the two connectors
   * plug into each other and says it in both directions, which is right:
   * neither of them is the source.
   *
   * It is drawn from nose to nose rather than centre to centre, so the arrow
   * occupies the gap the two connectors leave between them and does not run
   * back through the bodies.
   */
  private drawJoints(doc: HarnessDoc, parent: SVGGElement): void {
    for (const node of doc.nodes) {
      const other = mateOf(doc, node.id);
      // once per pair, from whichever end the document lists first
      if (!other || doc.nodes.indexOf(other) < doc.nodes.indexOf(node)) continue;

      // Each end starts at the nose of its connector and leaves along the axis
      // that connector faces, because that is the direction it plugs in: an
      // arrow cutting diagonally across from one body to the other says the two
      // are near each other, which is not what a joint is. Where the two axes
      // do not line up the curve takes up the difference.
      const mouth = (n: HNode): { at: Point; away: Point } => {
        const angle = this.attachAngle(doc, n) + Math.PI; // away from the bundle
        const away = { x: Math.cos(angle), y: Math.sin(angle) };
        const nose = (connectorSymbol(n.style)?.tip ?? 40) + JOINT_GAP;
        return { at: { x: n.x + away.x * nose, y: n.y + away.y * nose }, away };
      };

      const a = mouth(node);
      const b = mouth(other);
      const span = dist(a.at, b.at);
      if (span <= JOINT_ARROW * 2.5) continue; // nose to nose: the pairing is plain to see

      const reach = clamp(span * 0.45, JOINT_ARROW * 2, 90);
      const line = {
        stroke: palette().textDim,
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "pointer-events": "none",
        fill: "none",
      };
      el(
        "path",
        {
          ...line,
          d:
            `M${a.at.x.toFixed(1)},${a.at.y.toFixed(1)} ` +
            `C${(a.at.x + a.away.x * reach).toFixed(1)},${(a.at.y + a.away.y * reach).toFixed(1)} ` +
            `${(b.at.x + b.away.x * reach).toFixed(1)},${(b.at.y + b.away.y * reach).toFixed(1)} ` +
            `${b.at.x.toFixed(1)},${b.at.y.toFixed(1)}`,
        },
        parent,
      );

      // a head at each nose, pointing into its own connector: neither end of a
      // joint is the source, and the arrow lies along the axis it arrives on
      for (const end of [a, b]) {
        const back = { x: end.away.x * JOINT_ARROW, y: end.away.y * JOINT_ARROW };
        const wing = JOINT_ARROW * 0.5;
        el(
          "path",
          {
            ...line,
            d:
              `M${(end.at.x + back.x - end.away.y * wing).toFixed(1)},${(end.at.y + back.y + end.away.x * wing).toFixed(1)} ` +
              `L${end.at.x.toFixed(1)},${end.at.y.toFixed(1)} ` +
              `L${(end.at.x + back.x + end.away.y * wing).toFixed(1)},${(end.at.y + back.y - end.away.x * wing).toFixed(1)}`,
          },
          parent,
        );
      }
    }
  }

  private drawConnector(doc: HarnessDoc, node: HNode, parent: SVGGElement): void {
    const equipment = equipmentForNode(doc, node.id);
    if (equipment?.equipmentNodeId === node.id) {
      const component = equipmentComponent(doc, equipment);
      if (component) {
        const direct = isDirectEquipmentComponent(component);
        const layout = this.equipmentBodyLayout(doc, node, component, equipment.displayName);
        const g = el(
          "g",
          {
            "data-ent": "node",
            "data-id": node.id,
            style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
            "data-tip":
              documentComponentLabel([component], component.id, "equipment", "name") ?? component.partNumber,
          },
          parent,
        );
        const shape = el(
          "g",
          {
            transform: `translate(${node.x},${node.y}) rotate(${(layout.angle * 180) / Math.PI})`,
          },
          g,
        );
        const size = equipmentBodySize(component);
        const rect = {
          x: -size.w,
          y: -size.h / 2,
          w: size.w,
          h: size.h,
        };
        const drawn =
          (direct && drawEquipmentArtwork(shape, component, rect, "xMaxYMid", undefined, "front")) ||
          drawEquipmentArtwork(shape, component, rect, "xMaxYMid");
        if (!drawn) {
          el(
            "rect",
            {
              x: rect.x,
              y: rect.y,
              width: rect.w,
              height: rect.h,
              rx: 4,
              fill: palette().tableBg,
              stroke: palette().text,
              "stroke-width": 1.5,
            },
            shape,
          );
        }
        if (direct && isDirectEquipmentInstance(equipment)) {
          this.drawDirectFuses(doc, equipment, node, shape, rect);
        }
        text(
          layout.labelX,
          layout.labelY,
          layout.label,
          {
            "font-size": CONNECTOR_LABEL_FONT,
            "font-weight": 600,
            fill: palette().text,
            "text-anchor": "middle",
          },
          g,
        );
        return;
      }
    }
    const angle = this.attachAngle(doc, node);
    const symbol = connectorSymbol(node.style) ?? connectorSymbol("plug");

    const g = el(
      "g",
      {
        transform: `translate(${node.x},${node.y})`,
        "data-ent": "node",
        "data-id": node.id,
        style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
      },
      parent,
    );
    // the symbol is drawn with the wire entering from the right, so rotating the group is enough
    const rotated = el("g", { transform: `rotate(${(angle * 180) / Math.PI})` }, g);
    symbol?.draw(rotated);

    const label = [node.name, node.refs].filter(Boolean).join(" ");
    if (!label) return;

    // The label follows the connector axis past the nose, where it overlaps no
    // corner, except when something else needs that axis: the arrow of a joint
    // leaves along it, and so do the four buttons that point a connector. Then
    // it goes over the body instead, and always upwards whichever way the
    // connector faces, so a pair reads as a pair rather than as two names with
    // a line drawn through them.
    const tip = symbol?.tip ?? 40;
    const busy = !!mateOf(doc, node.id);
    const at = connectorNameAt(node, angle, tip, textWidth(label, CONNECTOR_LABEL_FONT, true), !!busy);

    const labelEl = text(
      at.x,
      at.y + 4,
      label,
      {
        "font-size": CONNECTOR_LABEL_FONT,
        "font-weight": 600,
        fill: palette().text,
        "text-anchor": "middle",
        "data-ent": "node",
        "data-id": node.id,
        style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
      },
      parent,
    );
    this.connectorLabels.set(node.id, labelEl);
  }

  /** Name of a selected connector that has no joint arrow to make room for. */
  private drawConnectorLabel(doc: HarnessDoc, node: HNode, parent: SVGGElement, interactive = false): void {
    const label = [node.name, node.refs].filter(Boolean).join(" ");
    if (!label) return;
    const angle = this.attachAngle(doc, node);
    const symbol = connectorSymbol(node.style) ?? connectorSymbol("plug");
    const tip = symbol?.tip ?? 40;
    const at = connectorNameAt(node, angle, tip, textWidth(label, CONNECTOR_LABEL_FONT, true), true);
    text(
      at.x,
      at.y + 4,
      label,
      {
        "font-size": CONNECTOR_LABEL_FONT,
        "font-weight": 600,
        fill: palette().text,
        "text-anchor": "middle",
        "data-ent": "node",
        "data-id": node.id,
        style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
        ...(interactive ? { "pointer-events": "all" } : {}),
      },
      parent,
    );
  }

  private drawDirectFuses(
    doc: HarnessDoc,
    instance: DirectEquipmentInstance,
    node: HNode,
    parent: SVGElement,
    rect: Rect,
  ): void {
    const scaleX = rect.w / EQUIPMENT_DIRECT_VIEW_W;
    const scaleY = rect.h / EQUIPMENT_DIRECT_VIEW_H;
    for (const slot of equipmentSlots(doc, instance)) {
      const x = rect.x + slot.x * scaleX;
      const y = rect.y + slot.y * scaleY;
      const w = FUSE_ART_W * scaleX;
      const h = FUSE_ART_H * scaleY;
      const fuse = slot.fuse;
      const rating = fuseRating(fuse);
      if (fuse) {
        const source =
          componentArtwork(fuse.id, "top", fuse, true) ??
          (sourceComponentId(fuse) !== fuse.id
            ? componentArtwork(sourceComponentId(fuse), "top", undefined, true)
            : undefined);
        const artwork = source && inlineComponentArtwork(source);
        if (artwork) {
          artwork.setAttribute("x", String(x));
          artwork.setAttribute("y", String(y));
          artwork.setAttribute("width", String(w));
          artwork.setAttribute("height", String(h));
          artwork.setAttribute("preserveAspectRatio", "xMidYMid meet");
          artwork.setAttribute(
            "style",
            `${artwork.getAttribute("style") ?? ""}; width: ${w}px; height: ${h}px`,
          );
          artwork.setAttribute("pointer-events", "none");
          artwork.setAttribute("data-ent", "equipment-fuse");
          artwork.setAttribute("data-id", node.id);
          artwork.setAttribute("data-slot", slot.id);
          if (rating !== undefined) artwork.setAttribute("data-rating", String(rating));
          parent.appendChild(artwork);
        }
      }
      const state = fuse
        ? (documentComponentLabel([fuse], fuse.id, "fuse", "name") ?? fuse.partNumber ?? fuse.id)
        : this.t("equipment.fuse.empty");
      el(
        "rect",
        {
          x,
          y,
          width: w,
          height: h,
          fill: "transparent",
          "data-ent": "equipment-slot",
          "data-id": node.id,
          "data-slot": slot.id,
          "data-tip": this.t("equipment.fuse.slotTip", { slot: slot.id, state }),
          style: "cursor:pointer",
        },
        parent,
      );
    }
  }

  /** Bounds include the rotated equipment body and its upright label. */
  private equipmentBodyLayout(
    doc: HarnessDoc,
    node: HNode,
    component: DocumentComponent,
    displayName?: string,
  ) {
    const angle = this.attachAngle(doc, node);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const size = equipmentBodySize(component);
    const cx = node.x - (size.w / 2) * cos;
    const cy = node.y - (size.w / 2) * sin;
    const bodyW = Math.abs(cos) * size.w + Math.abs(sin) * size.h;
    const bodyH = Math.abs(sin) * size.w + Math.abs(cos) * size.h;
    const label = [node.name, displayName, component.partNumber, node.refs].filter(Boolean).join(" · ");
    const labelY = cy - bodyH / 2 - 7;
    const width = Math.max(bodyW, textWidth(label, CONNECTOR_LABEL_FONT, true)) + 8;
    return {
      angle,
      label,
      labelX: cx,
      labelY,
      box: {
        x: cx - width / 2,
        y: labelY - CONNECTOR_LABEL_FONT - 4,
        w: width,
        h: cy + bodyH / 2 - labelY + CONNECTOR_LABEL_FONT + 8,
      },
    };
  }

  private nodeBounds(doc: HarnessDoc, node: HNode): Rect {
    const equipment = equipmentForNode(doc, node.id);
    const component = equipment?.equipmentNodeId === node.id && equipmentComponent(doc, equipment);
    return component
      ? this.equipmentBodyLayout(doc, node, component, equipment.displayName).box
      : nodeBox(node);
  }

  private connectorEndBoots(doc: HarnessDoc) {
    const boots = [];
    for (const node of doc.nodes) {
      if (node.kind !== "connector" || !node.endProtection?.bootId) continue;
      const boot = layoutConnectorEndBoot(doc, {
        node,
        angle: this.attachAngle(doc, node),
        tip: connectorSymbol(node.style)?.tip ?? 40,
      });
      if (boot) boots.push(boot);
    }
    return boots;
  }

  /* ---------------- labels on the branch ---------------- */

  private drawInline(doc: HarnessDoc, inline: Inline, parent: SVGGElement): void {
    const seg = findSegment(doc, inline.seg);
    const path = seg ? segmentPath(doc, seg) : null;
    if (!path) return;

    // a fraction of the way along the run, so a label keeps its place on a
    // branch that bends and lies along the leg it has landed on
    const at = alongPolyline(path, inline.t);
    const x = at.point.x;
    const y = at.point.y;
    const deg = readableAngle(at.angle);
    const label = inline.text;
    const w = Math.max(26, textWidth(label, 11, true) + 12);
    const h = 15;
    const fill = colorOf(inline.color) ?? (inline.color || "#e8942a");

    const g = el(
      "g",
      {
        transform: `translate(${x},${y}) rotate(${deg})`,
        "data-ent": "inline",
        "data-id": inline.id,
        style: this.store.readOnly ? "cursor:pointer" : "cursor:move",
      },
      parent,
    );
    el(
      "rect",
      { x: -w / 2, y: -h / 2, width: w, height: h, rx: 3, fill, stroke: palette().text, "stroke-width": 1 },
      g,
    );
    text(
      0,
      3.8,
      label,
      {
        "font-size": 10.5,
        "font-weight": 600,
        "text-anchor": "middle",
        fill: isLightColor(fill) ? "#222" : palette().bundleInner,
      },
      g,
    );
  }

  /* ---------------- sovrapposizioni ---------------- */

  /**
   * The answer to a wire picked in the schematic: its road across the harness.
   *
   * Drawn like a selected branch and no louder, because it is the same kind of
   * statement (this is the thing you asked about), and a second, brighter way
   * of saying it would only compete with the selection itself.
   */
  private drawHighlight(doc: HarnessDoc, parent: SVGGElement): void {
    if (!this.highlight) return;
    for (const id of this.highlight.segments) this.drawSegmentSelection(doc, id, parent);
    for (const id of this.highlight.nodes) {
      const node = findNode(doc, id);
      if (!node) continue;
      el(
        "circle",
        {
          cx: node.x,
          cy: node.y,
          r: 15,
          fill: "none",
          stroke: palette().selection,
          "stroke-width": 2,
          "pointer-events": "none",
        },
        parent,
      );
    }
  }

  private drawOverlays(doc: HarnessDoc, parent: SVGGElement): void {
    this.drawHighlight(doc, parent);
    const hover = this.hoverNodeId ? findNode(doc, this.hoverNodeId) : undefined;
    if (hover) {
      el(
        "circle",
        {
          cx: hover.x,
          cy: hover.y,
          r: 15,
          fill: "rgba(61,139,253,.14)",
          stroke: palette().selection,
          "stroke-width": 1.8,
          "pointer-events": "none",
        },
        parent,
      );
    }

    // preview of the branch being drawn: it starts at the last point placed, which is also the selected one
    const sel = this.store.selection;
    if (this.store.tool === "branch" && this.branchPreviewTo && sel?.type === "node") {
      const from = findNode(doc, sel.id);
      const to = hover ?? this.branchPreviewTo;
      if (from) {
        el(
          "line",
          {
            x1: from.x,
            y1: from.y,
            x2: to.x,
            y2: to.y,
            stroke: palette().selection,
            "stroke-width": 2,
            "stroke-dasharray": "5 4",
            "pointer-events": "none",
          },
          parent,
        );
      }
    }

    this.drawSelection(doc, parent);
  }

  /**
   * A selected branch, lit along its own line and no wider than it needs to be.
   *
   * One stroke, tight to the cable. It used to carry a soft halo spreading well
   * past the bundle and a ring at each end, and between them they took up more
   * of the sheet than the branch does: on a drawing where branches run close
   * together the glow reached the neighbours and the rings sat on top of
   * whatever met at the junction. What has to be visible is which branch is
   * selected, and the branch itself is the thing that says it.
   *
   * Nothing is dashed, so nothing here can be read as a wire.
   */
  private drawSegmentSelection(doc: HarnessDoc, segId: string, parent: SVGGElement): void {
    const seg = findSegment(doc, segId);
    const path = seg ? segmentPath(doc, seg) : null;
    if (!path) return;
    el(
      "path",
      {
        d: filletedPath(path, BEND_R),
        fill: "none",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        stroke: palette().selection,
        "stroke-width": W_OUTER + 2,
        opacity: 0.55,
      },
      parent,
    );
  }

  /**
   * Everything selected, drawn the same way whether one element or several were
   * picked. Ctrl adds to the selection and the elements it adds are not lesser
   * ones, so they get the same outline rather than a fainter one.
   */
  private drawSelection(doc: HarnessDoc, parent: SVGGElement): void {
    for (const sel of this.store.selected()) this.drawOneSelection(doc, sel, parent);
  }

  private drawOneSelection(doc: HarnessDoc, sel: Selection, parent: SVGGElement): void {
    // A branch is a line, so it is lit along its length rather than boxed. A
    // rectangle round a diagonal branch encloses mostly empty sheet, and its
    // dashed edges run alongside the strands closely enough to be mistaken for
    // one of them, which defeats the preview it sits on top of.
    if (sel.type === "segment") {
      this.drawSegmentSelection(doc, sel.id, parent);
      return;
    }

    const box = this.entityBBox(sel);
    if (!box) return;
    el(
      "rect",
      {
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        fill: "none",
        stroke: palette().selection,
        "stroke-width": 1.6,
        "stroke-dasharray": "6 4",
        rx: 4,
      },
      parent,
    );

    // table to connector link: the twin element is highlighted as well
    const linked = this.linkedBBox(doc, sel);
    if (!linked) return;
    el(
      "rect",
      {
        x: linked.x,
        y: linked.y,
        width: linked.w,
        height: linked.h,
        fill: "none",
        stroke: palette().selection,
        "stroke-width": 1.4,
        "stroke-dasharray": "2 4",
        rx: 4,
        opacity: 0.55,
      },
      parent,
    );
  }

  private linkedBBox(doc: HarnessDoc, sel: Selection): Rect | null {
    if (sel.type === "node") {
      const table = tableForNode(doc, sel.id);
      return table ? this.tableBox(doc, table.id) : null;
    }
    if (sel.type === "table") {
      const table = findTable(doc, sel.id);
      const node = table ? nodeForTable(doc, table) : undefined;
      return node ? this.nodeBounds(doc, node) : null;
    }
    return null;
  }

  private tableBox(doc: HarnessDoc, id: string): Rect | null {
    if (isEquipmentBodyTable(doc, id)) return null;
    const table = findTable(doc, id);
    if (!table) return null;
    const { w, h } = tableSize(
      table,
      doc.meta,
      this.t,
      connectorTypeForTable(doc, table),
      layoutTableEndProtection(doc, table, this.t),
    );
    return { x: table.x - 4, y: table.y - 4, w: w + 8, h: h + 8 };
  }

  /* ---------------- riquadri ---------------- */

  entityBBox(selection: Selection): Rect | null {
    const doc = this.store.doc;
    if (selection.type === "node") {
      const node = findNode(doc, selection.id);
      return node ? this.nodeBounds(doc, node) : null;
    }
    if (selection.type === "segment") {
      const seg = findSegment(doc, selection.id);
      const path = seg ? segmentPath(doc, seg) : null;
      if (!path) return null;
      const xs = path.map((p) => p.x);
      const ys = path.map((p) => p.y);
      return {
        x: Math.min(...xs) - 10,
        y: Math.min(...ys) - 10,
        w: Math.max(...xs) - Math.min(...xs) + 20,
        h: Math.max(...ys) - Math.min(...ys) + 20,
      };
    }
    if (selection.type === "inline") {
      const inline = findInline(doc, selection.id);
      const seg = inline ? findSegment(doc, inline.seg) : undefined;
      const path = seg ? segmentPath(doc, seg) : null;
      if (!inline || !path) return null;
      const at = alongPolyline(path, inline.t).point;
      return { x: at.x - 30, y: at.y - 14, w: 60, h: 28 };
    }
    return this.tableBox(doc, selection.id);
  }

  tableRowsBBox(tableId: string, rows: readonly number[]): Rect | null {
    const doc = this.store.doc;
    if (isEquipmentBodyTable(doc, tableId)) return null;
    const table = doc.tables.find(({ id }) => id === tableId);
    if (!table) return null;
    return tableRowsBounds(
      table,
      rows,
      connectorTypeForTable(doc, table),
      layoutTableEndProtection(doc, table, this.t),
      this.t,
    );
  }

  selectionBBox(): Rect | null {
    const sel = this.store.selection;
    return sel ? this.entityBBox(sel) : null;
  }

  contentBBox(): Rect {
    const doc = this.store.doc;
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    const add = (x: number, y: number): void => {
      x1 = Math.min(x1, x);
      y1 = Math.min(y1, y);
      x2 = Math.max(x2, x);
      y2 = Math.max(y2, y);
    };

    for (const node of doc.nodes) {
      add(node.x, node.y);
      if (node.kind !== "connector") continue;
      if (equipmentForNode(doc, node.id)?.equipmentNodeId === node.id) {
        const box = this.nodeBounds(doc, node);
        add(box.x, box.y);
        add(box.x + box.w, box.y + box.h);
        continue;
      }
      const angle = this.attachAngle(doc, node);
      const tip = connectorSymbol(node.style)?.tip ?? 40;
      // Account for the rotated symbol, including the wire-side end of its body.
      if (node.style !== "none") {
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const cx = node.x - (cos * tip) / 2;
        const cy = node.y - (sin * tip) / 2;
        const w = Math.abs(cos) * (tip + 12) + Math.abs(sin) * 28;
        const h = Math.abs(sin) * (tip + 12) + Math.abs(cos) * 28;
        add(cx - w / 2, cy - h / 2);
        add(cx + w / 2, cy + h / 2);
      }
      const name = [node.name, node.refs].filter(Boolean).join(" ");
      if (!name) continue;
      const width = textWidth(name, CONNECTOR_LABEL_FONT, true);
      // Keep fit and export stable whether the name is beside or above the symbol.
      for (const busy of [false, true]) {
        const at = connectorNameAt(node, angle, tip, width, busy);
        add(at.x - width / 2, at.y - 8);
        add(at.x + width / 2, at.y + 8);
      }
    }
    // a branch can bend well outside the box its two ends make
    for (const seg of doc.segments) for (const p of seg.points ?? []) add(p.x, p.y);
    const protectionLabels = routeProtectionLabels(doc, this.t);
    for (const { bounds, leader } of protectionLabels) {
      add(bounds.x, bounds.y);
      add(bounds.x + bounds.w, bounds.y + bounds.h);
      if (leader) {
        add(leader.from.x, leader.from.y);
        add(leader.to.x, leader.to.y);
      }
    }
    const fittings = layoutJunctionFittings(
      doc,
      protectionLabels.map(({ bounds }) => bounds),
    );
    for (const { bounds } of fittings.values()) {
      add(bounds.x, bounds.y);
      add(bounds.x + bounds.w, bounds.y + bounds.h);
    }
    const conflictingTableIds = new Set(connectorTypeConflicts(doc).map(({ tableId }) => tableId));
    for (const { bounds } of this.connectorEndBoots(doc)) {
      add(bounds.x, bounds.y);
      add(bounds.x + bounds.w, bounds.y + bounds.h);
    }
    for (const table of doc.tables) {
      if (isEquipmentBodyTable(doc, table.id)) continue;
      const { w, h } = tableSize(
        table,
        doc.meta,
        this.t,
        connectorTypeForTable(doc, table, conflictingTableIds),
        layoutTableEndProtection(doc, table, this.t),
      );
      add(table.x, table.y);
      add(table.x + w, table.y + h);
    }
    if (x1 > x2) return { ...EMPTY_BOX };
    return {
      x: x1 - CONTENT_MARGIN,
      y: y1 - CONTENT_MARGIN,
      w: x2 - x1 + CONTENT_MARGIN * 2,
      h: y2 - y1 + CONTENT_MARGIN * 2,
    };
  }

  /* ---------------- view ---------------- */

  fitView(): void {
    const box = this.contentBBox();
    const rect = this.svg.getBoundingClientRect();
    // A sheet that is not on screen has no size, so there is no ratio to fit to
    // and nothing to look at either: fitting it would only work out a view from
    // a zero and leave the drawing somewhere off the edge for when it comes
    // back. It is fitted when it is shown.
    if (!rect.width || !rect.height) return;
    const raw = Math.min(rect.width / box.w, rect.height / box.h);
    const k = Number.isFinite(raw) && raw > 0 ? clamp(raw, MIN_ZOOM, FIT_ZOOM) : 1;
    // fitted to this size: the next draw has nothing left to make up for
    this.size = { w: rect.width, h: rect.height };
    const view: Viewport = {
      k,
      x: (rect.width - box.w * k) / 2 - box.x * k,
      y: (rect.height - box.h * k) / 2 - box.y * k,
    };
    this.fittedView = { ...view };
    this.store.setView(view);
  }

  centerOn(rect: Rect, avoid?: Rect, fallback?: Rect): void {
    const area = this.svg.getBoundingClientRect();
    const viewport = { x: area.left, y: area.top, w: area.width, h: area.height };
    const visible = avoid
      ? reportViewport(viewport, avoid, rect, this.store.view.k, fallback)
      : { area: viewport, zoom: this.store.view.k, target: rect };
    const k = visible.zoom;
    const target = visible.target;
    if (avoid) {
      this.size = { w: area.width, h: area.height };
      this.fittedView = null;
    }
    this.store.setView({
      k,
      x: visible.area.x - area.left + visible.area.w / 2 - (target.x + target.w / 2) * k,
      y: visible.area.y - area.top + visible.area.h / 2 - (target.y + target.h / 2) * k,
    });
  }

  /** `pivotScreen` is in window coordinates (clientX/clientY), like the events. */
  zoomBy(factor: number, pivotScreen?: Point): void {
    const view = this.store.view;
    const k = clamp(view.k * factor, MIN_ZOOM, MAX_ZOOM);
    if (k === view.k) return;
    const rect = this.svg.getBoundingClientRect();
    const px = pivotScreen ? pivotScreen.x - rect.left : rect.width / 2;
    const py = pivotScreen ? pivotScreen.y - rect.top : rect.height / 2;
    // the point under the pointer stays put
    this.store.setView({
      k,
      x: px - ((px - view.x) * k) / view.k,
      y: py - ((py - view.y) * k) / view.k,
    });
  }

  screenToWorld(ev: { clientX: number; clientY: number }): Point {
    const rect = this.svg.getBoundingClientRect();
    const view = this.store.view;
    return {
      x: (ev.clientX - rect.left - view.x) / view.k,
      y: (ev.clientY - rect.top - view.y) / view.k,
    };
  }

  /** The reverse conversion, used to place the editor over the right cell. */
  worldToScreen(point: Point): Point {
    const rect = this.svg.getBoundingClientRect();
    const view = this.store.view;
    return {
      x: point.x * view.k + view.x + rect.left,
      y: point.y * view.k + view.y + rect.top,
    };
  }

  nodeNear(point: Point, radius: number): string | null {
    let best: string | null = null;
    let bestDist = radius;
    for (const node of this.store.doc.nodes) {
      const d = Math.hypot(node.x - point.x, node.y - point.y);
      if (d < bestDist) {
        bestDist = d;
        best = node.id;
      }
    }
    return best;
  }

  /* ---------------- export ---------------- */

  /**
   * Self-contained SVG of the whole drawing. It redraws in a neutral state (no
   * selection, no highlights, grid limited to the content), captures the
   * contents of `#world` and restores the working state straight away.
   */
  renderToString(): string {
    const box = this.contentBBox();
    const w = Math.max(1, Math.round(box.w));
    const h = Math.max(1, Math.round(box.h));

    // the contents of `#world` are already in document coordinates: the current
    // view lives on the `transform` attribute and never reaches the export
    this.exportRect = box;
    // The exported drawing is always on white paper, even while working in the
    // dark theme: it ends up on a printed sheet, not on a screen.
    let inner = "";
    let pattern = "";
    try {
      withPaper(() => {
        this.redrawNow();
        inner = this.world.innerHTML;
        pattern = gridPattern();
      });
    } finally {
      this.exportRect = null;
      this.redrawNow();
    }

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<defs>${pattern}</defs>` +
      `<rect width="100%" height="100%" fill="#ffffff"/>` +
      `<g transform="translate(${-box.x},${-box.y})">${inner}</g>` +
      `</svg>`
    );
  }
}

/** Two views that are the same to the pixel, which is what "untouched" means. */
export const sameView = (a: Viewport, b: Viewport): boolean =>
  Math.abs(a.k - b.k) < 1e-6 && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;

function connectorNameAt(node: HNode, angle: number, tip: number, width: number, busy: boolean): Point {
  const distance = busy ? tip * 0.4 : tip + 6 + width / 2;
  return {
    x: node.x - Math.cos(angle) * distance,
    y: node.y - Math.sin(angle) * distance - (busy ? LABEL_LIFT : 0),
  };
}

/** Selection box of a node, taking in both symbol and label. */
function nodeBox(node: HNode): Rect {
  return { x: node.x - 30, y: node.y - 24, w: 60, h: 48 };
}
