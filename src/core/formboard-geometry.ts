import { AUTO_CORNER_MIN_OFFSET, nodeForTable, segmentPath } from "./doc";
import { polylineLength } from "./geometry";
import { parseLengthMm } from "./length";
import type { HarnessDoc, HNode, Point, Segment } from "./types";

export interface NormalizationResult {
  status: "ok" | "no-scale" | "no-lengths" | "invalid-geometry";
  /** Drawing units per millimetre used for normalization. */
  scale: number | null;
  /** Segment IDs in each incompatible cyclic block of the route graph. */
  incompatibleLoops: string[][];
  /** Segments with a readable physical length but no drawn length. */
  degenerateSegments: string[];
}

interface RouteEdge {
  segment: Segment;
  a: HNode;
  b: HNode;
  factor: number;
  displacement: Point;
}

type Adjacency = Map<string, RouteEdge[]>;

const finitePoint = (point: Point): boolean => Number.isFinite(point.x) && Number.isFinite(point.y);
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const multiply = (point: Point, factor: number): Point => ({ x: point.x * factor, y: point.y * factor });

function opposite(edge: RouteEdge, nodeId: string): string {
  return edge.a.id === nodeId ? edge.b.id : edge.a.id;
}

function adjacency(edges: RouteEdge[]): Adjacency {
  const graph: Adjacency = new Map();
  for (const edge of edges) {
    for (const node of [edge.a, edge.b]) {
      let incident = graph.get(node.id);
      if (!incident) graph.set(node.id, (incident = []));
      incident.push(edge);
    }
  }
  return graph;
}

/**
 * Split the graph into edge blocks at articulation vertices. A closed contour
 * can only involve edges of one block. The DFS uses an explicit stack so a long
 * chain of branches is handled without using the JS call stack.
 */
function cyclicBlocks(graph: Adjacency): RouteEdge[][] {
  interface Frame {
    nodeId: string;
    parentEdge?: RouteEdge;
    time: number;
    low: number;
    next: number;
  }
  const time = new Map<string, number>();
  const pending: RouteEdge[] = [];
  const blocks: RouteEdge[][] = [];
  const frames: Frame[] = [];
  const visit = (nodeId: string, parentEdge?: RouteEdge): void => {
    const index = time.size + 1;
    time.set(nodeId, index);
    frames.push({ nodeId, parentEdge, time: index, low: index, next: 0 });
  };

  for (const root of graph.keys()) {
    if (time.has(root)) continue;
    visit(root);
    while (frames.length) {
      const current = frames[frames.length - 1]!;
      const edge = graph.get(current.nodeId)?.[current.next++];
      if (edge) {
        if (edge === current.parentEdge) continue;
        const other = opposite(edge, current.nodeId);
        const seen = time.get(other);
        if (seen === undefined) {
          pending.push(edge);
          visit(other, edge);
        } else if (seen < current.time) {
          pending.push(edge);
          current.low = Math.min(current.low, seen);
        }
        continue;
      }

      frames.pop();
      if (!current.parentEdge) continue;
      const parent = frames[frames.length - 1]!;
      parent.low = Math.min(parent.low, current.low);
      if (current.low < parent.time) continue;

      const block: RouteEdge[] = [];
      let taken: RouteEdge;
      do {
        taken = pending.pop()!;
        block.push(taken);
      } while (taken !== current.parentEdge);
      // A single edge is a bridge, so its desired displacement always fits.
      if (block.length > 1) blocks.push(block);
    }
  }
  return blocks;
}

/**
 * Every edge constrains dB - dA to (factor - 1) * (B - A).
 * Thus an unscaled edge constrains both ends to the same translation.
 * A contradiction means the desired edge vectors cannot close into a loop.
 */
function solveOffsets(
  graph: Adjacency,
  roots: Iterable<string>,
): { offsets: Map<string, Point>; compatible: boolean } {
  const offsets = new Map<string, Point>();
  let compatible = true;
  let magnitude = 0;
  for (const edges of graph.values()) {
    for (const edge of edges) {
      magnitude = Math.max(magnitude, Math.abs(edge.displacement.x), Math.abs(edge.displacement.y));
    }
  }
  // A path may accumulate rounding at every vertex. Scale the tolerance with
  // the graph's displacements so even a very small incompatible loop is found.
  const tolerance = 64 * Number.EPSILON * graph.size * magnitude;

  for (const root of roots) {
    if (offsets.has(root)) continue;
    offsets.set(root, { x: 0, y: 0 });
    const queue = [root];
    for (let i = 0; i < queue.length; i++) {
      const nodeId = queue[i]!;
      const offset = offsets.get(nodeId)!;
      for (const edge of graph.get(nodeId) ?? []) {
        const other = opposite(edge, nodeId);
        const step = edge.displacement;
        const next = edge.a.id === nodeId ? add(offset, step) : subtract(offset, step);
        if (!finitePoint(next)) return { offsets, compatible: false };
        const known = offsets.get(other);
        if (known) {
          if (Math.abs(known.x - next.x) > tolerance || Math.abs(known.y - next.y) > tolerance)
            compatible = false;
        } else {
          offsets.set(other, next);
          queue.push(other);
        }
      }
    }
  }
  return { offsets, compatible };
}

