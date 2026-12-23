import { cavityTables, cell, resolveDest } from "./doc";
import { clearReleasedWireProjection, reusableSharedContactRow } from "./cavity-table";
import type { CavityTable } from "./doc";
import { uid } from "./ids";
import type { HarnessDoc, PhysicalWire, WireContact } from "./types";
import { projectWiringToTables } from "./wiring";
import { sizeForCell, unitLabel, wireUnitOf } from "./wiresize";

export type WireFields = Pick<
  PhysicalWire,
  | "from"
  | "to"
  | "label"
  | "color"
  | "section"
  | "func"
  | "type"
  | "importKey"
  | "sourceRoute"
  | "fromTermination"
  | "toTermination"
>;

type WireSource = NonNullable<PhysicalWire["sources"]>[number];

const optional = ["type", "importKey", "sourceRoute", "fromTermination", "toTermination"] as const;
const sourceKey = ({ tableId, row }: WireSource): string => JSON.stringify([tableId, row]);

function ends(
  doc: HarnessDoc,
  from: string,
  to: string,
  unchanged = false,
): [WireContact, WireContact] | undefined {
  const a = doc.contacts?.find((contact) => contact.id === from);
  const b = doc.contacts?.find((contact) => contact.id === to);
  if (!a || !b || a.id === b.id) return undefined;
  // different cavities of one connector are allowed; the same contact is not,
  // except that an unchanged historical declaration stays editable
  if (!unchanged && a.owner === b.owner && a.cavity === b.cavity) return undefined;
  return [a, b];
}

function applyFields(doc: HarnessDoc, wire: PhysicalWire, patch: Partial<WireFields>): void {
  for (const key of ["from", "to", "label", "color", "func"] as const) {
    if (patch[key] !== undefined) wire[key] = patch[key].trim();
  }
  if (patch.section !== undefined) {
    const heading = doc.wireUnit ? unitLabel(doc.wireUnit) : undefined;
    wire.section = sizeForCell(patch.section.trim(), wireUnitOf(doc), heading);
  }
  for (const key of optional) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key];
    if (value?.trim()) wire[key] = key === "sourceRoute" ? value : value.trim();
    else delete wire[key];
  }
}

function ownedRows(doc: HarnessDoc, wire: PhysicalWire): Set<string> {
  return new Set(
    doc.wires
      ?.filter((other) => other.id !== wire.id)
      .flatMap((other) => (other.sources ?? []).map(sourceKey)),
  );
}

function contactMatches(ct: CavityTable, row: string[], contact: WireContact): boolean {
  return ct.owner === contact.owner && cell(row, ct.cols.cavity) === contact.cavity;
}

/** Unlink just the projection, leaving notes and other custom cells on the sheet. */
function unlink(ct: CavityTable, row: string[], opposite: WireContact, annotated?: string): boolean {
  const dest = resolveDest(row, ct.cols);
  const raw = cell(row, ct.cols.dest);
  const matches = opposite.cavity
    ? dest?.connector === opposite.owner && dest.cavity === opposite.cavity
    : raw === opposite.owner || (!!annotated && raw === annotated);
  if (!matches) return false;
  row[ct.cols.dest] = "";
  if (ct.cols.destPin !== undefined) row[ct.cols.destPin] = "";
  return true;
}

/** Add a row at the end so existing source indices and user ordering stay intact. */
function addProjection(
  doc: HarnessDoc,
  tables: CavityTable[],
  contact: WireContact,
  claimed: Set<string>,
  wire: PhysicalWire,
): WireSource | undefined {
  if (!contact.cavity) return undefined;
  const ct =
    tables.find(({ table, owner }) => table.id === contact.tableId && owner === contact.owner) ??
    tables.find(({ owner }) => owner === contact.owner);
  if (!ct) return undefined;
  const { table, cols } = ct;
  const shared = (doc.wires ?? []).some(
    (other) => other.id !== wire.id && (other.from === contact.id || other.to === contact.id),
  );
  const reusable = shared
    ? (reusableSharedContactRow(doc, ct, contact.cavity, wire, wire.id) ?? -1)
    : table.rows.findIndex(
        (row, index) =>
          cell(row, cols.cavity) === contact.cavity &&
          !cell(row, cols.dest) &&
          !cell(row, cols.destPin) &&
          !claimed.has(sourceKey({ tableId: table.id, row: index })),
      );
  const row = reusable < 0 ? table.rows.length : reusable;
  if (reusable < 0) {
    const cells = Array<string>(table.head?.length ?? 0).fill("");
    cells[cols.cavity] = contact.cavity;
    table.rows.push(cells);
  }
  const source = { tableId: table.id, row };
  claimed.add(sourceKey(source));
  return source;
}

