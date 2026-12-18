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
import type { HarnessDoc, Segment } from "./types";

export interface RouteProtectionProduct {
  id: string;
  partNumber: string;
  kind: "conduit" | "tape";
  nominalNw?: number;
  innerDiameterMm?: number;
  outerDiameterMm?: number;
}

function routeProduct(
  component: Extract<LibraryComponent, { type: "conduit" | "tape" }>,
): RouteProtectionProduct {
  return {
    id: component.id,
    partNumber: component.partNumber,
    kind: component.type,
    ...(component.type === "conduit"
      ? {
          nominalNw: component.properties.nominalNw,
          innerDiameterMm: component.properties.innerDiameterMm,
          outerDiameterMm: component.properties.outerDiameterMm,
        }
      : {}),
  };
}

function routeCatalogue(): RouteProtectionProduct[] {
  return libraryComponents
    .filter((component) => component.type === "conduit" || component.type === "tape")
    .map(routeProduct);
}

export let ROUTE_PROTECTION_CATALOGUE: readonly RouteProtectionProduct[] = routeCatalogue();
onLibraryComponentsChanged(() => {
  ROUTE_PROTECTION_CATALOGUE = routeCatalogue();
});

export function routeProtectionProduct(
  doc: HarnessDoc,
  id: string,
  choice = false,
): RouteProtectionProduct | undefined {
  const lookup = choice ? documentLibraryComponent : assignedLibraryComponent;
  const saved = doc.components?.find(
    (part) => part.id === id && (part.type === "conduit" || part.type === "tape"),
  );
  const component =
    saved?.type === "conduit" || saved?.type === "tape"
      ? lookup(doc, id, saved.type)
      : (lookup(doc, id, "conduit") ?? lookup(doc, id, "tape"));
  return component ? routeProduct(component) : undefined;
}

/** Choices from this drawing and the current catalog, including distinct library editions. */
export function routeProtectionChoices(doc: HarnessDoc): RouteProtectionProduct[] {
  return [...documentComponentChoices(doc, "conduit"), ...documentComponentChoices(doc, "tape")].flatMap(
    (component) =>
      isLibraryComponent(component) && (component.type === "conduit" || component.type === "tape")
        ? [routeProduct(component)]
        : [],
  );
}

export type RouteProtectionSplitChoice = "both" | "a" | "b";

export interface ProtectionRoute {
  segments: Segment[];
  a: string;
  b: string;
  closed: boolean;
}

export function physicalRouteInfoLookup(doc: HarnessDoc): (segmentId: string) => ProtectionRoute | null {
  const junctions = new Set(
    doc.nodes
      .filter(({ kind, protectionBoundary }) => kind === "junction" && !protectionBoundary)
      .map(({ id }) => id),
  );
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

  return (segmentId: string): ProtectionRoute | null => {
    const selected = segments.get(segmentId);
    if (!selected) return null;
    const visited = new Set([segmentId]);
    let closed = false;
    const walk = (node: string) => {
      const route: Segment[] = [];
      let previous = selected;
      while (junctions.has(node)) {
        const edges = adjacent.get(node);
        if (edges?.length !== 2) break;
        const next = edges.find(({ id }) => id !== previous.id);
        if (!next) break;
        if (visited.has(next.id)) {
          closed = true;
          break;
        }
        visited.add(next.id);
        route.push(next);
        node = next.a === node ? next.b : next.a;
        previous = next;
      }
      return { route, end: node };
    };
    const a = walk(selected.a);
    const b = walk(selected.b);
    return { segments: [...a.route.reverse(), selected, ...b.route], a: a.end, b: b.end, closed };
  };
}

/** Index the current topology once when looking up several routes. */
export function physicalRouteLookup(doc: HarnessDoc): (segmentId: string) => Segment[] {
  const lookup = physicalRouteInfoLookup(doc);
  return (segmentId) => lookup(segmentId)?.segments ?? [];
}

