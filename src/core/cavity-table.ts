import { activeConnectorEndProtection } from "./connector-end-protection";
import { componentUses } from "./catalog";
import { cavityTables, cell, isCavityTable, nodeForTable, resolveDest, tableColumns, writeDest } from "./doc";
import type { CavityTable } from "./doc";
import type { HarnessDoc, PhysicalWire, Table, WireContact, WireUnit } from "./types";
import { contactLabel, labelColumn } from "./wiring";
import { columnUnit, headingUnit, sameSize, unitLabel, wireUnitOf } from "./wiresize";
import { wireColorKey } from "./colors";
import type { MessageKey, Translate } from "@/i18n";

/** Stable column IDs in the standard cavity-table order. */
const STANDARD_HEAD = [
  "cavity",
  "marking",
  "color",
  "section",
  "wire-type",
  "termination",
  "dest",
  "pin",
  "function",
  "notes",
] as const;

export const cavityHeadings = (unit?: WireUnit): string[] =>
  STANDARD_HEAD.map((heading) => (heading === "section" && unit ? `section:${unit}` : heading));

const LABEL_KEYS: Record<(typeof STANDARD_HEAD)[number] | "section:mm2" | "section:awg", MessageKey> = {
  cavity: "table.head.cavity",
  marking: "table.head.marking",
  color: "table.head.color",
  section: "table.head.section",
  "section:mm2": "table.head.section",
  "section:awg": "table.head.section",
  "wire-type": "table.head.type",
  termination: "table.head.termination",
  dest: "table.head.dest",
  pin: "table.head.pin",
  function: "table.head.function",
  notes: "table.head.notes",
};

/** The first notes column, in the same legacy formats accepted on load and import. */
export function notesColumn(table: Table): number | undefined {
  const index = table.head?.findIndex((heading) => /^(notes?|nota|примечани[ея])$/i.test(heading.trim()));
  return index === -1 ? undefined : index;
}

/** Match the same legacy column roles used by wiring, plus the note column. */
function columnIndices(table: Table): (number | undefined)[] {
  const { cavity, color, section, type, termination, dest, destPin, func } = tableColumns(table);
  return [
    cavity,
    labelColumn(table.head),
    color,
    section,
    type,
    termination,
    dest,
    destPin,
    func,
    notesColumn(table),
  ];
}

/** Extra columns keep their literal headings, even when they repeat a role. */
export function isStandardCavityHeading(table: Table, col: number): boolean {
  const heading = table.head?.[col];
  if (!heading || !Object.hasOwn(LABEL_KEYS, heading) || !isCavityTable(table)) return false;
  const role = heading.startsWith("section:") ? "section" : heading;
  const index = STANDARD_HEAD.findIndex((key) => key === role);
  return columnIndices(table)[index] === col;
}

export function tableHeadingLabel(table: Table, col: number, t: Translate): string {
  const heading = table.head?.[col] ?? "";
  if (!isStandardCavityHeading(table, col)) return heading;
  const label = t(LABEL_KEYS[heading as keyof typeof LABEL_KEYS]);
  const unit = heading.startsWith("section:") ? headingUnit(heading) : undefined;
  return unit ? `${label} (${unitLabel(unit)})` : label;
}

/** Reorder the columns without moving rows or changing any wire or contact ID. */
export function standardizeCavityTable(table: Table): void {
  if (!table.head || !isCavityTable(table)) return;
  const head = table.head;
  const oldCols = tableColumns(table);
  const indices = columnIndices(table);
  const known = new Set(indices);
  const width = Math.max(head.length, ...table.rows.map((row) => row.length));
  const extra = Array.from({ length: width }, (_, index) => index).filter((index) => !known.has(index));
  const unit = headingUnit(oldCols.section === undefined ? undefined : head[oldCols.section]);
  const headings = [...cavityHeadings(unit), ...extra.map((index) => head[index] ?? "")];
  const newCols = tableColumns({ ...table, head: headings });

  table.head = headings;
  table.rows = table.rows.map((row) => {
    const reordered = [
      ...indices.map((index) => (index === undefined ? "" : (row[index] ?? ""))),
      ...extra.map((index) => row[index] ?? ""),
    ];
    // A legacy combined destination is split only if there is no separate pin
    // value. Keep explicit pin text and unresolved destinations exactly as typed.
    if (oldCols.destPin === undefined || !row[oldCols.destPin]) {
      const destination = resolveDest(row, oldCols);
      if (destination) writeDest(reordered, newCols, destination);
    }
    return reordered;
  });
}

export function standardizeCavityTables(doc: HarnessDoc): void {
  for (const table of doc.tables) standardizeCavityTable(table);
}

export type ContactRowWireDetails = Pick<PhysicalWire, "label" | "color" | "section" | "func" | "type">;

function localContact(doc: HarnessDoc, ct: CavityTable, cavity: string): WireContact | undefined {
  const contacts = (doc.contacts ?? []).filter(
    (contact) =>
      contact.owner === ct.owner &&
      contact.cavity === cavity &&
      (!contact.tableId || contact.tableId === ct.table.id),
  );
  return contacts.length === 1 ? contacts[0] : undefined;
}

