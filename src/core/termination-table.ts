import { activeConnectorEndProtection, connectorEndTargets } from "./connector-end-protection";
import type {
  ActiveEndContactProtection,
  ConnectorEndTarget,
  ConnectorEndWire,
} from "./connector-end-protection";
import { assignedComponentLabel } from "./document-components";
import { cell, isCavityTable, nodeForTable, NOT_CONNECTED_RE, resolveDest, tableColumns } from "./doc";
import { wireColorKey } from "./colors";
import { labelColumn } from "./wiring";
import { columnUnit, sameSize, wireUnitOf } from "./wiresize";
import type { HarnessDoc, PhysicalWire, Table } from "./types";
import type { Translate } from "@/i18n";

/** Source-row identities survive the display-only grouping of physical terminations. */
export interface TerminationRow {
  row: number;
  cavity: string;
  contactId?: string;
  wireId?: string;
  side?: "from" | "to";
  termination: string;
  /** 0 continues the preceding merged cell; a positive value starts a cell. */
  cavitySpan: number;
  terminationSpan: number;
}

export interface TerminationTableRows {
  rows: TerminationRow[];
  /** Per-source-row designations for consumers that need the individual wire. */
  terminations: ReadonlyMap<number, string>;
}

interface ConnectorEndRowBinding {
  contactId: string;
  groupId: string;
  wireId?: string;
  side?: "from" | "to";
}

/** Natural ordering for contact designations, with unlabelled rows last. */
export function compareContactLabels(a: string, b: string): number {
  const first = a.trim();
  const second = b.trim();
  if (!first || !second) return Number(!first) - Number(!second);
  return first.localeCompare(second, "en", { numeric: true, sensitivity: "base" });
}

const wireEndKey = ({ id, side }: ConnectorEndWire): string => JSON.stringify([id, side]);

/** Match canonical wire ends by precise destination and the data supplied by the row. */
function matchesWireRow(
  doc: HarnessDoc,
  table: Table,
  row: string[],
  end: ConnectorEndWire,
  wire: PhysicalWire,
): boolean {
  const cols = tableColumns(table);
  const raw = cell(row, cols.dest);
  if (!raw || NOT_CONNECTED_RE.test(raw)) return false;
  const dest = resolveDest(row, cols);
  const destination = dest ? `${dest.connector}.${dest.cavity}` : raw;
  if (destination !== end.destination && !(end.side === "from" && !dest && raw === wire.toDisplay))
    return false;
  const color = cell(row, cols.color);
  if (color && (wireColorKey(color) ?? color) !== (wireColorKey(wire.color) ?? wire.color)) return false;
  const unit = wireUnitOf(doc);
  const section = cell(row, cols.section);
  if (section && !sameSize(section, columnUnit(table.head?.[cols.section ?? -1], unit), wire.section, unit))
    return false;
  const supplied = [
    [cell(row, labelColumn(table.head)), wire.label],
    [cell(row, cols.func), wire.func],
    [cell(row, cols.type), wire.type],
  ];
  return supplied.every(([written, actual]) => !written || written === actual);
}

/**
 * Source rows have priority. Canonical-only wires can also be identified by
 * their exact local contact, destination and supplied details. Never assign
 * the same end to two inferred rows or choose one of equivalent candidates.
 */
