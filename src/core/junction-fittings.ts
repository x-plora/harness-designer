import {
  isLibraryComponent,
  libraryComponents,
  onLibraryComponentsChanged,
  type LibraryComponent,
} from "./component-library";
import {
  assignedLibraryComponent,
  captureComponentChoice,
  documentComponentChoices,
  documentLibraryComponent,
} from "./document-components";
import { physicalRouteEndLookup, routeProtectionProduct } from "./protection";
import type {
  HarnessDoc,
  HNode,
  JunctionFittingAssignment,
  JunctionOutlet,
  JunctionOutletSegments,
  Segment,
} from "./types";

const OUTLETS: readonly JunctionOutlet[] = ["A", "B", "C"];

export interface JunctionFittingProduct {
  id: string;
  partNumber: string;
  kind: "T" | "Y";
  outlets: readonly { id: JunctionOutlet; nw: number }[];
}

function fittingProduct({
  id,
  partNumber,
  properties: { kind, outlets },
}: Extract<LibraryComponent, { type: "fitting" }>): JunctionFittingProduct {
  return { id, partNumber, kind, outlets };
}

function fittingCatalogue(): JunctionFittingProduct[] {
  return libraryComponents.filter((component) => component.type === "fitting").map(fittingProduct);
}

export let JUNCTION_FITTING_CATALOGUE: readonly JunctionFittingProduct[] = fittingCatalogue();
onLibraryComponentsChanged(() => {
  JUNCTION_FITTING_CATALOGUE = fittingCatalogue();
});

export function junctionFittingProduct(
  doc: HarnessDoc,
  id: string,
  choice = false,
): JunctionFittingProduct | undefined {
  const lookup = choice ? documentLibraryComponent : assignedLibraryComponent;
  const component = lookup(doc, id, "fitting");
  return component ? fittingProduct(component) : undefined;
}

export function junctionFittingChoices(doc: HarnessDoc): JunctionFittingProduct[] {
  return documentComponentChoices(doc, "fitting").flatMap((component) =>
    isLibraryComponent(component) && component.type === "fitting" ? [fittingProduct(component)] : [],
  );
}

function outerConduitNw(doc: HarnessDoc, segment: Segment): number | undefined {
  for (const layer of [...(segment.protection ?? [])].reverse()) {
    const product = routeProtectionProduct(doc, layer);
    if (product?.kind === "conduit") return product.nominalNw;
  }
  return undefined;
}

export interface JunctionRoute {
  segmentId: string;
  endId: string;
  conduitNw?: number;
}

/** Snapshot all incident routes, including those left after a topology edit. */
export function junctionRoutes(doc: HarnessDoc, nodeId: string): readonly JunctionRoute[] {
  if (!doc.nodes.some(({ id }) => id === nodeId)) return [];
  const routeEnd = physicalRouteEndLookup(doc);
  const result: JunctionRoute[] = [];
  for (const segment of doc.segments) {
    if (segment.a !== nodeId && segment.b !== nodeId) continue;
    const ends = routeEnd(segment.id);
    const endId = segment.a === nodeId ? (ends?.b ?? segment.b) : (ends?.a ?? segment.a);
    const conduitNw = outerConduitNw(doc, segment);
    result.push({ segmentId: segment.id, endId, ...(conduitNw !== undefined ? { conduitNw } : {}) });
  }
  return result;
}

/** Match only a single compatible open outlet to a single available route of that size. */
export function inferJunctionOutlets(
  doc: HarnessDoc,
  nodeId: string,
  productId: string,
  manual: JunctionOutletSegments = {},
): JunctionOutletSegments {
  const result = { ...manual };
  const product = junctionFittingProduct(doc, productId, true);
  if (!product || !doc.nodes.some(({ id, kind }) => id === nodeId && kind === "junction")) return result;
  const routes = junctionRoutes(doc, nodeId);
  if (routes.length !== OUTLETS.length) return result;
  const used = new Set(Object.values(manual));
  for (const { id, nw } of product.outlets) {
    if (
      result[id] ||
      product.outlets.some((other) => other.id !== id && other.nw === nw && !result[other.id])
    ) {
      continue;
    }
    const candidates = routes.filter(({ segmentId, conduitNw }) => !used.has(segmentId) && conduitNw === nw);
    if (candidates.length === 1) {
      const { segmentId } = candidates[0]!;
      result[id] = segmentId;
      used.add(segmentId);
    }
  }
  return result;
}

export function normalizeJunctionProtection(value: unknown): JunctionFittingAssignment | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { productId, outletSegments } = value as Partial<JunctionFittingAssignment>;
  if (typeof productId !== "string" || productId.trim() === "") return undefined;
  const assignment: JunctionFittingAssignment = { productId, outletSegments: {} };
  if (typeof outletSegments === "object" && outletSegments !== null) {
    for (const id of OUTLETS) {
      const segment = outletSegments[id];
      if (typeof segment === "string" && segment.trim() !== "") assignment.outletSegments[id] = segment;
    }
  }
  return assignment;
}