/** Endpoint nodes in the selected segment's a-to-b orientation. */
export function physicalRouteEndLookup(
  doc: HarnessDoc,
): (segmentId: string) => Pick<ProtectionRoute, "a" | "b"> | null {
  const lookup = physicalRouteInfoLookup(doc);
  return (segmentId) => {
    const route = lookup(segmentId);
    return route ? { a: route.a, b: route.b } : null;
  };
}

/** The physical chain through the selected segment, in order from its a side to its b side. */
export function protectedRouteSegments(doc: HarnessDoc, segmentId: string): Segment[] {
  return physicalRouteLookup(doc)(segmentId);
}

export function routeProtectionSplitState(
  doc: HarnessDoc,
  segmentId: string,
): { a: string; b: string; closed: boolean; hasProtection: boolean } | null {
  const route = physicalRouteInfoLookup(doc)(segmentId);
  if (!route) return null;
  const { a, b, closed, segments } = route;
  return { a, b, closed, hasProtection: segments.some(({ protection }) => !!protection?.length) };
}

function sameLayers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function knownLayers(doc: HarnessDoc, layers: readonly string[], existing: Iterable<string>): boolean {
  const saved = new Set(existing);
  return layers.every((id) => routeProtectionProduct(doc, id, true) !== undefined || saved.has(id));
}

export interface RouteProtectionMergeGroup {
  id: string;
  segmentIds: readonly string[];
  stacks: readonly (readonly string[])[];
}

function routeProtectionMergePlan(doc: HarnessDoc, ids: readonly string[], intoId: string) {
  const selection = new Set(ids);
  const nodes = doc.nodes.filter(({ id }) => id === intoId || selection.has(id));
  const merged = new Set(nodes.map(({ id }) => id));
  if (!merged.has(intoId) || merged.size < 2) return null;

  const byPeer = new Map<string, Segment[]>();
  for (const segment of doc.segments) {
    const { a, b } = segment;
    const aMerged = merged.has(a);
    const bMerged = merged.has(b);
    if (aMerged === bMerged) continue;
    const peer = aMerged ? b : a;
    const group = byPeer.get(peer);
    if (group) group.push(segment);
    else byPeer.set(peer, [segment]);
  }

  const peers = [...byPeer.values()];
  const [first, second] = peers;
  const boundaries = nodes.filter(({ protectionBoundary }) => protectionBoundary);
  const before = physicalRouteLookup(doc);
  const previouslyJoined = (a: Segment, b: Segment): boolean => before(a.id).some(({ id }) => id === b.id);
  const existingBoundary = boundaries.some(({ id }) =>
    peers.every((edges) => edges.some(({ a, b }) => a === id || b === id)),
  );
  const joining = peers.length === 2 && !existingBoundary && !previouslyJoined(first![0]!, second![0]!);
  const keepBoundary = boundaries.length > 0 && !joining;

  // Only the survivor and neighbours losing parallel edges can become new
  // through junctions. Keep the same first edge as mergeNodes for each pair.
  const affected = new Map<string, Segment[]>([[intoId, []]]);
  const originals = new Map<string, Segment[]>();
  const dropped = new Set<string>();
  const seeds = new Set<string>();
  for (const [peer, edges] of byPeer) {
    if (edges.length < 2) continue;
    const [surviving, ...duplicates] = edges;
    affected.set(peer, []);
    originals.set(surviving!.id, edges);
    for (const { id } of duplicates) dropped.add(id);
    if (duplicates.some(({ protection }) => !sameLayers(surviving!.protection ?? [], protection ?? []))) {
      seeds.add(surviving!.id);
    }
  }
  const projectedSegments: Segment[] = [];
  for (const segment of doc.segments) {
    if (dropped.has(segment.id)) continue;
    const a = merged.has(segment.a) ? intoId : segment.a;
    const b = merged.has(segment.b) ? intoId : segment.b;
    if (a === b) continue;
    const edge = a === segment.a && b === segment.b ? segment : { ...segment, a, b };
    projectedSegments.push(edge);
    affected.get(a)?.push(edge);
    affected.get(b)?.push(edge);
  }
  const projectedNodes = doc.nodes.flatMap((node) => {
    if (!merged.has(node.id)) return [node];
    if (node.id !== intoId) return [];
    const survivor = { ...node };
    if (peers.length > 1) survivor.kind = "junction";
    if (keepBoundary) survivor.protectionBoundary = true;
    else delete survivor.protectionBoundary;
    return [survivor];
  });
  for (const node of projectedNodes) {
    const edges = affected.get(node.id);
    if (node.kind !== "junction" || node.protectionBoundary || edges?.length !== 2) continue;
    const [a, b] = edges;
    if (!previouslyJoined(a!, b!)) seeds.add(a!.id);
  }

  const groups: { group: RouteProtectionMergeGroup; retained: string[] }[] = [];
  if (!seeds.size) return { groups, keepBoundary };

  const after = physicalRouteLookup({ ...doc, nodes: projectedNodes, segments: projectedSegments });
  const visited = new Set<string>();
  for (const seed of seeds) {
    if (visited.has(seed)) continue;
    const route = after(seed);
    const retained = route.map(({ id }) => id);
    for (const id of retained) visited.add(id);
    const source = route.flatMap((segment) => originals.get(segment.id) ?? [segment]);
    const stacks = new Map<string, readonly string[]>();
    for (const { protection = [] } of source) stacks.set(JSON.stringify(protection), [...protection]);
    if (stacks.size < 2) continue;
    const segmentIds = source.map(({ id }) => id).sort();
    groups.push({
      group: { id: JSON.stringify(segmentIds), segmentIds, stacks: [...stacks.values()] },
      retained,
    });
  }
  return { groups, keepBoundary };
}