function bindRows(
  doc: HarnessDoc,
  table: Table,
  targets: readonly ConnectorEndTarget[],
): ReadonlyMap<number, ConnectorEndRowBinding> {
  const byContact = new Map(
    targets.flatMap((target) => target.contactIds.map((id) => [id, target] as const)),
  );
  const contacts = new Map(
    (doc.contacts ?? []).filter(({ id }) => byContact.has(id)).map((contact) => [contact.cavity, contact]),
  );
  const wires = new Map((doc.wires ?? []).map((wire) => [wire.id, wire]));
  const { cavity } = tableColumns(table);
  const bindings = new Map<number, ConnectorEndRowBinding>();
  const claimed = new Set<string>();
  const inferred = new Map<number, ConnectorEndWire[]>();
  const select = (row: number, end: ConnectorEndWire): void => {
    const binding = bindings.get(row)!;
    binding.wireId = end.id;
    binding.side = end.side;
    claimed.add(wireEndKey(end));
  };
  for (const [row, values] of table.rows.entries()) {
    const contact = contacts.get(cell(values, cavity));
    const target = contact && byContact.get(contact.id);
    if (!contact || !target) continue;
    bindings.set(row, { contactId: contact.id, groupId: target.contactId });
    const ends = target.wires.filter((end) => end.contactId === contact.id);
    const sources = ends.filter((end) =>
      wires.get(end.id)?.sources?.some((source) => source.tableId === table.id && source.row === row),
    );
    if (sources.length) {
      // Conflicting source declarations remain ambiguous and cannot be
      // reassigned as canonical-only candidates elsewhere in the table.
      for (const end of sources) claimed.add(wireEndKey(end));
      if (sources.length === 1) select(row, sources[0]!);
    } else {
      inferred.set(
        row,
        ends.filter((end) => {
          const wire = wires.get(end.id);
          return wire && matchesWireRow(doc, table, values, end, wire);
        }),
      );
    }
  }
  // Resolve only forced one-to-one matches. A duplicate singleton on two
  // different rows is ambiguous and stays unbound.
  let changed = true;
  while (changed) {
    changed = false;
    const singletonRows = new Map<string, { row: number; end: ConnectorEndWire }[]>();
    for (const [row, ends] of inferred) {
      const available = ends.filter((end) => !claimed.has(wireEndKey(end)));
      if (available.length !== 1) continue;
      const end = available[0]!;
      const key = wireEndKey(end);
      const matches = singletonRows.get(key) ?? [];
      matches.push({ row, end });
      singletonRows.set(key, matches);
    }
    for (const matches of singletonRows.values()) {
      if (matches.length !== 1) continue;
      const { row, end } = matches[0]!;
      select(row, end);
      inferred.delete(row);
      changed = true;
    }
  }
  return bindings;
}

export function connectorEndRowBindings(
  doc: HarnessDoc,
  table: Table,
): ReadonlyMap<number, ConnectorEndRowBinding> {
  const node = isCavityTable(table) ? nodeForTable(doc, table) : undefined;
  return node ? bindRows(doc, table, connectorEndTargets(doc, node.id)) : new Map();
}

function sleeveLabel(
  doc: HarnessDoc,
  shrink: NonNullable<ActiveEndContactProtection["heatShrink"]>,
  t: Translate,
): string {
  return (
    assignedComponentLabel(doc, shrink.productId ?? "heat-shrink", "heat-shrink", "shortName") ??
    shrink.productId ??
    t("connectorEnd.heatShrink")
  );
}

function designation(
  doc: HarnessDoc,
  stored: string,
  protection: ActiveEndContactProtection | undefined,
  wireId: string | undefined,
  t: Translate,
): string {
  if (!protection) return stored;
  const { terminal, insulator, heatShrink } = protection;
  const parts = [stored.trim() ? stored : (terminal?.name ?? terminal?.id ?? "")];
  if (insulator)
    parts.push(
      assignedComponentLabel(doc, insulator.id, "insulator", "shortName") ??
        (insulator.partNumber || insulator.terminalId),
    );
  if (
    heatShrink &&
    (heatShrink.mode === "terminal" || (wireId !== undefined && heatShrink.wireIds.includes(wireId)))
  )
    parts.push(sleeveLabel(doc, heatShrink, t));
  return parts.filter(Boolean).join(" + ");
}

