import {
  activeConnectorEndProtection,
  END_BOOT_CATALOGUE,
  END_HEAT_SHRINK_CATALOGUE,
  END_INSULATOR_CATALOGUE,
  connectorTerminalChoices,
} from "./connector-end-protection";
import { normalizeProtectionSpecificationSettings } from "./doc";
import { JUNCTION_FITTING_CATALOGUE, junctionFittingProblems } from "./junction-fittings";
import { parseLengthMm } from "./length";
import { physicalRouteInfoLookup, ROUTE_PROTECTION_CATALOGUE } from "./protection";
import type { ProtectionRoute } from "./protection";
import type { HarnessDoc, ProtectionSpecificationSettings, Segment } from "./types";

const KINDS = [
  "conduit",
  "tape",
  "fitting",
  "terminal",
  "boot",
  "insulator",
  "heat-shrink",
  "unknown",
] as const;
export type ProtectionSpecificationKind = (typeof KINDS)[number];
export type ProtectionSpecificationStatus =
  | "missingLength"
  | "missingAllowance"
  | "missingTapeRate"
  | "estimated"
  | "unconfirmedLength"
  | "unknownPart"
  | "conflictingAssignment"
  | "staleAssignment";

interface Product {
  kind: ProtectionSpecificationKind;
  productId: string;
  partNumber?: string;
  /** Specific heat-shrink material, distinct from the scope-qualified product key. */
  heatShrinkProductId?: string;
  unit: "m" | "piece";
}

export interface ProtectionSpecificationRow extends Product {
  quantity: number | null;
  /** Subtotal of the contributions that can be calculated. */
  knownQuantity: number;
  statuses: readonly ProtectionSpecificationStatus[];
  missingSegmentIds?: readonly string[];
}

interface Tally {
  product: Product;
  knownQuantity: number;
  incomplete: boolean;
  statuses: Set<ProtectionSpecificationStatus>;
  missingSegments: Set<string>;
}

type AddContribution = (
  product: Product,
  amount: number | null,
  statuses?: readonly ProtectionSpecificationStatus[],
  missingSegments?: readonly string[],
) => void;

const routeProducts = new Map(ROUTE_PROTECTION_CATALOGUE.map((product) => [product.id, product]));
const fittingProducts = new Map(JUNCTION_FITTING_CATALOGUE.map((product) => [product.id, product]));
const endProducts = {
  boot: new Map(END_BOOT_CATALOGUE.map((product) => [product.id, product])),
  insulator: new Map(END_INSULATOR_CATALOGUE.map((product) => [product.id, product])),
};
const heatShrinkProducts = new Map(END_HEAT_SHRINK_CATALOGUE.map((product) => [product.id, product]));

interface LayerRuns {
  id: string;
  first: number;
  last: number;
  runs: Segment[][];
}

/** Match the n'th occurrence of a product with the same occurrence on the next segment. */
function* protectionPieces(route: ProtectionRoute): Generator<{ id: string; segments: Segment[] }> {
  const layers = new Map<string, LayerRuns>();
  for (const [index, segment] of route.segments.entries()) {
    const occurrences = new Map<string, number>();
    for (const id of segment.protection ?? []) {
      const occurrence = (occurrences.get(id) ?? 0) + 1;
      occurrences.set(id, occurrence);
      const key = JSON.stringify([id, occurrence]);
      const existing = layers.get(key);
      if (!existing) {
        layers.set(key, { id, first: index, last: index, runs: [[segment]] });
        continue;
      }
      if (existing.last === index - 1) existing.runs.at(-1)!.push(segment);
      else existing.runs.push([segment]);
      existing.last = index;
    }
  }
  for (const { id, first, last, runs } of layers.values()) {
    // The arbitrary start of a seamless ring is not a cut; a physical
    // junction, gap or explicitly recorded boundary still ends a piece.
    if (route.closed && first === 0 && last === route.segments.length - 1 && runs.length > 1) {
      runs[0]!.push(...runs.pop()!);
    }
    for (const segments of runs) yield { id, segments };
  }
}