function contactRows(ct: CavityTable, cavity: string): number[] {
  return ct.table.rows.flatMap((row, index) => (cell(row, ct.cols.cavity) === cavity ? [index] : []));
}

function claimedRows(doc: HarnessDoc, ct: CavityTable, exceptWireId?: string): Set<number> {
  return new Set(
    (doc.wires ?? [])
      .filter(({ id }) => id !== exceptWireId)
      .flatMap(({ sources }) =>
        (sources ?? []).filter(({ tableId }) => tableId === ct.table.id).map(({ row }) => row),
      ),
  );
}

/** A blank projection may still belong to an unresolved or one-sided wire. */
function hasUnboundContactWire(
  doc: HarnessDoc,
  ct: CavityTable,
  contact: WireContact | undefined,
  exceptWireId?: string,
): boolean {
  return (
    !!contact &&
    (doc.wires ?? []).some(
      (wire) =>
        wire.id !== exceptWireId &&
        (wire.from === contact.id || wire.to === contact.id) &&
        (wire.ambiguous ||
          !wire.sources?.some(
            ({ tableId, row }) =>
              tableId === ct.table.id &&
              validContactSource(doc, ct, contact, wire, row) &&
              !claimedRows(doc, ct, wire.id).has(row),
          )),
    )
  );
}

function validContactSource(
  doc: HarnessDoc,
  ct: CavityTable,
  contact: WireContact,
  wire: PhysicalWire,
  index: number,
): boolean {
  const peer = doc.contacts?.find(({ id }) => id === (wire.from === contact.id ? wire.to : wire.from));
  const source = ct.table.rows[index];
  if (!peer || cell(source, ct.cols.cavity) !== contact.cavity) return false;
  const dest = resolveDest(source, ct.cols);
  const raw = cell(source, ct.cols.dest);
  return dest
    ? `${dest.connector}.${dest.cavity}` === contactLabel(peer)
    : !peer.cavity && (raw === peer.owner || (wire.from === contact.id && raw === wire.toDisplay));
}

function projectedTerminal(
  doc: HarnessDoc,
  ct: CavityTable,
  contact: WireContact | undefined,
  names: ReadonlyMap<string, string>,
): string | undefined {
  const node = nodeForTable(doc, ct.table);
  if (!node || !contact) return undefined;
  const terminal = activeConnectorEndProtection(doc, node).contacts.find(({ contactIds }) =>
    contactIds.includes(contact.id),
  )?.terminal;
  return terminal && names.get(terminal.id);
}

const terminalNames = (doc: HarnessDoc): ReadonlyMap<string, string> =>
  new Map(componentUses(doc, "terminations").map(({ id, name }) => [id, name]));

/** An old label-only row is redundant only when a unique wire has its confirmed row at the very same contact. */
function redundantWireLabel(
  doc: HarnessDoc,
  ct: CavityTable,
  contact: WireContact | undefined,
  index: number,
  label: string,
): boolean {
  if (!contact) return false;
  const matches = (doc.wires ?? []).filter((wire) => wire.label === label);
  if (matches.length !== 1) return false;
  const wire = matches[0]!;
  if (wire.ambiguous || (wire.from !== contact.id && wire.to !== contact.id)) return false;
  const local = wire.sources?.filter(({ tableId }) => tableId === ct.table.id) ?? [];
  if (local.length !== 1 || local[0]!.row === index) return false;
  const source = ct.table.rows[local[0]!.row];
  return (
    cell(source, labelColumn(ct.table.head)) === label &&
    validContactSource(doc, ct, contact, wire, local[0]!.row)
  );
}

function matchingWireColumn(
  doc: HarnessDoc,
  ct: CavityTable,
  column: number,
  value: string,
  wire: ContactRowWireDetails,
): boolean {
  const { cols, table } = ct;
  if (column === labelColumn(table.head)) return value === wire.label;
  if (column === cols.color)
    return !!wire.color && (wireColorKey(value) ?? value) === (wireColorKey(wire.color) ?? wire.color);
  if (column === cols.section) {
    const unit = wireUnitOf(doc);
    return !!wire.section && sameSize(value, columnUnit(table.head?.[column], unit), wire.section, unit);
  }
  if (column === cols.type) return value === wire.type;
  if (column === cols.func) return value === wire.func;
  return false;
}

function vacantRow(
  doc: HarnessDoc,
  ct: CavityTable,
  contact: WireContact | undefined,
  index: number,
  terminal: string | undefined,
): boolean {
  const row = ct.table.rows[index];
  if (!row) return false;
  return row.every((_, column) => {
    const value = cell(row, column);
    if (!value || column === ct.cols.cavity) return true;
    if (column === ct.cols.termination) return value === terminal;
    return column === labelColumn(ct.table.head) && redundantWireLabel(doc, ct, contact, index, value);
  });
}