/**
 * Apply a geometry edit atomically. Tables follow by translation only, and
 * automatically routed branches remain automatic. Validate the transformed
 * paths and sheet extent as well as coordinates before changing the document.
 */
function applyGeometry(
  doc: HarnessDoc,
  positions: ReadonlyMap<string, Point>,
  bendPosition: (segment: Segment, point: Point) => Point,
): boolean {
  const nextDoc = { ...doc, nodes: doc.nodes.map((node) => ({ ...node, ...positions.get(node.id)! })) };
  const bends = new Map<string, Point[]>();
  const flips = new Map<string, boolean>();
  const tables = new Map<string, Point>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (point: Point): boolean => {
    if (!finitePoint(point)) return false;
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
    return true;
  };

  if (!nextDoc.nodes.every(include)) return false;
  const startsHorizontal = (path: Point[]): boolean => {
    const start = path[0]!;
    const next = path.find((point) => point.x !== start.x || point.y !== start.y);
    return next?.y === start.y;
  };

  for (const segment of doc.segments) {
    const next = { ...segment };
    if (segment.points?.length) {
      next.points = segment.points.map((point) => bendPosition(segment, point));
      bends.set(segment.id, next.points);
    }

    const oldPath = segmentPath(doc, segment);
    let newPath = segmentPath(nextDoc, next);
    if (!oldPath || !newPath) return false;
    if (
      !segment.points?.length &&
      doc.square &&
      oldPath.length > 2 &&
      newPath.length > 2 &&
      startsHorizontal(oldPath) !== startsHorizontal(newPath)
    ) {
      // Numerical rounding can change which of two equal axes is the longer
      // one. Keep the existing automatic bend's direction using its flip flag.
      next.flip = !segment.flip;
      newPath = segmentPath(nextDoc, next)!;
      if (startsHorizontal(oldPath) !== startsHorizontal(newPath)) return false;
      flips.set(segment.id, next.flip);
    }
    const length = polylineLength(newPath);
    if (!newPath.every(include) || !Number.isFinite(length) || (length === 0 && polylineLength(oldPath) > 0))
      return false;
  }

  for (const table of doc.tables) {
    let position: Point = table;
    if (table.kind === "table") {
      const node = nodeForTable(doc, table);
      if (node?.kind === "connector") {
        position = add(table, subtract(positions.get(node.id)!, node));
        tables.set(table.id, position);
      }
    }
    if (!include(position)) return false;
  }
  if (minX !== Infinity && (!Number.isFinite(maxX - minX) || !Number.isFinite(maxY - minY))) return false;

  for (const node of doc.nodes) Object.assign(node, positions.get(node.id)!);
  for (const segment of doc.segments) {
    const points = bends.get(segment.id);
    if (points) segment.points = points;
    const flip = flips.get(segment.id);
    if (flip === true) segment.flip = true;
    if (flip === false) delete segment.flip;
  }
  for (const table of doc.tables) {
    const position = tables.get(table.id);
    if (position) Object.assign(table, position);
  }
  return true;
}

/**
 * A square automatic path has either the chord's length or a Manhattan
 * length. Its corner threshold leaves a gap between the two achievable
 * ranges. Evaluate both candidates using the same routing as the renderer.
 */