export function routeProtectionMergeState(
  doc: HarnessDoc,
  ids: readonly string[],
  intoId: string,
): { groups: readonly RouteProtectionMergeGroup[] } | null {
  const groups = routeProtectionMergePlan(doc, ids, intoId)?.groups;
  return groups?.length ? { groups: groups.map(({ group }) => group) } : null;
}

export function hasRouteProtectionMergeConflict(
  doc: HarnessDoc,
  ids: readonly string[],
  intoId: string,
): boolean {
  return routeProtectionMergeState(doc, ids, intoId) !== null;
}

/** Validate every choice before the caller changes any nodes or segments. */
export function resolveRouteProtectionMerge(
  doc: HarnessDoc,
  ids: readonly string[],
  intoId: string,
  choices?: ReadonlyMap<string, readonly string[]>,
): { layers: ReadonlyMap<string, readonly string[]>; keepBoundary: boolean } | null {
  const plan = routeProtectionMergePlan(doc, ids, intoId);
  if (!plan || (choices?.size ?? 0) !== plan.groups.length) return null;
  const layers = new Map<string, readonly string[]>();
  for (const {
    group: { id, stacks },
    retained,
  } of plan.groups) {
    const choice = choices?.get(id);
    if (!choice || !knownLayers(doc, choice, stacks.flat())) return null;
    for (const segmentId of retained) layers.set(segmentId, choice);
  }
  return { layers, keepBoundary: plan.keepBoundary };
}

/** Apply an ordered stack to the entire chain. Returns whether the document changed. */
export function setRouteProtection(doc: HarnessDoc, segmentId: string, layers: readonly string[]): boolean {
  const segments = protectedRouteSegments(doc, segmentId);
  if (!segments.length) return false;
  const existing = segments.flatMap(({ protection }) => protection ?? []);
  if (!knownLayers(doc, layers, existing)) return false;

  let changed = false;
  for (const id of layers) {
    const kind = routeProtectionProduct(doc, id, true)?.kind;
    if (kind && captureComponentChoice(doc, id, kind)) changed = true;
  }
  for (const segment of segments) {
    if (sameLayers(segment.protection ?? [], layers)) continue;
    if (layers.length) segment.protection = [...layers];
    else delete segment.protection;
    changed = true;
  }
  return changed;
}
