import type { HarnessDoc, Segment } from "./types";

export interface RouteProtectionProduct {
  id: string;
  partNumber: string;
  kind: "conduit" | "tape";
  innerDiameterMm?: number;
  outerDiameterMm?: number;
}

export const ROUTE_PROTECTION_CATALOGUE: readonly RouteProtectionProduct[] = [
  { id: "4P904", partNumber: "4P904", kind: "conduit", innerDiameterMm: 4.6, outerDiameterMm: 7.1 },
  { id: "4P907", partNumber: "4P907", kind: "conduit", innerDiameterMm: 6.8, outerDiameterMm: 9.9 },
  { id: "4P910", partNumber: "4P910", kind: "conduit", innerDiameterMm: 9.8, outerDiameterMm: 12.7 },
  { id: "tape", partNumber: "", kind: "tape" },
];

const productIds = new Set(ROUTE_PROTECTION_CATALOGUE.map(({ id }) => id));

/** Index the current topology once when looking up several routes. */
export function physicalRouteLookup(doc: HarnessDoc): (segmentId: string) => Segment[] {
  const junctions = new Set(doc.nodes.filter((node) => node.kind === "junction").map(({ id }) => id));
  const segments = new Map<string, Segment>();
  const adjacent = new Map<string, Segment[]>();
  for (const segment of doc.segments) {
    segments.set(segment.id, segment);
    for (const node of [segment.a, segment.b]) {
      const edges = adjacent.get(node);
      if (edges) edges.push(segment);
      else adjacent.set(node, [segment]);
    }
  }

  return (segmentId) => {
    const selected = segments.get(segmentId);
    if (!selected) return [];
    const visited = new Set([segmentId]);
    const walk = (node: string): Segment[] => {
      const route: Segment[] = [];
      let previous = selected;
      while (junctions.has(node)) {
        const edges = adjacent.get(node);
        if (edges?.length !== 2) break;
        const next = edges.find(({ id }) => id !== previous.id);
        if (!next || visited.has(next.id)) break;
        visited.add(next.id);
        route.push(next);
        node = next.a === node ? next.b : next.a;
        previous = next;
      }
      return route;
    };
    return [...walk(selected.a).reverse(), selected, ...walk(selected.b)];
  };
}

/** The physical chain through the selected segment, in order from its a side to its b side. */
export function protectedRouteSegments(doc: HarnessDoc, segmentId: string): Segment[] {
  return physicalRouteLookup(doc)(segmentId);
}

function sameLayers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** Whether merging nodes would collapse segments with different protection into one. */
export function hasRouteProtectionMergeConflict(
  doc: HarnessDoc,
  ids: readonly string[],
  intoId: string,
): boolean {
  const selection = new Set(ids);
  const merged = new Set<string>();
  for (const { id } of doc.nodes) if (id === intoId || selection.has(id)) merged.add(id);
  if (!merged.has(intoId) || merged.size < 2) return false;

  const layersByPeer = new Map<string, readonly string[]>();
  for (const { a, b, protection = [] } of doc.segments) {
    const aMerged = merged.has(a);
    const bMerged = merged.has(b);
    if (aMerged === bMerged) continue;
    const peer = aMerged ? b : a;
    const previous = layersByPeer.get(peer);
    if (previous && !sameLayers(previous, protection)) return true;
    layersByPeer.set(peer, protection);
  }
  return false;
}

/** Apply an ordered stack to the entire chain. Returns whether the document changed. */
export function setRouteProtection(doc: HarnessDoc, segmentId: string, layers: readonly string[]): boolean {
  const segments = protectedRouteSegments(doc, segmentId);
  if (!segments.length) return false;
  const existing = new Set(segments.flatMap(({ protection }) => protection ?? []));
  if (layers.some((id) => !productIds.has(id) && !existing.has(id))) return false;

  let changed = false;
  for (const segment of segments) {
    if (sameLayers(segment.protection ?? [], layers)) continue;
    if (layers.length) segment.protection = [...layers];
    else delete segment.protection;
    changed = true;
  }
  return changed;
}
