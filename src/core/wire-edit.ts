import { connectorEndTerminalForContact } from "./connector-end-protection";
import { cavityTables, cell, resolveDest } from "./doc";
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

function ends(doc: HarnessDoc, from: string, to: string): [WireContact, WireContact] | undefined {
  const a = doc.contacts?.find((contact) => contact.id === from);
  const b = doc.contacts?.find((contact) => contact.id === to);
  if (!a || !b || a.id === b.id || a.owner === b.owner) return undefined;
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
function unlink(ct: CavityTable, row: string[], opposite: WireContact, annotated?: string): void {
  const dest = resolveDest(row, ct.cols);
  const raw = cell(row, ct.cols.dest);
  const matches = opposite.cavity
    ? dest?.connector === opposite.owner && dest.cavity === opposite.cavity
    : raw === opposite.owner || (!!annotated && raw === annotated);
  if (!matches) return;
  row[ct.cols.dest] = "";
  if (ct.cols.destPin !== undefined) row[ct.cols.destPin] = "";
}

/** Add a row at the end so existing source indices and user ordering stay intact. */
function addProjection(
  tables: CavityTable[],
  contact: WireContact,
  claimed: Set<string>,
): WireSource | undefined {
  if (!contact.cavity) return undefined;
  const ct =
    tables.find(({ table, owner }) => table.id === contact.tableId && owner === contact.owner) ??
    tables.find(({ owner }) => owner === contact.owner);
  if (!ct) return undefined;
  const { table, cols } = ct;
  const reusable = table.rows.findIndex(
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
      if (contactMatches(ct, row, priorFrom)) unlink(ct, row, priorTo, previous?.toDisplay);
      else if (contactMatches(ct, row, priorTo)) unlink(ct, row, priorFrom);
    }
  }
  const addedRows: WireSource[] = [];
  for (const contact of nextEnds) {
    if (bound.has(contact.id) || contact.id === previous?.from || contact.id === previous?.to) continue;
    const source = addProjection(tables, contact, claimed);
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
  for (const [index, key] of [
    [0, "fromTermination"],
    [1, "toTermination"],
  ] as const) {
    // Imported or explicitly entered data has priority over the selection at
    // the connector, including an explicit request to leave the end empty.
    if (Object.hasOwn(fields, key)) continue;
    const terminal = connectorEndTerminalForContact(doc, contacts[index]);
    if (terminal) wire[key] = terminal.id;
  }
  wires.push(wire);
  projectEdit(doc, wire, contacts);
  return wire;
}

/** A rejected or unchanged edit leaves both the model and its projections intact. */
export function updatePhysicalWire(doc: HarnessDoc, id: string, patch: Partial<WireFields>): boolean {
  const wire = doc.wires?.find((candidate) => candidate.id === id);
  if (!wire) return false;
  const contacts = ends(doc, patch.from ?? wire.from, patch.to ?? wire.to);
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
