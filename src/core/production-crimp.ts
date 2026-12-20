import type { Translate } from "@/i18n";
import { activeConnectorEndProtection, connectorEndTargets } from "./connector-end-protection";
import { cell, findNode, nodeForTable, tableColumns, tableForNode } from "./doc";
import { normalizeProductionSettings, productionColumns, productionIssue } from "./production-settings";
import type { CrimpSetting, ProductionReport } from "./production-types";
import type { DocumentComponent, HarnessDoc, HNode, WireContact } from "./types";
import { contactLabel } from "./wiring";
import { parseSize, unitLabel, wireUnitOf } from "./wiresize";

export interface CrimpWireEnd {
  contactId: string;
  id: string;
  label: string;
  color: string;
  section: string;
  destination: string;
  peerId: string;
  side: "from" | "to";
}

export interface CrimpTarget {
  contactId: string;
  label: string;
  nodeId?: string;
  terminalId?: string;
  terminalPartNumber?: string;
  wires: CrimpWireEnd[];
  confirmed: boolean;
}

export function productionContactNode(doc: HarnessDoc, contact: WireContact): HNode | undefined {
  if (contact.nodeId) return findNode(doc, contact.nodeId);
  if (contact.tableId) {
    const table = doc.tables.find(({ id }) => id === contact.tableId);
    return table && nodeForTable(doc, table);
  }
  const matches = doc.nodes.filter((node) => node.name === contact.owner);
  return matches.length === 1 ? matches[0] : undefined;
}

export function productionPart(
  doc: HarnessDoc,
  id: string | undefined,
  type: string,
): DocumentComponent | undefined {
  const part = doc.components?.find((part) => part.id === id && part.type === type);
  return part &&
    typeof part.partNumber === "string" &&
    part.partNumber.trim() &&
    (type === "wire" ? part.unit === "m" : part.unit === "piece")
    ? part
    : undefined;
}

export function partNumber(part: DocumentComponent | undefined): string {
  return typeof part?.partNumber === "string" ? part.partNumber : "";
}

export function physicalContactWires(doc: HarnessDoc, contactId: string): CrimpWireEnd[] {
  const contacts = new Map(doc.contacts?.map((contact) => [contact.id, contact]));
  const unit = wireUnitOf(doc);
  const ends: CrimpWireEnd[] = [];
  for (const wire of doc.wires ?? []) {
    const size = parseSize(wire.section, unit);
    const section = size ? `${size.figure} ${unitLabel(size.unit ?? unit)}` : wire.section;
    for (const side of ["from", "to"] as const) {
      if (wire[side] !== contactId) continue;
      const peerId = side === "from" ? wire.to : wire.from;
      const peer = contacts.get(peerId);
      ends.push({
        contactId,
        id: wire.id,
        label: wire.label,
        color: wire.color,
        section,
        destination: peer ? contactLabel(peer) : "",
        peerId,
        side,
      });
    }
  }
  return ends.sort((a, b) => a.id.localeCompare(b.id, "en") || a.side.localeCompare(b.side, "en"));
}

/** Resolve the same physical assignment as the board, then require its saved descriptor. */
export function productionTerminal(doc: HarnessDoc, contact: WireContact): DocumentComponent | undefined {
  const node = productionContactNode(doc, contact);
  if (!node) return undefined;
  const targetId = contact.cavity ? contact.id : "";
  const terminal = activeConnectorEndProtection(doc, node).contacts.find(
    ({ contactId }) => contactId === targetId,
  )?.terminal;
  return productionPart(doc, terminal?.id, "terminal");
}

/** Equality must survive saving and loading the same JSON with a different object key order. */
export function approvalBasis(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b, "en")))
      : item,
  );
}

