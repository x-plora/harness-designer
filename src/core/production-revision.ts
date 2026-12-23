import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  canonicalJson,
  hasRevisionRelease,
  revisionChecksumPayload,
  validReleaseMetadata,
  validRevisionId,
} from "../../shared/revision-checksum.mjs";
import type { Translate } from "@/i18n";
import { serializeDoc } from "./serialization";
import { cloneDoc, normalizeDoc } from "./doc";
import { documentConnectorTypes } from "./document-components";
import { productionColumns } from "./production-settings";
import type { ProductionCell, ProductionReport, RevisionRelease } from "./production-types";
import { DOC_VERSION, type HarnessDoc } from "./types";

export { hasRevisionRelease };

export class RevisionIntegrityError extends Error {
  constructor(message = "Invalid approved revision metadata or checksum") {
    super(message);
    this.name = "RevisionIntegrityError";
  }
}

function checksum(input: unknown): string {
  return bytesToHex(sha256(new TextEncoder().encode(revisionChecksumPayload(input))));
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Verify the raw saved JSON before normalization can repair or discard any of its data. */
export function verifyRevisionSnapshot(input: unknown): void {
  if (!hasRevisionRelease(input)) return;
  if (!record(input) || !validReleaseMetadata(input)) throw new RevisionIntegrityError();
  const raw = input as unknown as HarnessDoc;
  if (
    input.version !== DOC_VERSION ||
    !record(input.meta) ||
    ![
      input.nodes,
      input.segments,
      input.inlines,
      input.tables,
      input.contacts,
      input.wires,
      input.components,
    ].every(Array.isArray) ||
    Object.hasOwn(input, "connectorTypes")
  ) {
    throw new RevisionIntegrityError();
  }
  try {
    if (checksum(input) !== raw.revisionInfo?.release?.checksum) throw new RevisionIntegrityError();
    // Validate the document against the existing invariants without consulting the installed library.
    const normalized = normalizeDoc(input, true, true);
    normalized.components ??= [];
    if (canonicalJson(JSON.parse(serializeDoc(normalized))) !== canonicalJson(input)) {
      throw new RevisionIntegrityError("Approved revision violates document invariants");
    }
  } catch (error) {
    if (error instanceof RevisionIntegrityError) throw error;
    throw new RevisionIntegrityError("Malformed approved revision document");
  }
}

/** Load the checked payload exactly, reconstructing only the derived connector geometry adapter. */
export function loadRevisionSnapshot(input: unknown): HarnessDoc {
  verifyRevisionSnapshot(input);
  if (!hasRevisionRelease(input)) throw new RevisionIntegrityError();
  const doc = cloneDoc(input as HarnessDoc);
  const connectorTypes = documentConnectorTypes(doc.components ?? [], undefined);
  if (connectorTypes.length) doc.connectorTypes = connectorTypes;
  return doc;
}

/** A new approval identifies the complete drawing, including the saved component versions. */
export async function prepareReleaseSnapshot(
  doc: HarnessDoc,
  revision: string,
  author: string,
  locale: string,
): Promise<{ doc: HarnessDoc; text: string }> {
  if (hasRevisionRelease(doc)) throw new RevisionIntegrityError("This revision is already approved");
  const id = revision.trim();
  if (!validRevisionId(id) || id === doc.revisionInfo?.parentId) {
    throw new RevisionIntegrityError("Invalid revision number");
  }
  const snapshot = JSON.parse(serializeDoc(doc)) as HarnessDoc;
  snapshot.meta.revision = id;
  const release: RevisionRelease = {
    id,
    author: author.trim(),
    approvedAt: new Date().toISOString(),
    locale,
    checksum: "",
  };
  snapshot.revisionInfo = {
    projectId: doc.revisionInfo?.projectId ?? crypto.randomUUID(),
    ...(doc.revisionInfo?.parentId ? { parentId: doc.revisionInfo.parentId } : {}),
    release,
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(revisionChecksumPayload(snapshot)),
  );
  release.checksum = bytesToHex(new Uint8Array(digest));
  verifyRevisionSnapshot(snapshot);
  return { doc: snapshot, text: serializeDoc(snapshot) };
}

/** Start a new independent working drawing while preserving the previous revision and entity IDs. */
export function draftFromRevision(doc: HarnessDoc, revision: string): HarnessDoc {
  const saved = cloneDoc(doc);
  delete saved.connectorTypes;
  verifyRevisionSnapshot(saved);
  const released = saved.revisionInfo?.release;
  const id = revision.trim();
  if (!released || !validRevisionId(id) || id === released.id) {
    throw new RevisionIntegrityError("A new revision number is required");
  }
  saved.revisionInfo = { projectId: saved.revisionInfo!.projectId, parentId: released.id };
  saved.meta.revision = id;
  return saved;
}

type Entry = readonly [id: string, value: unknown];

function entityEntries(entities: readonly { id: string }[] | undefined): Entry[] {
  return (entities ?? []).map((entity) => [entity.id, entity]);
}

function componentEntries(doc: HarnessDoc): Entry[] {
  return (doc.components ?? []).map((component) => [
    JSON.stringify([component.type, component.id]),
    component,
  ]);
}

function drawingSettings(doc: HarnessDoc): Record<string, unknown> {
  const comparedElsewhere = new Set([
    "nodes",
    "segments",
    "inlines",
    "tables",
    "contacts",
    "wires",
    "components",
    "equipment",
    "connectorTypes",
    "meta",
    "production",
    "revisionInfo",
  ]);
  return Object.fromEntries(Object.entries(doc).filter(([field]) => !comparedElsewhere.has(field)));
}

function cellValue(value: unknown): ProductionCell {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  return canonicalJson(value);
}

/** Compare stable document identities, retaining the exact before/after values of each changed field. */
export function buildRevisionComparison(
  before: HarnessDoc,
  after: HarnessDoc,
  t: Translate,
): ProductionReport {
  const rows: ProductionCell[][] = [];
  function compare(entity: string, previous: readonly Entry[], current: readonly Entry[]): void {
    const old = new Map(previous);
    const next = new Map(current);
    const label = t(`production.comparison.${entity}`);
    for (const id of [...new Set([...old.keys(), ...next.keys()])].sort()) {
      const a = old.get(id);
      const b = next.get(id);
      if (!old.has(id) || !next.has(id)) {
        rows.push([
          label,
          id,
          "",
          t(`production.comparison.${old.has(id) ? "removed" : "added"}`),
          cellValue(a),
          cellValue(b),
        ]);
      } else if (record(a) && record(b)) {
        for (const field of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
          if (canonicalJson(a[field]) !== canonicalJson(b[field])) {
            rows.push([
              label,
              id,
              field,
              t("production.comparison.changed"),
              cellValue(a[field]),
              cellValue(b[field]),
            ]);
          }
        }
      } else if (canonicalJson(a) !== canonicalJson(b)) {
        rows.push([label, id, "", t("production.comparison.changed"), cellValue(a), cellValue(b)]);
      }
    }
  }
  compare("wire", entityEntries(before.wires), entityEntries(after.wires));
  compare("contact", entityEntries(before.contacts), entityEntries(after.contacts));
  compare("node", entityEntries(before.nodes), entityEntries(after.nodes));
  compare("segment", entityEntries(before.segments), entityEntries(after.segments));
  compare("table", entityEntries(before.tables), entityEntries(after.tables));
  compare("inline", entityEntries(before.inlines), entityEntries(after.inlines));
  compare("component", componentEntries(before), componentEntries(after));
  compare("equipment", entityEntries(before.equipment), entityEntries(after.equipment));
  compare(
    "wireMaterial",
    Object.entries(before.production?.wireMaterials ?? {}),
    Object.entries(after.production?.wireMaterials ?? {}),
  );
  compare(
    "material",
    entityEntries(before.production?.extraMaterials),
    entityEntries(after.production?.extraMaterials),
  );
  compare(
    "heatShrinkLength",
    Object.entries(before.production?.heatShrinkLengths ?? {}),
    Object.entries(after.production?.heatShrinkLengths ?? {}),
  );
  compare(
    "crimp",
    Object.entries(before.production?.crimps ?? {}),
    Object.entries(after.production?.crimps ?? {}),
  );
  compare(
    "assembly",
    Object.entries(before.production?.assemblies ?? {}),
    Object.entries(after.production?.assemblies ?? {}),
  );
  compare("labels", [["", before.production?.labels ?? {}]], [["", after.production?.labels ?? {}]]);
  compare("meta", [["", before.meta]], [["", after.meta]]);
  compare("drawing", [["", drawingSettings(before)]], [["", drawingSettings(after)]]);
  const title = `${t("production.report.comparison")} · ${before.meta.revision} → ${after.meta.revision}`;
  return {
    id: "comparison",
    title,
    issues: [],
    tables: [
      {
        id: "comparison",
        title,
        columns: productionColumns(t, ["entity", "id", "field", "change", "before", "after"]),
        rows,
      },
    ],
  };
}