function automaticFactor(
  doc: HarnessDoc,
  edge: RouteEdge,
  desired: number,
  drawn: number,
  origin: Point = edge.a,
  anchor: "a" | "b" = "a",
): number {
  const ordinary = desired / drawn;
  if (!doc.square || edge.segment.points?.length || Math.abs(ordinary - 1) <= 1e-12) return ordinary;
  const delta = subtract(edge[anchor === "a" ? "b" : "a"], edge[anchor]);
  const x = Math.abs(delta.x);
  const y = Math.abs(delta.y);
  const short = Math.min(x, y);
  if (!short) return ordinary;

  const evaluate = (factor: number): { factor: number; length: number; corner: boolean } | null => {
    if (!Number.isFinite(factor) || factor <= 0) return null;
    const target = add(origin, multiply(delta, factor));
    const nodes = [
      { ...edge.a, ...(anchor === "a" ? origin : target) },
      { ...edge.b, ...(anchor === "b" ? origin : target) },
    ];
    const path = segmentPath({ ...doc, nodes }, edge.segment)!;
    const length = polylineLength(path);
    return Number.isFinite(length) && length > 0 ? { factor, length, corner: path.length > 2 } : null;
  };

  const straight = evaluate(desired / Math.hypot(x, y));
  if (straight && !straight.corner) return straight.factor;
  const corner = evaluate(desired / (x + y));
  if (corner?.corner) return corner.factor;

  // Neither exact target is reachable. Keep the two candidates on their
  // intended sides of the threshold even after rounding their coordinates.
  const boundary = AUTO_CORNER_MIN_OFFSET / short;
  const atBoundary = add(origin, multiply(delta, boundary));
  const magnitude = Math.max(
    1,
    Math.abs(origin.x),
    Math.abs(origin.y),
    Math.abs(atBoundary.x),
    Math.abs(atBoundary.y),
  );
  const margin = 4 * Number.EPSILON * magnitude;
  const below = evaluate((AUTO_CORNER_MIN_OFFSET - margin) / short);
  const exact = evaluate(boundary);
  const above = exact?.corner ? exact : evaluate((AUTO_CORNER_MIN_OFFSET + margin) / short);
  const low = below && !below.corner ? below : null;
  const high = above?.corner ? above : null;
  const error = (length: number): number => Math.abs(length - desired);
  const best = low && (!high || error(low.length) <= error(high.length) + margin) ? low : high;
  if (!best) return ordinary;

  // Crossing the threshold again is unnecessary if the drawing is already
  // at the selected boundary, up to its coordinate precision.
  const wasCorner = segmentPath(doc, edge.segment)!.length > 2;
  if (wasCorner === best.corner && error(drawn) <= error(best.length) + 2 * margin) return 1;
  return best.factor;
}

function routeEdges(doc: HarnessDoc): RouteEdge[] | null {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const edges: RouteEdge[] = [];
  for (const segment of doc.segments) {
    const a = nodes.get(segment.a);
    const b = nodes.get(segment.b);
    if (!a || !b) return null;
    edges.push({ segment, a, b, factor: 1, displacement: { x: 0, y: 0 } });
  }
  return edges;
}

function normalizationResult(status: NormalizationResult["status"]): NormalizationResult {
  return { status, scale: null, incompatibleLoops: [], degenerateSegments: [] };
}

function setFactor(edge: RouteEdge, factor: number): boolean {
  if (!Number.isFinite(factor) || factor <= 0) return false;
  // Measuring a transformed polyline can introduce a tiny relative rounding
  // error. Treat it as already normalized to avoid a spurious undo step.
  edge.factor = Math.abs(factor - 1) <= 1e-12 ? 1 : factor;
  edge.displacement =
    edge.factor === 1 ? { x: 0, y: 0 } : multiply(subtract(edge.b, edge.a), edge.factor - 1);
  return finitePoint(edge.displacement);
}

/** Solve and apply the requested length changes, retaining incompatible cycles. */
function applyRouteNormalization(
  doc: HarnessDoc,
  edges: RouteEdge[],
  graph: Adjacency,
  roots: string[],
  result: NormalizationResult,
  reference: RouteEdge,
  anchor: "a" | "b",
): boolean {
  for (const block of cyclicBlocks(graph)) {
    const local = adjacency(block);
    if (solveOffsets(local, local.keys()).compatible) continue;
    result.incompatibleLoops.push(block.map((edge) => edge.segment.id));
    for (const edge of block) setFactor(edge, 1);
  }

  const solution = solveOffsets(graph, roots);
  if (!solution.compatible) return false;
  const positions = new Map(doc.nodes.map((node) => [node.id, add(node, solution.offsets.get(node.id)!)]));
  const byId = new Map(edges.map((edge) => [edge.segment.id, edge]));
  return applyGeometry(doc, positions, (segment, point) => {
    const edge = byId.get(segment.id)!;
    const start = edge[edge === reference ? anchor : "a"];
    const target = positions.get(start.id)!;
    return edge.factor === 1
      ? add(point, subtract(target, start))
      : add(target, multiply(subtract(point, start), edge.factor));
  });
}

/**
 * Normalize branch lengths relative to the branch with the shortest physical
 * length. Its drawing coordinates are the anchor of its connected component.
 * Other components retain their first node, and unreadable lengths and
 * incompatible cyclic blocks are translated without scaling their geometry.
 */
