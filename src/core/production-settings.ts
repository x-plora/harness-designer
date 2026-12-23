import { LABEL_FIELDS } from "./production-types";
import type {
  AssemblyPart,
  CavityAssemblySetting,
  ConnectorAssemblySetting,
  CrimpSetting,
  LabelField,
  ProductionLabelSettings,
  ProductionMaterial,
  ProductionSettings,
  RevisionInfo,
  VacantCavity,
} from "./production-types";
import type { HarnessDoc, Selection } from "./types";
import type { ProductionColumn, ProductionIssue } from "./production-types";
import type { Translate } from "@/i18n";
import type { ConnectorEndTarget } from "./connector-end-protection";
import { isDangerousKey } from "./safe-keys";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
const nonnegative = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
const positive = (value: unknown): number | undefined => {
  const number = nonnegative(value);
  return number !== undefined && number > 0 ? number : undefined;
};

function normalizedMap<T>(
  value: unknown,
  normalize: (value: unknown) => T | undefined,
): Record<string, T> | undefined {
  if (!record(value)) return undefined;
  const entries = Object.entries(value).flatMap(([key, entry]) => {
    if (!key || isDangerousKey(key)) return [];
    const result = normalize(entry);
    return key && result !== undefined ? [[key, result] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function normalizeCrimp(value: unknown): CrimpSetting | undefined {
  if (!record(value)) return undefined;
  const result: CrimpSetting = {};
  if (value.method === "crimp" || value.method === "other") result.method = value.method;
  for (const key of ["description", "source", "tool", "die", "approvalBasis"] as const) {
    const normalized = text(value[key]);
    if (normalized !== undefined) result[key] = normalized;
  }
  for (const key of ["heightMm", "widthMm"] as const) {
    const normalized = positive(value[key]);
    if (normalized !== undefined) result[key] = normalized;
  }
  const maxWires = positive(value.maxWires);
  if (maxWires !== undefined && Number.isSafeInteger(maxWires)) result.maxWires = maxWires;
  const strip = normalizedMap(value.stripMm, nonnegative);
  if (strip) result.stripMm = strip;
  return result;
}

function normalizePart(value: unknown): AssemblyPart | undefined {
  if (!record(value)) return undefined;
  if (value.mode === "none" || value.mode === "included") return { mode: value.mode };
  const componentId = text(value.componentId);
  return value.mode === "part" && componentId ? { mode: "part", componentId } : undefined;
}

function normalizeVacant(value: unknown): VacantCavity | undefined {
  if (!record(value)) return undefined;
  if (value.mode === "open") return { mode: "open" };
  const componentId = text(value.componentId);
  return value.mode === "plug" && componentId ? { mode: "plug", componentId } : undefined;
}

function normalizeCavity(value: unknown): CavityAssemblySetting | undefined {
  if (!record(value)) return undefined;
  const seal = normalizePart(value.seal);
  const vacant = normalizeVacant(value.vacant);
  return { ...(seal ? { seal } : {}), ...(vacant ? { vacant } : {}) };
}

function normalizeAssembly(value: unknown): ConnectorAssemblySetting | undefined {
  if (!record(value)) return undefined;
  const result: ConnectorAssemblySetting = {};
  const cavities = normalizedMap(value.cavities, normalizeCavity);
  if (cavities) result.cavities = cavities;
  const secondaryLock = normalizePart(value.secondaryLock);
  if (secondaryLock) result.secondaryLock = secondaryLock;
  for (const key of ["instructions", "source", "approvalBasis"] as const) {
    const normalized = text(value[key]);
    if (normalized !== undefined) result[key] = normalized;
  }
  return result;
}

function normalizeMaterials(value: unknown): ProductionMaterial[] | undefined {
  if (value === undefined) return undefined;
  // An explicitly invalid additional material must remain visible and block the
  // release. Dropping it would change the intended bill of materials.
  if (!Array.isArray(value))
    return [{ id: "invalid-material-1", componentId: "", componentType: "", quantity: 0 }];
  const ids = new Set<string>();
  const materials: ProductionMaterial[] = [];
  const reserved = new Set(
    value.flatMap((entry: unknown) => (record(entry) && text(entry.id) ? [text(entry.id)!] : [])),
  );
  for (const [index, raw] of (value as unknown[]).entries()) {
    const entry = record(raw) ? raw : {};
    const originalId = text(entry.id);
    let id = originalId;
    if (!id || ids.has(id)) {
      id = `invalid-material-${index + 1}`;
      while (reserved.has(id) || ids.has(id)) id += "-row";
    }
    ids.add(id);
    const componentId = text(entry.componentId) ?? "";
    const componentType = text(entry.componentType) ?? "";
    const quantity = originalId === id && componentId && componentType ? (positive(entry.quantity) ?? 0) : 0;
    const notes = text(entry.notes);
    materials.push({ id, componentId, componentType, quantity, ...(notes ? { notes } : {}) });
  }
  return materials.length ? materials : undefined;
}

export const DEFAULT_LABEL_SETTINGS: Readonly<ProductionLabelSettings> = {
  paperWidthMm: 210,
  paperHeightMm: 297,
  widthMm: 50,
  heightMm: 14,
  marginMm: 10,
  gapMm: 2,
  fields: ["label", "id", "from", "to"],
};

export function labelSettings(doc: HarnessDoc): ProductionLabelSettings {
  return doc.production?.labels ?? { ...DEFAULT_LABEL_SETTINGS, fields: [...DEFAULT_LABEL_SETTINGS.fields] };
}

function normalizeLabels(value: unknown): ProductionLabelSettings | undefined {
  if (value === undefined) return undefined;
  const raw = record(value) ? value : {};
  // Keep an explicitly invalid setup invalid. A missing setting may use the
  // editor defaults, but a malformed saved setting must not become a valid release.
  const dimension = (key: string): number =>
    typeof raw[key] === "number" && Number.isFinite(raw[key]) ? raw[key] : 0;
  const paperWidthMm = dimension("paperWidthMm");
  const paperHeightMm = dimension("paperHeightMm");
  const widthMm = dimension("widthMm");
  const heightMm = dimension("heightMm");
  const marginMm = typeof raw.marginMm === "number" && Number.isFinite(raw.marginMm) ? raw.marginMm : -1;
  const gapMm = typeof raw.gapMm === "number" && Number.isFinite(raw.gapMm) ? raw.gapMm : -1;
  const fields = [
    ...new Set(
      (Array.isArray(raw.fields) ? raw.fields : []).filter((field): field is LabelField =>
        (LABEL_FIELDS as readonly unknown[]).includes(field),
      ),
    ),
  ];
  return { paperWidthMm, paperHeightMm, widthMm, heightMm, marginMm, gapMm, fields };
}

/** Keep stale references for the reports to diagnose; never guess missing engineering data. */
export function normalizeProductionSettings(value: unknown): ProductionSettings | undefined {
  if (!record(value)) return undefined;
  const result: ProductionSettings = {};
  const wireMaterials = normalizedMap(value.wireMaterials, text);
  const extraMaterials = normalizeMaterials(value.extraMaterials);
  const heatShrinkLengths = normalizedMap(value.heatShrinkLengths, (entry) => {
    if (!record(entry)) return undefined;
    const terminalMm = positive(entry.terminalMm);
    const wires = normalizedMap(entry.wires, positive);
    return { ...(terminalMm !== undefined ? { terminalMm } : {}), ...(wires ? { wires } : {}) };
  });
  const crimps = normalizedMap(value.crimps, normalizeCrimp);
  const assemblies = normalizedMap(value.assemblies, normalizeAssembly);
  const labels = normalizeLabels(value.labels);
  if (wireMaterials) result.wireMaterials = wireMaterials;
  if (extraMaterials) result.extraMaterials = extraMaterials;
  if (heatShrinkLengths) result.heatShrinkLengths = heatShrinkLengths;
  if (crimps) result.crimps = crimps;
  if (assemblies) result.assemblies = assemblies;
  if (labels) result.labels = labels;
  return Object.keys(result).length ? result : undefined;
}

export function productionSettings(doc: HarnessDoc): ProductionSettings {
  return (doc.production ??= {});
}

/** One confirmed grouping action in the end-protection editor's unsaved draft. */
export interface TerminationGroupChange {
  before: readonly ConnectorEndTarget[];
  after: readonly ConnectorEndTarget[];
  activeId: string;
}

/** Transfer the physical group's settings with the same assignment used by merge/split. */
export function reconcileTerminationProductionSettings(
  doc: HarnessDoc,
  nodeId: string,
  before: readonly ConnectorEndTarget[],
  after: readonly ConnectorEndTarget[],
  activeId?: string,
): void {
  const { crimps, heatShrinkLengths } = doc.production ?? {};
  if (!crimps && !heatShrinkLengths) return;
  const overlaps = (a: ConnectorEndTarget, b: ConnectorEndTarget): boolean =>
    a.contactIds.some((id) => b.contactIds.includes(id));
  const unchanged = (a: ConnectorEndTarget, b: ConnectorEndTarget): boolean =>
    a.contactId === b.contactId &&
    a.contactIds.length === b.contactIds.length &&
    a.contactIds.every((id) => b.contactIds.includes(id));
  const changed = before.filter(
    (old) =>
      !after.some((next) => unchanged(old, next)) &&
      (old.explicit || after.some((next) => next.explicit && overlaps(old, next))),
  );
  if (!changed.length) return;
  const crimpKey = (target: ConnectorEndTarget): string =>
    target.explicit ? target.contactId : (target.contactIds[0] ?? target.contactId);
  const lengthKey = (target: ConnectorEndTarget): string => JSON.stringify([nodeId, target.contactId]);
  const savedCrimps = new Map(changed.map((old) => [old, crimps?.[crimpKey(old)]]));
  const savedLengths = new Map(changed.map((old) => [old, heatShrinkLengths?.[lengthKey(old)]]));
  for (const old of changed) {
    if (crimps) delete crimps[crimpKey(old)];
    if (heatShrinkLengths) delete heatShrinkLengths[lengthKey(old)];
  }

  for (const next of after) {
    const sources = changed.filter((old) => overlaps(old, next));
    if (!sources.length) continue;
    const source =
      sources.find((old) => old.contactId === activeId) ??
      sources.find((old) => old.contactIds.includes(next.contactIds[0]!));
    const wireIds = new Set(next.wires.map(({ id }) => id));
    const crimp = source && savedCrimps.get(source);
    if (crimps && crimp && wireIds.size) {
      const settings = { ...crimp };
      delete settings.approvalBasis;
      delete settings.stripMm;
      const strip = Object.fromEntries(Object.entries(crimp.stripMm ?? {}).filter(([id]) => wireIds.has(id)));
      Object.defineProperty(crimps, crimpKey(next), {
        value: { ...settings, ...(Object.keys(strip).length ? { stripMm: strip } : {}) },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }

    const shrink = next.assignment?.heatShrink;
    if (!heatShrinkLengths || !shrink) continue;
    const matchingMaterial = (old: ConnectorEndTarget): boolean =>
      old.assignment?.heatShrink?.mode === shrink.mode &&
      old.assignment.heatShrink.productId === shrink.productId;
    const lengths = source && matchingMaterial(source) ? savedLengths.get(source) : undefined;
    if (shrink.mode === "terminal") {
      if (lengths?.terminalMm !== undefined)
        heatShrinkLengths[lengthKey(next)] = { terminalMm: lengths.terminalMm };
      continue;
    }
    const selected = new Set(shrink.wireIds.filter((id) => wireIds.has(id)));
    const cutLengths = Object.fromEntries(
      sources.filter(matchingMaterial).flatMap((old) => {
        const oldShrink = old.assignment?.heatShrink;
        const oldSelected = new Set(oldShrink?.mode === "wires" ? oldShrink.wireIds : []);
        return Object.entries(savedLengths.get(old)?.wires ?? {}).filter(
          ([id]) => selected.has(id) && oldSelected.has(id),
        );
      }),
    );
    if (Object.keys(cutLengths).length) heatShrinkLengths[lengthKey(next)] = { wires: cutLengths };
  }
}

export function normalizeRevisionInfo(value: unknown): RevisionInfo | undefined {
  if (!record(value)) return undefined;
  const projectId = text(value.projectId);
  if (!projectId) return undefined;
  const parentId = text(value.parentId);
  const result: RevisionInfo = { projectId, ...(parentId ? { parentId } : {}) };
  if (record(value.release)) {
    const { id, author, approvedAt, locale, checksum } = value.release;
    if ([id, author, approvedAt, locale, checksum].every((field) => typeof field === "string")) {
      result.release = { id, author, approvedAt, locale, checksum } as RevisionInfo["release"];
    }
  }
  return result;
}

export function productionColumns(t: Translate, ids: readonly string[]): ProductionColumn[] {
  return ids.map((id) => ({ id, label: t(`production.column.${id}`) }));
}

export function productionIssue(
  t: Translate,
  code: string,
  ref?: string,
  target?: Selection,
  blocking = true,
): ProductionIssue {
  return {
    code,
    message: t(`production.issue.${code}`, { ref: ref ?? "" }),
    ...(ref ? { ref } : {}),
    ...(target ? { target } : {}),
    blocking,
  };
}
