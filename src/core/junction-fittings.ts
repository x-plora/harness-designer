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
import { branchDirection } from "./doc";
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

// Directions of the outlets in the front views, before rotating the fitting.
const FRONT_ANGLES = {
  T: { A: Math.PI, B: Math.PI / 2, C: 0 },
  Y: { A: Math.PI, B: Math.PI / 4, C: 0 },
} as const;
const ROUTE_ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
] as const;
const ANGLE_EPSILON = 1e-8;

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

/** Fit the three branch directions to the front-view outlets under a single rotation. */
function inferByDirection(
  doc: HarnessDoc,
  nodeId: string,
  product: JunctionFittingProduct,
  routes: readonly JunctionRoute[],
  result: JunctionOutletSegments,
): void {
  if (OUTLETS.every((id) => result[id])) return;
  const directions: number[] = [];
  for (const { segmentId } of routes) {
    const segment = doc.segments.find(({ id }) => id === segmentId);
    const direction = segment && branchDirection(doc, segment, nodeId);
    if (!direction) return;
    const angle = Math.atan2(direction.y, direction.x);
    // Branches leaving in the same direction cannot be distinguished geometrically.
    if (directions.some((other) => 1 - Math.cos(angle - other) < ANGLE_EPSILON)) return;
    directions.push(angle);
  }

  const matches: { assignment: JunctionOutletSegments; score: number }[] = [];
  const frontAngles = OUTLETS.map((id) => FRONT_ANGLES[product.kind][id]);
  const expected = new Map(product.outlets.map(({ id, nw }) => [id, nw]));
  for (const order of ROUTE_ORDERS) {
    const assigned = order.map((index) => routes[index]!);
    if (
      OUTLETS.some((id, index) => {
        const { segmentId, conduitNw } = assigned[index]!;
        // A fixed choice may have a size mismatch that Check must report.
        // It still anchors the mapping of remaining compatible outlets.
        if (result[id]) return result[id] !== segmentId;
        return conduitNw !== undefined && conduitNw !== expected.get(id);
      })
    )
      continue;

    const angles = order.map((index) => directions[index]!);
    const rotations = angles.map((angle, index) => angle - frontAngles[index]!);
    const x = rotations.reduce((sum, angle) => sum + Math.cos(angle), 0);
    const y = rotations.reduce((sum, angle) => sum + Math.sin(angle), 0);
    const score = Math.hypot(x, y);
    if (score < ANGLE_EPSILON) continue;
    const rotation = Math.atan2(y, x);

    // A best fit still has to place each branch at its nearest rotated outlet.
    // Grossly different branch geometry must not force a correspondence.
    if (
      angles.some((angle, index) => {
        const similarities = frontAngles.map((front) => Math.cos(angle - front - rotation));
        return Math.max(...similarities) - similarities[index]! > ANGLE_EPSILON;
      })
    )
      continue;

    matches.push({
      assignment: { A: assigned[0]!.segmentId, B: assigned[1]!.segmentId, C: assigned[2]!.segmentId },
      score,
    });
  }
  if (!matches.length) return;

  // The maximum directional agreement is invariant under rotation. If several
  // rotations fit equally well, only transfer the assignments they share.
  const highest = Math.max(...matches.map(({ score }) => score));
  const best = matches.filter(({ score }) => highest - score <= ANGLE_EPSILON);
  for (const id of OUTLETS) {
    const candidate = best[0]!.assignment[id];
    if (!result[id] && candidate && best.every(({ assignment }) => assignment[id] === candidate))
      result[id] = candidate;
  }
}

/** Fill unique NW matches first, then resolve remaining outlets by their directions. */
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
  inferByDirection(doc, nodeId, product, routes, result);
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