export function normalizeFormboardLengths(doc: HarnessDoc): NormalizationResult {
  const result = normalizationResult("no-lengths");
  const invalid = (): NormalizationResult => ({ ...result, status: "invalid-geometry", scale: null });
  const edges = routeEdges(doc);
  if (!edges) return invalid();
  const measurements = new Map<RouteEdge, { mm: number; drawn: number }>();
  let reference: { edge: RouteEdge; mm: number; drawn: number } | undefined;

  for (const edge of edges) {
    const segment = edge.segment;
    const path = segmentPath(doc, segment)!;
    const mm = parseLengthMm(segment.len);
    if (mm === null || !Number.isFinite(mm)) continue;
    const drawn = polylineLength(path);
    if (!Number.isFinite(drawn)) return invalid();
    if (drawn === 0) {
      result.degenerateSegments.push(segment.id);
      continue;
    }
    measurements.set(edge, { mm, drawn });
    if (!reference || mm < reference.mm) reference = { edge, mm, drawn };
  }
  if (!reference) return result;

  const scale = reference.drawn / reference.mm;
  if (!Number.isFinite(scale) || scale <= 0) return invalid();
  for (const [edge, { mm, drawn }] of measurements) {
    if (edge === reference.edge) continue;
    const desired = scale * mm;
    if (!Number.isFinite(desired) || desired <= 0) return invalid();
    if (!setFactor(edge, automaticFactor(doc, edge, desired, drawn))) return invalid();
  }

  const graph = adjacency(edges);
  const roots = [reference.edge.a.id, ...doc.nodes.map(({ id }) => id)];
  if (doc.square) {
    // Re-evaluate the automatic boundary candidates at the moved coordinates.
    // The prospective solution is used only for numerical precision here.
    const preview = solveOffsets(graph, roots);
    for (const [edge, { mm, drawn }] of measurements) {
      if (edge === reference.edge || edge.segment.points?.length) continue;
      const offset = preview.offsets.get(edge.a.id);
      if (!offset) continue;
      const origin = add(edge.a, offset);
      if (finitePoint(origin) && !setFactor(edge, automaticFactor(doc, edge, scale * mm, drawn, origin)))
        return invalid();
    }
  }
  if (!applyRouteNormalization(doc, edges, graph, roots, result, reference.edge, "a")) return invalid();
  doc.normalizationScale = scale;
  return { ...result, status: "ok", scale };
}

/** Normalize the selected route at the saved scale, holding one endpoint fixed. */
export function normalizeSegmentLength(
  doc: HarnessDoc,
  segmentId: string,
  anchor: "a" | "b",
): NormalizationResult {
  const scale = doc.normalizationScale;
  if (scale === undefined || !Number.isFinite(scale) || scale <= 0) return normalizationResult("no-scale");
  const result = normalizationResult("no-lengths");
  const invalid = (): NormalizationResult => ({ ...result, status: "invalid-geometry" });
  const edges = routeEdges(doc);
  const selected = edges?.find((edge) => edge.segment.id === segmentId);
  if (!edges || !selected) return invalid();
  const mm = parseLengthMm(selected.segment.len);
  if (mm === null || !Number.isFinite(mm)) return result;
  const drawn = polylineLength(segmentPath(doc, selected.segment)!);
  if (!Number.isFinite(drawn)) return invalid();
  if (drawn === 0) {
    result.degenerateSegments.push(segmentId);
    return result;
  }
  const desired = scale * mm;
  if (!Number.isFinite(desired) || desired <= 0) return invalid();
  if (!setFactor(selected, automaticFactor(doc, selected, desired, drawn, selected[anchor], anchor)))
    return invalid();

  const graph = adjacency(edges);
  const roots = [selected[anchor].id, ...doc.nodes.map(({ id }) => id)];
  if (!applyRouteNormalization(doc, edges, graph, roots, result, selected, anchor)) return invalid();
  return { ...result, status: "ok", scale };
}

/**
 * Scale the route geometry about the drawing origin, keeping table offsets
 * relative to their connectors. True means the operation is valid, including
 * an unchanged drawing. Store.edit records the action only when it changes it.
 */
export function scaleFormboard(doc: HarnessDoc, factor: number): boolean {
  if (!Number.isFinite(factor) || factor <= 0) return false;
  if (factor === 1) return true;
  const scale = doc.normalizationScale === undefined ? undefined : doc.normalizationScale * factor;
  if (scale !== undefined && (!Number.isFinite(scale) || scale <= 0)) return false;
  const positions = new Map(doc.nodes.map((node) => [node.id, multiply(node, factor)]));
  if (!applyGeometry(doc, positions, (_segment, point) => multiply(point, factor))) return false;
  if (scale !== undefined) doc.normalizationScale = scale;
  return true;
}