/** The shared termination cell also identifies the wires carrying individual sleeves. */
function sharedDesignation(
  doc: HarnessDoc,
  table: Table,
  members: readonly TerminationRow[],
  target: ConnectorEndTarget,
  protection: ActiveEndContactProtection | undefined,
  t: Translate,
): string {
  const { termination } = tableColumns(table);
  const labels = new Set(
    members.map(({ row }) => designation(doc, cell(table.rows[row], termination), protection, undefined, t)),
  );
  const parts = [...labels].filter(Boolean);
  const shrink = protection?.heatShrink;
  if (shrink?.mode === "wires") {
    const selected = target.wires.filter(({ id }) => shrink.wireIds.includes(id));
    if (selected.length) {
      const wireLabels = selected.map(
        ({ id, label, contactId }) =>
          label ||
          members.find((member) => member.wireId === id)?.cavity ||
          doc.contacts?.find((contact) => contact.id === contactId)?.cavity ||
          id,
      );
      parts.push(`${sleeveLabel(doc, shrink, t)} (${wireLabels.join(", ")})`);
    }
  }
  return parts.join(" + ");
}

/**
 * Sort contacts by their natural designation, keeping each physical termination
 * together. Rows sharing a contact retain their source order. The document and
 * its source-row numbering are unchanged.
 */
export function projectTerminationTable(doc: HarnessDoc, table: Table, t: Translate): TerminationTableRows {
  const cavityTable = isCavityTable(table);
  const node = cavityTable ? nodeForTable(doc, table) : undefined;
  const { cavity, termination } = tableColumns(table);
  const targets = node ? connectorEndTargets(doc, node.id) : [];
  const protections = node ? activeConnectorEndProtection(doc, node).contacts : [];
  const active = new Map(protections.map((protection) => [protection.contactId, protection]));
  const byGroup = new Map(targets.map((target) => [target.contactId, target]));
  const bindings = bindRows(doc, table, targets);
  const perRow = new Map<number, string>();
  const groups = new Map<string, TerminationRow[]>();
  const rows = table.rows.map((values, row): TerminationRow => {
    const label = cell(values, cavity);
    const binding = bindings.get(row);
    const wireId = binding?.wireId;
    const target = binding && (label || wireId) ? byGroup.get(binding.groupId) : undefined;
    const stored = cell(values, termination);
    const display = designation(doc, stored, target && active.get(target.contactId), wireId, t);
    if (display && display !== stored) perRow.set(row, display);
    const item: TerminationRow = {
      row,
      cavity: label,
      contactId: label || target ? binding?.contactId : undefined,
      wireId,
      side: binding?.side,
      termination: display,
      cavitySpan: 1,
      terminationSpan: 1,
    };
    if (target) {
      const members = groups.get(target.contactId);
      if (members) members.push(item);
      else groups.set(target.contactId, [item]);
    }
    return item;
  });
  const blocks: TerminationRow[][] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const binding = bindings.get(row.row);
    const target = binding && row.contactId ? byGroup.get(binding.groupId) : undefined;
    const members = target && groups.get(target.contactId);
    if (!target || !members || members.length < 2) {
      blocks.push([row]);
      continue;
    }
    if (seen.has(target.contactId)) continue;
    seen.add(target.contactId);
    // Keep distinct W-labelled contacts visible, and share only their termination.
    const contactRows = new Map<string, TerminationRow[]>();
    for (const member of members) {
      const sameContact = contactRows.get(member.cavity);
      if (sameContact) sameContact.push(member);
      else contactRows.set(member.cavity, [member]);
    }
    const groupRows = [...contactRows.values()]
      .sort((a, b) => compareContactLabels(a[0]!.cavity, b[0]!.cavity))
      .flat();
    for (const sameContact of contactRows.values()) {
      sameContact[0]!.cavitySpan = sameContact.length;
      for (const member of sameContact.slice(1)) member.cavitySpan = 0;
    }
    groupRows[0]!.terminationSpan = groupRows.length;
    groupRows[0]!.termination = sharedDesignation(
      doc,
      table,
      groupRows,
      target,
      active.get(target.contactId),
      t,
    );
    for (const member of groupRows.slice(1)) member.terminationSpan = 0;
    blocks.push(groupRows);
  }
  if (cavityTable) blocks.sort((a, b) => compareContactLabels(a[0]!.cavity, b[0]!.cavity));
  return { rows: blocks.flat(), terminations: perRow };
}