/** Reuse a truly vacant row, or one uniquely matching the incoming wire without overwriting its data. */
export function reusableSharedContactRow(
  doc: HarnessDoc,
  ct: CavityTable,
  cavity: string,
  incoming?: ContactRowWireDetails,
  exceptWireId?: string,
): number | undefined {
  const contact = localContact(doc, ct, cavity);
  if (hasUnboundContactWire(doc, ct, contact, exceptWireId)) return undefined;
  const claimed = claimedRows(doc, ct);
  const rows = contactRows(ct, cavity).filter((index) => !claimed.has(index));
  const terminal = projectedTerminal(doc, ct, contact, terminalNames(doc));
  const blank = rows.find((index) => vacantRow(doc, ct, contact, index, terminal));
  if (blank !== undefined) {
    const label = labelColumn(ct.table.head);
    if (label !== undefined && label >= 0 && cell(ct.table.rows[blank], label))
      ct.table.rows[blank]![label] = "";
    return blank;
  }
  if (!incoming) return undefined;
  const compatible = rows.filter((index) => {
    const row = ct.table.rows[index]!;
    if (cell(row, ct.cols.dest) || cell(row, ct.cols.destPin)) return false;
    if (cell(row, ct.cols.termination) && cell(row, ct.cols.termination) !== terminal) return false;
    const fields = [labelColumn(ct.table.head), ct.cols.color, ct.cols.section, ct.cols.type, ct.cols.func];
    const supplied = fields.filter(
      (column): column is number => column !== undefined && column >= 0 && !!cell(row, column),
    );
    return (
      supplied.length > 0 &&
      supplied.every((column) => matchingWireColumn(doc, ct, column, cell(row, column), incoming))
    );
  });
  return compatible.length === 1 ? compatible[0] : undefined;
}

/** A departed wire's matching projected fields do not make an otherwise empty duplicate useful. */
export function clearReleasedWireProjection(
  doc: HarnessDoc,
  ct: CavityTable,
  row: string[],
  wire: PhysicalWire,
  moving: boolean,
): void {
  const cavity = cell(row, ct.cols.cavity);
  const index = ct.table.rows.indexOf(row);
  if (!cavity || index < 0 || contactRows(ct, cavity).length < 2 || claimedRows(doc, ct, wire.id).has(index))
    return;
  const contact = localContact(doc, ct, cavity);
  if (!contact || hasUnboundContactWire(doc, ct, contact, wire.id)) return;
  const terminal = projectedTerminal(doc, ct, contact, terminalNames(doc));
  const clear: number[] = [];
  for (const column of row.keys()) {
    const value = cell(row, column);
    if (!value || column === ct.cols.cavity) continue;
    if (column === ct.cols.termination && value === terminal) continue;
    // User descriptions and notes stay, including descriptions that happen to match the wire.
    if (
      column === ct.cols.func ||
      (!moving && column !== labelColumn(ct.table.head)) ||
      !matchingWireColumn(doc, ct, column, value, wire)
    )
      return;
    clear.push(column);
  }
  for (const column of clear) row[column] = "";
}

/** Remove redundant blank duplicates after canonical source references have been reconciled. */
export function cleanupSharedContactRows(doc: HarnessDoc, previous?: HarnessDoc): void {
  const released = new Set<string>();
  if (previous) {
    const current = new Map((doc.wires ?? []).map((wire) => [wire.id, wire]));
    for (const wire of previous.wires ?? []) {
      const next = current.get(wire.id);
      for (const id of [wire.from, wire.to]) if (id !== next?.from && id !== next?.to) released.add(id);
    }
    if (!released.size) return;
  }
  const names = terminalNames(doc);
  for (const ct of cavityTables(doc)) {
    const claimed = claimedRows(doc, ct);
    const remove = new Set<number>();
    const labels = new Set(ct.table.rows.map((row) => cell(row, ct.cols.cavity)).filter(Boolean));
    for (const cavity of labels) {
      const contact = localContact(doc, ct, cavity);
      if (previous && (!contact || !released.has(contact.id))) continue;
      const rows = contactRows(ct, cavity);
      if (rows.length < 2 || hasUnboundContactWire(doc, ct, contact)) continue;
      const terminal = projectedTerminal(doc, ct, contact, names);
      const redundant = rows.filter(
        (index) => !claimed.has(index) && vacantRow(doc, ct, contact, index, terminal),
      );
      if (redundant.length === rows.length) redundant.shift();
      for (const index of redundant) remove.add(index);
    }
    if (!remove.size) continue;
    const remap = new Map<number, number>();
    ct.table.rows = ct.table.rows.filter((_, index) => {
      if (remove.has(index)) return false;
      remap.set(index, remap.size);
      return true;
    });
    for (const wire of doc.wires ?? []) {
      for (const source of wire.sources ?? []) {
        const row = source.tableId === ct.table.id ? remap.get(source.row) : undefined;
        if (row !== undefined) source.row = row;
      }
    }
  }
}