function routeContributions(
  doc: HarnessDoc,
  settings: ProtectionSpecificationSettings | undefined,
  add: AddContribution,
): void {
  const lookup = physicalRouteInfoLookup(doc);
  const visited = new Set<string>();
  for (const segment of doc.segments) {
    if (!segment.protection?.length || visited.has(segment.id)) continue;
    const route = lookup(segment.id);
    if (!route) continue;
    for (const { id } of route.segments) visited.add(id);
    for (const { id, segments } of protectionPieces(route)) {
      const product = routeProducts.get(id);
      if (!product) {
        add({ kind: "unknown", productId: id, unit: "m" }, null, ["unknownPart"]);
        continue;
      }
      const statuses = new Set<ProtectionSpecificationStatus>();
      const missing: string[] = [];
      let totalMm = 0;
      for (const segment of segments) {
        const mm = parseLengthMm(segment.len);
        if (mm === null || !Number.isFinite(mm)) {
          statuses.add("missingLength");
          missing.push(segment.id);
          continue;
        }
        totalMm += mm;
        if (segment.lengthSource === "estimated") statuses.add("estimated");
        else if (segment.lengthSource !== "measured") statuses.add("unconfirmedLength");
      }
      let amount: number | null = null;
      if (product.kind === "conduit") {
        const allowance = settings?.conduitAllowanceMm;
        if (allowance === undefined) statuses.add("missingAllowance");
        else if (!missing.length) amount = (totalMm + allowance) / 1000;
      } else {
        const rate = settings?.tapeMetresPerMetre;
        if (rate === undefined) statuses.add("missingTapeRate");
        else if (!missing.length) amount = (totalMm / 1000) * rate;
      }
      if (amount !== null && !Number.isFinite(amount)) {
        amount = null;
        statuses.add("missingLength");
      }
      add(
        {
          kind: product.kind,
          productId: id,
          ...(product.partNumber ? { partNumber: product.partNumber } : {}),
          unit: "m",
        },
        amount,
        [...statuses],
        missing,
      );
    }
  }
}

function fittingContributions(doc: HarnessDoc, add: AddContribution): void {
  const problems = new Map<string, Set<string>>();
  for (const { nodeId, code } of junctionFittingProblems(doc)) {
    if (!problems.has(nodeId)) problems.set(nodeId, new Set());
    problems.get(nodeId)!.add(code);
  }
  for (const node of doc.nodes) {
    const productId = node.junctionProtection?.productId;
    if (!productId) continue;
    const codes = problems.get(node.id);
    const stale = codes?.has("topology") === true;
    const statuses: ProtectionSpecificationStatus[] = [];
    if (stale || ["staleOutlet", "incomplete", "noConduit", "nwMismatch"].some((code) => codes?.has(code))) {
      statuses.push("staleAssignment");
    }
    if (codes?.has("duplicate")) statuses.push("conflictingAssignment");
    const product = fittingProducts.get(productId);
    if (!product) {
      add({ kind: "unknown", productId, unit: "piece" }, null, [...statuses, "unknownPart"]);
    } else {
      add(
        {
          kind: "fitting",
          productId,
          ...(product.partNumber ? { partNumber: product.partNumber } : {}),
          unit: "piece",
        },
        stale ? 0 : 1,
        statuses,
      );
    }
  }
}

function assignedEndPart(
  kind: keyof typeof endProducts | "terminal",
  id: string | undefined,
  active: boolean,
  conflicting: boolean,
  add: AddContribution,
  doc: HarnessDoc,
): void {
  if (!id) return;
  const product =
    kind === "terminal"
      ? connectorTerminalChoices(doc).find((component) => component.id === id)
      : endProducts[kind].get(id);
  const statuses: ProtectionSpecificationStatus[] = [];
  if (conflicting) statuses.push("conflictingAssignment");
  if (!product) {
    add({ kind: "unknown", productId: id, unit: "piece" }, null, [...statuses, "unknownPart"]);
    return;
  }
  if (!active && !conflicting) statuses.push("staleAssignment");
  add(
    { kind, productId: id, ...(product.partNumber ? { partNumber: product.partNumber } : {}), unit: "piece" },
    conflicting ? null : active ? 1 : 0,
    statuses,
  );
}

