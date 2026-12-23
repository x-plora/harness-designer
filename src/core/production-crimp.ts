import type { Translate } from "@/i18n";
import { SHARED_TERMINAL_COLUMNS } from "../../shared/production-table.mjs";
import {
  activeConnectorEndProtection,
  connectorEndCanGroup,
  connectorEndRangeWarning,
  connectorEndTargets,
  type ConnectorEndTarget,
} from "./connector-end-protection";
import { cell, findNode, nodeForTable, tableColumns, tableForNode } from "./doc";
import {
  equipmentDefinition,
  equipmentForNode,
  equipmentForWire,
  isCableEquipmentInstance,
} from "./equipment";
import { normalizeProductionSettings, productionColumns, productionIssue } from "./production-settings";
import { appendSharedTerminalRows } from "./production-table-groups";
import type {
  CrimpSetting,
  ProductionCell,
  ProductionReport,
  ProductionSharedTerminalGroup,
} from "./production-types";
import type { DocumentComponent, HarnessDoc, HNode, WireContact } from "./types";
import { terminalWireRange, terminalWireRangeContains } from "./terminal-range";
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
  /** Production setting key: stable physical group ID, or the legacy contact ID. */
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

/** A partial or conflicting saved group cannot be approved as a physical contact. */
export function validProductionTerminationGroup(
  doc: HarnessDoc,
  node: HNode,
  target: ConnectorEndTarget,
): boolean {
  if (!target.explicit) return true;
  const groups = node.endProtection?.groups ?? [];
  const group = groups.find(({ id }) => id === target.contactId);
  return (
    !!group &&
    connectorEndCanGroup(doc, node.id) &&
    group.contactIds.length === target.contactIds.length &&
    target.contactIds.every((id) => group.contactIds.includes(id)) &&
    group.contactIds.every((id) => groups.filter(({ contactIds }) => contactIds.includes(id)).length === 1) &&
    !doc.contacts?.some(({ id }) => id === group.id) &&
    doc.nodes.flatMap((entry) => entry.endProtection?.groups ?? []).filter(({ id }) => id === group.id)
      .length === 1
  );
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
  const terminal = activeConnectorEndProtection(doc, node).contacts.find(({ contactIds }) =>
    contactIds.includes(contact.id),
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
    const equipment = equipmentForWire(doc, end.id);
    return [
      end,
      doc.contacts?.find(({ id }) => id === end.peerId),
      wire?.type ?? "",
      equipment?.componentId ?? doc.production?.wireMaterials?.[end.id] ?? "",
      equipment
        ? equipmentDefinition(doc, equipment)
        : productionPart(doc, doc.production?.wireMaterials?.[end.id], "wire"),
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
  sharedRangeArea?: number;
  sharedTerminalLabel: string;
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

function evaluate(
  doc: HarnessDoc,
  contacts: WireContact[],
  wires: CrimpWireEnd[],
  endTarget: ConnectorEndTarget | undefined,
): CrimpEvaluation {
  const contact = contacts[0]!;
  const node = productionContactNode(doc, contact);
  const terminal = productionTerminal(doc, contact);
  const targetId = endTarget?.contactId ?? (contact.cavity ? contact.id : "");
  const settingId = endTarget?.explicit ? targetId : contact.id;
  const assignments = node?.endProtection?.contacts.filter(({ contactId }) => contactId === targetId) ?? [];
  const rawTerminal = assignments.find(({ terminalId }) => !!terminalId)?.terminalId;
  const setting = doc.production?.crimps?.[settingId];
  const label =
    endTarget?.explicit && node
      ? [node.name || node.id, endTarget.label].filter(Boolean).join(".")
      : contactLabel(contact);
  const memberLabels = contacts.map(({ cavity }) => cavity).filter(Boolean);
  const readableMembers = (
    memberLabels.length ? memberLabels : wires.map(({ label }) => label).filter(Boolean)
  ).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const sharedTerminalLabel = [
    node?.name || contact.owner || node?.id || contact.id,
    readableMembers.join(" + "),
  ]
    .filter(Boolean)
    .join(" · ");
  const problems: string[] = [];
  const target: CrimpTarget = {
    contactId: settingId,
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
    contacts.some((entry) => !contactDeclared(doc, node, entry)) ||
    !endTarget ||
    !validProductionTerminationGroup(doc, node, endTarget)
  ) {
    problems.push("crimpContact");
  }
  const sections = wires.map(({ section }) => parseSize(section, wireUnitOf(doc))?.area);
  if (wires.some((wire) => !validProductionWireEnd(doc, wire.contactId, wire))) {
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
    // Keep malformed descriptor ranges blocking; a valid range exceeded by
    // a shared crimp is diagnosed separately as a suitability warning.
    if (terminal && sections.every(positive)) {
      const range = terminalWireRange(terminal);
      if (!range || (wires.length === 1 && !terminalWireRangeContains(range, sections[0]!))) {
        problems.push("crimpRange");
      }
    }
  }

  const sharedRange = wires.length > 1 && endTarget ? connectorEndRangeWarning(doc, endTarget) : undefined;
  const housingId = node && tableForNode(doc, node.id)?.connectorTypeId;
  const normalized = normalizeProductionSettings({ crimps: { [settingId]: setting } })?.crimps?.[settingId];
  const basis = approvalBasis([
    endTarget?.explicit ? { groupId: settingId, contacts } : contact,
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
  return {
    target,
    basis,
    setting,
    problems: [...new Set(problems)],
    approvalProblem,
    sharedRangeArea: sharedRange?.area,
    sharedTerminalLabel,
  };
}

function evaluations(doc: HarnessDoc): CrimpEvaluation[] {
  const targets = new Map<string, ConnectorEndTarget>();
  for (const node of doc.nodes) {
    const equipment = equipmentForNode(doc, node.id);
    if (equipment && equipment.equipmentNodeId === node.id && isCableEquipmentInstance(equipment)) continue;
    for (const target of connectorEndTargets(doc, node.id)) {
      for (const id of target.contactIds) targets.set(id, target);
    }
  }
  const visited = new Set<ConnectorEndTarget>();
  return (doc.contacts ?? []).flatMap((contact) => {
    const node = productionContactNode(doc, contact);
    const nodeEquipment = node && equipmentForNode(doc, node.id);
    if (
      node &&
      nodeEquipment &&
      nodeEquipment.equipmentNodeId === node.id &&
      isCableEquipmentInstance(nodeEquipment)
    )
      return [];
    const target = targets.get(contact.id);
    if (!target?.explicit) {
      const wires = physicalContactWires(doc, contact.id);
      return wires.length ? [evaluate(doc, [contact], wires, target)] : [];
    }
    if (visited.has(target)) return [];
    visited.add(target);
    const contacts = (doc.contacts ?? [])
      .filter(({ id }) => target.contactIds.includes(id))
      .sort((a, b) => a.id.localeCompare(b.id, "en"));
    const wires = contacts.flatMap(({ id }) => physicalContactWires(doc, id));
    return wires.length ? [evaluate(doc, contacts, wires, target)] : [];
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
  const issues = records.flatMap(({ target, problems, approvalProblem, sharedRangeArea }) => {
    const selection = target.nodeId ? { type: "node" as const, id: target.nodeId } : undefined;
    const entries = [...problems, ...(approvalProblem ? [approvalProblem] : [])].map((code) =>
      productionIssue(t, code, target.label, selection),
    );
    if (sharedRangeArea !== undefined) {
      entries.push({
        code: "crimpSharedRange",
        message: t("production.issue.crimpSharedRange", {
          ref: target.label,
          area: String(Number(sharedRangeArea.toFixed(5))),
        }),
        ref: target.label,
        ...(selection ? { target: selection } : {}),
        blocking: false,
      });
    }
    return entries;
  });
  for (const id of Object.keys(doc.production?.crimps ?? {})) {
    if (!records.some(({ target }) => target.contactId === id))
      issues.push(productionIssue(t, "crimpMissingContact", id));
  }
  if (!doc.wires && doc.tables.some((table) => table.kind === "table"))
    issues.push(productionIssue(t, "crimpWiringUnknown"));

  const rows: ProductionCell[][] = [];
  const sharedTerminalGroups: ProductionSharedTerminalGroup[] = [];
  for (const { target, setting, sharedTerminalLabel } of records) {
    const memberRows = target.wires.map((wire) => [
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
    ]);
    appendSharedTerminalRows(
      rows,
      sharedTerminalGroups,
      columns,
      SHARED_TERMINAL_COLUMNS.crimp,
      memberRows,
      sharedTerminalLabel,
    );
  }
  return {
    id: "crimp",
    title,
    issues,
    tables: [
      {
        id: "crimp-contacts",
        title,
        columns,
        rows,
        ...(sharedTerminalGroups.length ? { sharedTerminalGroups } : {}),
        sharedTerminalColumnLabel: t("production.column.sharedTerminal"),
      },
    ],
  };
}