function projectEdit(
  doc: HarnessDoc,
  wire: PhysicalWire,
  nextEnds: readonly WireContact[],
  previous?: PhysicalWire,
): void {
  const tables = cavityTables(doc);
  const byId = new Map(tables.map((ct) => [ct.table.id, ct]));
  const claimed = ownedRows(doc, wire);
  const bound = new Set<string>();
  const priorFrom = doc.contacts?.find((contact) => contact.id === previous?.from);
  const priorTo = doc.contacts?.find((contact) => contact.id === previous?.to);
  const keep: WireSource[] = [];
  for (const source of wire.sources ?? []) {
    if (claimed.has(sourceKey(source))) continue;
    const ct = byId.get(source.tableId);
    const row = ct?.table.rows[source.row];
    if (!ct || !row) continue;
    const end = nextEnds.find((contact) => contactMatches(ct, row, contact));
    if (end) {
      bound.add(end.id);
      claimed.add(sourceKey(source));
      keep.push(source);
    } else if (priorFrom && priorTo) {
      const released = contactMatches(ct, row, priorFrom)
        ? unlink(ct, row, priorTo, previous?.toDisplay)
        : contactMatches(ct, row, priorTo) && unlink(ct, row, priorFrom);
      if (released && previous) clearReleasedWireProjection(doc, ct, row, previous, nextEnds.length > 0);
    }
  }
  const addedRows: WireSource[] = [];
  for (const contact of nextEnds) {
    if (bound.has(contact.id) || contact.id === previous?.from || contact.id === previous?.to) continue;
    const source = addProjection(doc, tables, contact, claimed, wire);
    if (source) addedRows.push(source);
  }
  if (keep.length || addedRows.length) wire.sources = [...keep, ...addedRows];
  else delete wire.sources;
  if (nextEnds.length) projectWiringToTables(doc, { wire, previous, addedRows });
}

/** Create one physical wire in the caller's store transaction. Shared contacts are allowed. */
export function createPhysicalWire(doc: HarnessDoc, fields: WireFields): PhysicalWire | undefined {
  const contacts = ends(doc, fields.from, fields.to);
  if (!contacts) return undefined;
  const wires = (doc.wires ??= []);
  let id = uid("wire-");
  while (wires.some((wire) => wire.id === id)) id = uid("wire-");
  const wire: PhysicalWire = {
    id,
    from: fields.from,
    to: fields.to,
    label: "",
    color: "",
    section: "",
    func: "",
  };
  applyFields(doc, wire, fields);
  wires.push(wire);
  projectEdit(doc, wire, contacts);
  return wire;
}

/** A rejected or unchanged edit leaves both the model and its projections intact. */
export function updatePhysicalWire(doc: HarnessDoc, id: string, patch: Partial<WireFields>): boolean {
  const wire = doc.wires?.find((candidate) => candidate.id === id);
  if (!wire) return false;
  const from = patch.from ?? wire.from;
  const to = patch.to ?? wire.to;
  // Existing legacy connections may violate the current endpoint rules. Their
  // details remain editable, provided neither endpoint is actually changed.
  const contacts = ends(doc, from, to, from === wire.from && to === wire.to);
  if (!contacts) return false;
  const previous = { ...wire };
  applyFields(doc, wire, patch);
  if (wire.to !== previous.to) delete wire.toDisplay;
  // An explicit choice of endpoints resolves the legacy declaration's identity.
  // Bind both projections to that wire when reconciling the tables.
  if (wire.from !== previous.from || wire.to !== previous.to) delete wire.ambiguous;
  if (JSON.stringify(wire) === JSON.stringify(previous)) return false;
  projectEdit(doc, wire, contacts, previous);
  return true;
}

