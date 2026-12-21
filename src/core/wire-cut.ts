import { parseLengthMm } from "./length";
import { equipmentForWire } from "./equipment";
import { routeWires } from "./routing";
import type { RoutedWire } from "./routing";
import type { HarnessDoc, PhysicalWire, Segment } from "./types";

export type CutStatus =
  "unknown" | "estimated" | "draft" | "approved" | "stale" | "invalid-route" | "factory";

export interface WireCut {
  routeLengthMm: number | null;
  cutLengthMm: number | null;
  approvedLengthMm?: number;
  status: CutStatus;
  /** Each unmeasured segment appears once even when the path traverses it repeatedly. */
  missing: string[];
  canApprove: boolean;
  basis?: string;
}

function roundUp(length: number, step: number | undefined): number {
  if (step === undefined) return length;
  const steps = length / step;
  const nearest = Math.round(steps);
  // Avoid adding a full step for a floating-point residue at an exact multiple.
  const count =
    Math.abs(steps - nearest) <= Number.EPSILON * Math.abs(steps) * 2 ? nearest : Math.ceil(steps);
  return Number.isSafeInteger(count) ? Math.max(1, count) * step : Number.NaN;
}

function calculateCut(
  route: RoutedWire,
  segments: ReadonlyMap<string, Segment>,
  wire: PhysicalWire | undefined,
): WireCut {
  const approval = wire?.cutApproval;
  const result: WireCut = {
    routeLengthMm: null,
    cutLengthMm: null,
    status: approval ? "stale" : "unknown",
    missing: [],
    canApprove: false,
  };
  if (approval) result.approvedLengthMm = approval.lengthMm;
  if (route.routeError || route.unreachable || route.jointed) {
    if (!approval) result.status = "invalid-route";
    return result;
  }
  if (!route.path.length) return result;

  const missing = new Set<string>();
  const passes: [id: string, a: string, b: string, lengthMm: number, source: string][] = [];
  let length = 0;
  let measured = true;
  let estimated = false;
  for (const id of route.path) {
    const segment = segments.get(id);
    if (!segment) {
      if (!approval) result.status = "invalid-route";
      return result;
    }
    const mm = parseLengthMm(segment.len);
    if (mm === null || !Number.isFinite(mm)) {
      missing.add(id);
      continue;
    }
    length += mm;
    measured &&= segment.lengthSource === "measured";
    estimated ||= segment.lengthSource === "estimated";
    passes.push([id, segment.a, segment.b, mm, segment.lengthSource ?? ""]);
  }
  result.missing = [...missing];
  if (missing.size || !Number.isFinite(length)) return result;
  result.routeLengthMm = length;

  const { startMm = 0, endMm = 0, extraMm = 0, roundUpMm } = wire?.cutSettings ?? {};
  const allowances = [startMm, endMm, extraMm];
  if (
    allowances.some((value) => !Number.isFinite(value) || value < 0) ||
    (roundUpMm !== undefined && (!Number.isFinite(roundUpMm) || roundUpMm <= 0))
  )
    return result;
  const cut = roundUp(length + startMm + endMm + extraMm, roundUpMm);
  if (!Number.isFinite(cut)) return result;
  result.cutLengthMm = cut;

  if (wire) {
    // The ordered passes include repeated segments. Including both endpoint
    // references and the manual choices distinguishes equal-length reroutes.
    result.basis = JSON.stringify([
      wire.from,
      wire.to,
      wire.fromTermination ?? "",
      wire.toTermination ?? "",
      passes,
      wire.manualRoute?.map(({ segmentId, direction }) => [segmentId, direction]) ?? null,
      allowances,
      roundUpMm ?? null,
    ]);
  }
  const currentApproval = measured && approval?.basis === result.basis && approval?.lengthMm === cut;
  result.canApprove = !!wire && measured && !currentApproval;
  result.status = currentApproval ? "approved" : approval ? "stale" : estimated ? "estimated" : "draft";
  return result;
}

/** Calculate the cut for one routed wire without changing the document. */
export function getWireCut(doc: HarnessDoc, route: RoutedWire): WireCut {
  const wire = doc.wires?.find(({ id }) => id === route.wire.id);
  if (wire && equipmentForWire(doc, wire.id)) {
    return {
      routeLengthMm: route.lengthMm,
      cutLengthMm: null,
      status: "factory",
      missing: [],
      canApprove: false,
    };
  }
  return calculateCut(route, new Map(doc.segments.map((segment) => [segment.id, segment])), wire);
}

/** Calculate the cut list for wires to be cut during harness manufacture. */
export function getWireCuts(doc: HarnessDoc, routes = routeWires(doc)): Map<string, WireCut> {
  const segments = new Map(doc.segments.map((segment) => [segment.id, segment]));
  const wires = new Map(doc.wires?.map((wire) => [wire.id, wire]));
  const cuts = new Map<string, WireCut>();
  for (const route of routes) {
    const id = route.wire.id;
    if (id && !equipmentForWire(doc, id)) cuts.set(id, calculateCut(route, segments, wires.get(id)));
  }
  return cuts;
}

/** Save the measured cut inside the caller's store transaction. */
export function approveWireCut(doc: HarnessDoc, id: string): boolean {
  const wire = doc.wires?.find((candidate) => candidate.id === id);
  if (!wire || equipmentForWire(doc, id)) return false;
  const [route] = routeWires({ ...doc, wires: [wire] });
  if (!route) return false;
  const cut = getWireCut(doc, route);
  if (!cut.canApprove || cut.cutLengthMm === null || cut.basis === undefined) return false;
  wire.cutApproval = { lengthMm: cut.cutLengthMm, basis: cut.basis };
  return true;
}