function endContributions(doc: HarnessDoc, add: AddContribution): void {
  for (const node of doc.nodes) {
    const protection = node.endProtection;
    if (!protection) continue;
    const active = activeConnectorEndProtection(doc, node);
    assignedEndPart("boot", protection.bootId, !!active.boot, false, add, doc);
    const contacts = new Map(active.contacts.map((contact) => [contact.contactId, contact]));
    for (const contact of protection.contacts) {
      const current = contacts.get(contact.contactId);
      const conflicting = active.conflictingContactIds.has(contact.contactId);
      assignedEndPart("terminal", contact.terminalId, !!current?.terminal, conflicting, add, doc);
      assignedEndPart("insulator", contact.insulatorId, !!current?.insulator, conflicting, add, doc);
      if (!contact.heatShrink) continue;

      const { mode, productId: heatShrinkProductId } = contact.heatShrink;
      const selected = mode === "terminal" ? 1 : new Set(contact.heatShrink.wireIds).size;
      const live = current?.heatShrink;
      const amount = live?.mode === "terminal" ? 1 : (live?.wireIds.length ?? 0);
      const material = heatShrinkProductId ? heatShrinkProducts.get(heatShrinkProductId) : undefined;
      const unknownPart = !!heatShrinkProductId && !material;
      const statuses: ProtectionSpecificationStatus[] = [];
      if (conflicting) statuses.push("conflictingAssignment");
      if (unknownPart) statuses.push("unknownPart");
      else if (!conflicting && amount < selected) statuses.push("staleAssignment");
      add(
        {
          kind: "heat-shrink",
          productId: `${heatShrinkProductId ?? "heat-shrink"}:${mode === "terminal" ? "terminal" : "wire"}`,
          ...(heatShrinkProductId ? { heatShrinkProductId } : {}),
          ...(material?.partNumber ? { partNumber: material.partNumber } : {}),
          unit: "piece",
        },
        conflicting || unknownPart ? null : amount,
        statuses,
      );
    }
  }
}

/** The bill of materials is derived only from saved assignments and length measurements. */
export function buildProtectionSpecification(
  doc: HarnessDoc,
  settings: ProtectionSpecificationSettings | undefined = doc.protectionSpecification,
): readonly ProtectionSpecificationRow[] {
  const tallies = new Map<string, Tally>();
  const add: AddContribution = (product, amount, statuses = [], missing = []) => {
    const key = JSON.stringify([product.kind, product.productId, product.unit, product.heatShrinkProductId]);
    let tally = tallies.get(key);
    if (!tally) {
      tally = {
        product,
        knownQuantity: 0,
        incomplete: false,
        statuses: new Set(),
        missingSegments: new Set(),
      };
      tallies.set(key, tally);
    }
    if (amount === null) tally.incomplete = true;
    else {
      const total = tally.knownQuantity + amount;
      if (Number.isFinite(total)) tally.knownQuantity = total;
      else {
        tally.incomplete = true;
        tally.statuses.add("missingLength");
      }
    }
    for (const status of statuses) tally.statuses.add(status);
    for (const id of missing) tally.missingSegments.add(id);
  };
  routeContributions(doc, normalizeProtectionSpecificationSettings(settings), add);
  fittingContributions(doc, add);
  endContributions(doc, add);

  return [...tallies.values()]
    .map(({ product, incomplete, knownQuantity, statuses, missingSegments }) => ({
      ...product,
      quantity: incomplete ? null : knownQuantity,
      knownQuantity,
      statuses: [...statuses],
      ...(missingSegments.size ? { missingSegmentIds: [...missingSegments].sort() } : {}),
    }))
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.productId.localeCompare(b.productId));
}