/** Set structurally valid manual choices; mismatched sizes are reported by Check. */
export function setJunctionProtection(
  doc: HarnessDoc,
  nodeId: string,
  assignment: JunctionFittingAssignment | null,
): boolean {
  const node = doc.nodes.find(({ id }) => id === nodeId);
  if (!node) return false;
  if (assignment === null) {
    if (!node.junctionProtection) return false;
    delete node.junctionProtection;
    return true;
  }
  if (node.kind !== "junction" || !junctionFittingProduct(doc, assignment.productId, true)) return false;
  const incident = new Set(
    doc.segments.filter(({ a, b }) => a === nodeId || b === nodeId).map(({ id }) => id),
  );
  if (incident.size !== OUTLETS.length) return false;
  const selected = new Set<string>();
  for (const [outlet, segment] of Object.entries(assignment.outletSegments)) {
    if (!OUTLETS.some((id) => id === outlet) || !incident.has(segment) || selected.has(segment)) return false;
    selected.add(segment);
  }
  const captured = captureComponentChoice(doc, assignment.productId, "fitting");
  const previous = node.junctionProtection;
  if (
    previous?.productId === assignment.productId &&
    OUTLETS.every((id) => previous.outletSegments[id] === assignment.outletSegments[id])
  ) {
    return captured;
  }
  node.junctionProtection = {
    productId: assignment.productId,
    outletSegments: { ...assignment.outletSegments },
  };
  return true;
}

type FittingProblem =
  | { code: "unsupported" | "topology" | "incomplete" }
  | { code: "staleOutlet" | "duplicate" | "noConduit"; outlet: JunctionOutlet }
  | { code: "nwMismatch"; outlet: JunctionOutlet; nw: number; expected: number };

export type JunctionFittingProblem = FittingProblem & { nodeId: string; part: string };

/** Stale loaded references remain visible so the drawing can be corrected explicitly. */
export function junctionFittingProblems(doc: HarnessDoc): JunctionFittingProblem[] {
  const fitted = new Map<
    string,
    { node: HNode; assignment: JunctionFittingAssignment; segments: Map<string, Segment> }
  >();
  for (const node of doc.nodes) {
    if (node.junctionProtection)
      fitted.set(node.id, { node, assignment: node.junctionProtection, segments: new Map() });
  }
  if (!fitted.size) return [];
  for (const segment of doc.segments) {
    fitted.get(segment.a)?.segments.set(segment.id, segment);
    fitted.get(segment.b)?.segments.set(segment.id, segment);
  }

  const problems: JunctionFittingProblem[] = [];
  for (const [nodeId, { node, assignment, segments }] of fitted) {
    const part = assignment.productId;
    const add = (issue: FittingProblem): void => {
      problems.push({ ...issue, nodeId, part });
    };
    const product = junctionFittingProduct(doc, part);
    if (node.kind !== "junction" || segments.size !== OUTLETS.length) add({ code: "topology" });
    if (!product) {
      add({ code: "unsupported" });
      continue;
    }
    if (OUTLETS.some((id) => !assignment.outletSegments[id])) add({ code: "incomplete" });
    const seen = new Set<string>();
    for (const { id: outlet, nw: expected } of product.outlets) {
      const segmentId = assignment.outletSegments[outlet];
      if (!segmentId) continue;
      if (seen.has(segmentId)) add({ code: "duplicate", outlet });
      seen.add(segmentId);
      const segment = segments.get(segmentId);
      if (!segment) {
        add({ code: "staleOutlet", outlet });
        continue;
      }
      const nw = outerConduitNw(doc, segment);
      if (nw === undefined) add({ code: "noConduit", outlet });
      else if (nw !== expected) add({ code: "nwMismatch", outlet, nw, expected });
    }
  }
  return problems;
}

export function hasJunctionFittingMergeConflict(
  doc: HarnessDoc,
  ids: readonly string[],
  intoId: string,
): boolean {
  const merged = new Set(ids);
  merged.add(intoId);
  return doc.nodes.filter(({ id, junctionProtection }) => merged.has(id) && junctionProtection).length > 1;
}

/** Copy an assignment and map its routed outlets to the IDs in the destination drawing. */
export function remapJunctionProtection(
  assignment: JunctionFittingAssignment,
  mapSegment: (id: string) => string | undefined,
): JunctionFittingAssignment {
  const outletSegments: JunctionOutletSegments = {};
  for (const outlet of OUTLETS) {
    const segment = assignment.outletSegments[outlet];
    const mapped = segment && mapSegment(segment);
    if (mapped) outletSegments[outlet] = mapped;
  }
  return { productId: assignment.productId, outletSegments };
}