export function removePhysicalWire(doc: HarnessDoc, id: string): boolean {
  const wires = doc.wires;
  const index = wires?.findIndex((wire) => wire.id === id) ?? -1;
  const wire = wires?.[index];
  if (!wires || !wire) return false;
  projectEdit(doc, wire, [], { ...wire });
  wires.splice(index, 1);
  return true;
}

/** A projection with nothing but its cavity, and optionally a matching terminal, left. */
function vacated(ct: CavityTable, row: string[]): boolean {
  return row.every(
    (_, column) => column === ct.cols.cavity || column === ct.cols.termination || !cell(row, column),
  );
}

/** Remove a redundant row and keep every wire source index pointing at the same row. */
function dropProjectionRow(doc: HarnessDoc, ct: CavityTable, row: string[], wire?: PhysicalWire): void {
  const index = ct.table.rows.indexOf(row);
  if (index < 0) return;
  if (wire?.sources) {
    wire.sources = wire.sources.filter((source) => !(source.tableId === ct.table.id && source.row === index));
    if (!wire.sources.length) delete wire.sources;
  }
  ct.table.rows.splice(index, 1);
  for (const candidate of doc.wires ?? [])
    for (const source of candidate.sources ?? [])
      if (source.tableId === ct.table.id && source.row > index) source.row--;
}

/** Remove a mirror that became an empty duplicate of another row of its cavity. */
function dropIfDuplicate(doc: HarnessDoc, ct: CavityTable, row: string[], wire?: PhysicalWire): void {
  const cavity = cell(row, ct.cols.cavity);
  if (!cavity || !vacated(ct, row)) return;
  if (!ct.table.rows.some((candidate) => candidate !== row && cell(candidate, ct.cols.cavity) === cavity))
    return;
  dropProjectionRow(doc, ct, row, wire);
}

/**
 * Release what a row's address points at before that cell is rewritten: the
 * mirror row of the same physical wire is cleared the way a move clears it, and
 * a projection that became an empty duplicate is removed. A row without a wire
 * (the historical format) clears the row that points back at it. Mutates the
 * document, so it must be called from inside a store edit, and returns whether
 * anything changed.
 */
export function releaseCellLink(doc: HarnessDoc, tableId: string, rowIndex: number): boolean {
  const tables = cavityTables(doc);
  const ct = tables.find((candidate) => candidate.table.id === tableId);
  const row = ct?.table.rows[rowIndex];
  const cavity = ct && cell(row, ct.cols.cavity);
  if (!ct || !row || !cavity) return false;
  const contactAt = (found: CavityTable, at: string[]): WireContact | undefined => {
    const value = cell(at, found.cols.cavity);
    return doc.contacts?.find((contact) => contact.owner === found.owner && contact.cavity === value);
  };
  const wire = (doc.wires ?? []).find((candidate) =>
    candidate.sources?.some((source) => source.tableId === tableId && source.row === rowIndex),
  );
  const other = wire?.sources?.find((source) => source.tableId !== tableId || source.row !== rowIndex);
  const otherCt = other ? tables.find((candidate) => candidate.table.id === other.tableId) : undefined;
  const otherRow = otherCt && other ? otherCt.table.rows[other.row] : undefined;
  const self = contactAt(ct, row);
  if (!self) return false;
  if (wire && otherCt && otherRow) {
    if (!unlink(otherCt, otherRow, self, cell(otherRow, otherCt.cols.dest))) return false;
    clearReleasedWireProjection(doc, otherCt, otherRow, wire, true);
    dropIfDuplicate(doc, otherCt, otherRow, wire);
    return true;
  }
  const dest = resolveDest(row, ct.cols);
  if (!dest) return false;
  const target = tables.find((candidate) => candidate.owner === dest.connector);
  const back = target?.table.rows.find((candidate) => {
    if (cell(candidate, target.cols.cavity) !== dest.cavity) return false;
    const reverse = resolveDest(candidate, target.cols);
    return reverse?.connector === ct.owner && reverse.cavity === cavity;
  });
  if (!target || !back || !unlink(target, back, self, cell(back, target.cols.dest))) return false;
  dropIfDuplicate(doc, target, back);
  return true;
}