export function wireEndsBasis(doc: HarnessDoc, wires: readonly CrimpWireEnd[]): unknown[] {
  return wires.map((end) => {
    const wire = doc.wires?.find(({ id }) => id === end.id);
    return [
      end,
      doc.contacts?.find(({ id }) => id === end.peerId),
      wire?.type ?? "",
      doc.production?.wireMaterials?.[end.id] ?? "",
      productionPart(doc, doc.production?.wireMaterials?.[end.id], "wire"),
    ];
  });
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function filled(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function validProductionWireEnd(doc: HarnessDoc, contactId: string, wire: CrimpWireEnd): boolean {
  const peer = doc.contacts?.find(({ id }) => id === wire.peerId);
  return (
    wire.peerId !== contactId &&
    !!peer &&
    productionContactNode(doc, peer)?.kind === "connector" &&
    filled(wire.destination) &&
    filled(wire.color) &&
    positive(parseSize(wire.section, wireUnitOf(doc))?.area)
  );
}

interface CrimpEvaluation {
  target: CrimpTarget;
  basis: string;
  problems: string[];
  setting?: CrimpSetting;
  approvalProblem?: string;
}

function contactDeclared(doc: HarnessDoc, node: HNode, contact: WireContact): boolean {
  const table = tableForNode(doc, node.id);
  if (!contact.cavity) return !table?.connectorTypeId;
  if (table?.connectorTypeId) {
    const definition = doc.connectorTypes?.find(({ id }) => id === table.connectorTypeId);
    return !contact.unconfirmed && !!definition?.pins.includes(contact.cavity);
  }
  const column = table && tableColumns(table).cavity;
  return !!table && table.rows.some((row) => cell(row, column) === contact.cavity);
}

function terminalRangeValid(terminal: DocumentComponent, sections: number[]): boolean {
  const properties = terminal.properties as Record<string, unknown> | undefined;
  if (!properties) return true;
  const { wireSectionMinMm2: min, wireSectionMaxMm2: max, wireSectionMm2: exact } = properties;
  // A range limits the combined section entering the barrel. It does not certify
  // a multi-wire configuration; that still needs a specific technology approval.
  const area = sections.reduce((total, section) => total + section, 0);
  return (
    (min === undefined || (positive(min) && area >= min - 1e-9)) &&
    (max === undefined || (positive(max) && area <= max + 1e-9)) &&
    (exact === undefined || (positive(exact) && Math.abs(area - exact) <= 1e-9))
  );
}

function evaluate(doc: HarnessDoc, contact: WireContact, wires: CrimpWireEnd[]): CrimpEvaluation {
  const node = productionContactNode(doc, contact);
  const terminal = productionTerminal(doc, contact);
  const targetId = contact.cavity ? contact.id : "";
  const assignments = node?.endProtection?.contacts.filter(({ contactId }) => contactId === targetId) ?? [];
  const rawTerminal = assignments.find(({ terminalId }) => !!terminalId)?.terminalId;
  const setting = doc.production?.crimps?.[contact.id];
  const label = contactLabel(contact);
  const problems: string[] = [];
  const target: CrimpTarget = {
    contactId: contact.id,
    label,
    nodeId: node?.id,
    terminalId: rawTerminal,
    terminalPartNumber: partNumber(terminal),
    wires,
    confirmed: false,
  };

  if (
    !node ||
    node.kind !== "connector" ||
    !contactDeclared(doc, node, contact) ||
    !connectorEndTargets(doc, node.id).some(({ contactId }) => contactId === targetId)
  ) {
    problems.push("crimpContact");
  }
  const sections = wires.map(({ section }) => parseSize(section, wireUnitOf(doc))?.area);
  if (wires.some((wire) => !validProductionWireEnd(doc, contact.id, wire))) {
    problems.push("crimpWire");
  }
  if ((rawTerminal && !terminal) || assignments.length > 1) problems.push("crimpTerminal");
  if ((setting?.method !== "crimp" && setting?.method !== "other") || !filled(setting.source)) {
    problems.push("crimpMethod");
  }
  if (setting?.method === "other") {
    if (!filled(setting.description)) problems.push("crimpMethod");
    if (!terminal && node && node.style !== "splice" && node.style !== "none") {
      problems.push("crimpTerminal");
    }
  } else if (setting?.method === "crimp") {
    if (!terminal) problems.push("crimpTerminal");
    if (
      !filled(setting.tool) ||
      !filled(setting.die) ||
      !positive(setting.heightMm) ||
      !positive(setting.widthMm) ||
      !positive(setting.maxWires) ||
      !Number.isSafeInteger(setting.maxWires)
    ) {
      problems.push("crimpParameters");
    }
    if (positive(setting.maxWires) && wires.length > setting.maxWires) {
      problems.push("crimpCapacity");
    }
    if (wires.some(({ id }) => !nonnegative(setting.stripMm?.[id]))) problems.push("crimpStrip");
    const wireIds = new Set(wires.map(({ id }) => id));
    if (Object.keys(setting.stripMm ?? {}).some((id) => !wireIds.has(id))) problems.push("crimpStaleStrip");
    if (terminal && sections.every(positive) && !terminalRangeValid(terminal, sections)) {
      problems.push("crimpRange");
    }
  }

  const housingId = node && tableForNode(doc, node.id)?.connectorTypeId;
  const normalized = normalizeProductionSettings({ crimps: { [contact.id]: setting } })?.crimps?.[contact.id];
  const basis = approvalBasis([
    contact,
    node && { id: node.id, name: node.name, style: node.style },
    housingId,
    productionPart(doc, housingId, "connector"),
    terminal,
    wireEndsBasis(doc, wires),
    normalized && { ...normalized, approvalBasis: undefined },
  ]);
  target.confirmed = !problems.length && setting?.approvalBasis === basis;
  const approvalProblem = target.confirmed
    ? undefined
    : setting?.approvalBasis
      ? "crimpStale"
      : wires.length > 1
        ? "crimpMultiWire"
        : "crimpUnconfirmed";
  return { target, basis, setting, problems: [...new Set(problems)], approvalProblem };
}

function evaluations(doc: HarnessDoc): CrimpEvaluation[] {
  return (doc.contacts ?? []).flatMap((contact) => {
    const wires = physicalContactWires(doc, contact.id);
    return wires.length ? [evaluate(doc, contact, wires)] : [];
  });
}

/** One group per actual physical contact, never by display label or by table row. */
export function crimpTargets(doc: HarnessDoc): CrimpTarget[] {
  return evaluations(doc).map(({ target }) => target);
}

export function confirmCrimp(doc: HarnessDoc, contactId: string): boolean {
  const result = evaluations(doc).find(({ target }) => target.contactId === contactId);
  if (!result?.setting || result.problems.length || result.target.confirmed) return false;
  result.setting.approvalBasis = result.basis;
  return true;
}

export function buildCrimpReport(doc: HarnessDoc, t: Translate): ProductionReport {
  const records = evaluations(doc);
  const title = t("production.crimp");
  const columns = productionColumns(t, [
    "contact",
    "contactId",
    "terminal",
    "wireId",
    "wireLabel",
    "destination",
    "color",
    "section",
    "method",
    "description",
    "stripMm",
    "tool",
    "die",
    "heightMm",
    "widthMm",
    "maxWires",
    "source",
    "status",
  ]);
  const issues = records.flatMap(({ target, problems, approvalProblem }) =>
    [...problems, ...(approvalProblem ? [approvalProblem] : [])].map((code) =>
      productionIssue(t, code, target.label, target.nodeId ? { type: "node", id: target.nodeId } : undefined),
    ),
  );
  for (const id of Object.keys(doc.production?.crimps ?? {})) {
    if (!records.some(({ target }) => target.contactId === id))
      issues.push(productionIssue(t, "crimpMissingContact", id));
  }
  if (!doc.wires && doc.tables.some((table) => table.kind === "table"))
    issues.push(productionIssue(t, "crimpWiringUnknown"));

  return {
    id: "crimp",
    title,
    issues,
    tables: [
      {
        id: "crimp-contacts",
        title,
        columns,
        rows: records.flatMap(({ target, setting }) =>
          target.wires.map((wire) => [
            target.label,
            target.contactId,
            target.terminalPartNumber || null,
            wire.id,
            wire.label,
            wire.destination,
            wire.color,
            wire.section,
            setting?.method ? t(`production.method.${setting.method}`) : null,
            setting?.description ?? null,
            setting?.stripMm?.[wire.id] ?? null,
            setting?.tool ?? null,
            setting?.die ?? null,
            setting?.heightMm ?? null,
            setting?.widthMm ?? null,
            setting?.maxWires ?? null,
            setting?.source ?? null,
            t(target.confirmed ? "production.status.approved" : "production.status.draft"),
          ]),
        ),
      },
    ],
  };
}
