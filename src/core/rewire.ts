import { applyBirthDefaults, autoLinkRow, insertCavityRow } from "./autolink";
import {
  clearReleasedWireProjection,
  reusableSharedContactRow,
  tableHeadingLabel,
  type ContactRowWireDetails,
} from "./cavity-table";
import { wireColorKey } from "./colors";
import { applyWireDefaults } from "./defaults";
import { stripConnectorComponents } from "./connector-types";
import {
  DEST_RE,
  NOT_CONNECTED_RE,
  cavityTables,
  cell,
  connectNodes,
  deleteEntity,
  findNode,
  findSegment,
  findTable,
  isAutoLinkEnabled,
  isCavityTable,
  nextName,
  nodeForTable,
  normalizeMates,
  ownerName,
  resolveDest,
  splitSegment,
  tableForNode,
  titleMatchesName,
  writeDest,
} from "./doc";
import type { CavityTable } from "./doc";
import { uid } from "./ids";
import { endpointConnector, findPath, namedNodes, pathNodes } from "./routing";
import type { HarnessDoc, HNode, PhysicalWire, WireContact, WireUnit } from "./types";
import { removePhysicalWire } from "./wire-edit";
import { bindNewWireRows, contactLabel, labelColumn, projectWiringToTables } from "./wiring";
import { columnUnit, sameSize, sizeAcross, sizeForCell, unitLabel, wireUnitOf } from "./wiresize";
import { t } from "@/i18n";

/**
 * Connecting and re-connecting wires.
 *
 * The schematic and the sheet edit the same cavity rows. A physical wire's
 * source references identify its rows where several wires share a contact.
 * Moving a wire updates the chosen rows and carries its details to the new end.
 *
 * Every refusal is decided before anything is written, so a move that cannot
 * happen leaves the drawing as it was.
 */

/** One end of a wire: a cavity (`C3.2`), or a connector or splice with none (`S1`). */
export interface End {
  connector: string;
  cavity?: string;
}

const NAME_RE = /^[A-Za-z0-9_+-]+$/;

export function parseEnd(label: string): End | null {
  const text = label.trim();
  const m = DEST_RE.exec(text);
  if (m?.[1] && m[2]) return { connector: m[1], cavity: m[2] };
  return NAME_RE.test(text) ? { connector: text } : null;
}

export const endLabel = (end: End): string => (end.cavity ? `${end.connector}.${end.cavity}` : end.connector);

export type RewireOutcome =
  | { ok: true; wireId?: string }
  /** the cavity asked for already has a wire, going to `other` */
  | { ok: false; reason: "occupied"; other: string }
  /** a wire from a connector to itself is not a wire */
  | { ok: false; reason: "same-connector" }
  /** the end is dropped where it already was */
  | { ok: false; reason: "unchanged" }
  /** neither end has a cavity table to keep the wire in */
  | { ok: false; reason: "no-table" }
  | { ok: false; reason: "no-end" };

const PROPS = ["color", "section", "type"] as const;
type Prop = (typeof PROPS)[number];

/** Nothing written, or a dash standing for it: a cell that has no value to keep. */
const isBlank = (value: string): boolean => value === "" || NOT_CONNECTED_RE.test(value);

interface Found {
  ct: CavityTable;
  index: number;
  row: string[];
}

const width = (ct: CavityTable): number =>
  Math.max(ct.table.head?.length ?? 0, ...ct.table.rows.map((r) => r.length), 1);

/** The row of a cavity, if its connector has a table and the table has the cavity. */
function rowOf(tables: readonly CavityTable[], end: End): Found | null {
  if (!end.cavity) return null;
  for (const ct of tables) {
    if (ct.owner !== end.connector) continue;
    const index = ct.table.rows.findIndex((r) => cell(r, ct.cols.cavity) === end.cavity);
    const row = ct.table.rows[index];
    if (row) return { ct, index, row };
  }
  return null;
}

/** A selected physical wire identifies its own row even when a cavity is shared. */
function wireEndRow(tables: readonly CavityTable[], end: End, wire?: PhysicalWire): Found | null {
  if (!wire) return rowOf(tables, end);
  if (!end.cavity) return null;
  for (const { tableId, row: index } of wire.sources ?? []) {
    const ct = tables.find((c) => c.table.id === tableId && c.owner === end.connector);
    const row = ct?.table.rows[index];
    if (ct && row && cell(row, ct.cols.cavity) === end.cavity) return { ct, index, row };
  }
  return null;
}

/** The row of a cavity, adding it to the table when the table lacks it. */
function rowOrNew(doc: HarnessDoc, tables: readonly CavityTable[], end: End): Found | null {
  const found = rowOf(tables, end);
  if (found || !end.cavity) return found;
  const ct = tables.find((c) => c.owner === end.connector);
  if (!ct) return null;
  const row = insertCavityRow(doc, ct, end.cavity);
  return { ct, index: ct.table.rows.indexOf(row), row };
}

/** A shared contact gets an independent row, leaving all its other rows intact. */
function rowForWire(
  doc: HarnessDoc,
  tables: readonly CavityTable[],
  end: End,
  shared: boolean,
  incoming?: ContactRowWireDetails,
): Found | null {
  if (!shared) return rowOrNew(doc, tables, end);
  const ct = end.cavity && tables.find((c) => c.owner === end.connector);
  if (!ct || !end.cavity) return null;
  const reusable = reusableSharedContactRow(doc, ct, end.cavity, incoming);
  if (reusable !== undefined) return { ct, index: reusable, row: ct.table.rows[reusable]! };
  const row = Array<string>(width(ct)).fill("");
  row[ct.cols.cavity] = end.cavity;
  const index = ct.table.rows.length;
  ct.table.rows.push(row);
  return { ct, index, row };
}

function rowWireDetails(doc: HarnessDoc, found: Found | null): ContactRowWireDetails | undefined {
  if (!found) return undefined;
  const {
    ct: { table, cols },
    row,
  } = found;
  const unit = wireUnitOf(doc);
  return {
    label: cell(row, labelColumn(table.head)),
    color: cell(row, cols.color),
    section: sizeForCell(
      cell(row, cols.section),
      columnUnit(table.head?.[cols.section ?? -1], unit),
      unitLabel(unit),
    ),
    type: cell(row, cols.type),
    func: cell(row, cols.func),
  };
}

/** Match autoLinkRow's conditions, before allocating a mirror row. */
function mirrorRow(
  doc: HarnessDoc,
  tables: readonly CavityTable[],
  source: Found,
  target: End,
  shared: boolean,
  incoming?: ContactRowWireDetails,
): Found | null {
  const ct = target.cavity && tables.find((c) => c.owner === target.connector);
  if (ct && isAutoLinkEnabled(source.ct.table) && isAutoLinkEnabled(ct.table)) {
    return rowForWire(doc, tables, target, shared, incoming ?? rowWireDetails(doc, source));
  }
  // Keep the previous free-row behaviour with tracking disabled, but never
  // copy defaults or wire properties into a different occupied connection.
  return shared ? null : rowOf(tables, target);
}

/** Whether a cavity has a table to be written in. */
const hasTable = (tables: readonly CavityTable[], end: End): boolean =>
  !!end.cavity && tables.some((c) => c.owner === end.connector);

/** Where a row sends its wire, as written: `C3.2`, a bare `S1`, or nothing. */
function destText(f: Found): string {
  const dest = resolveDest(f.row, f.ct.cols);
  if (dest) return `${dest.connector}.${dest.cavity}`;
  const raw = cell(f.row, f.ct.cols.dest);
  return NOT_CONNECTED_RE.test(raw) ? "" : raw;
}

function writeEnd(f: Found, to: End): void {
  const { cols } = f.ct;
  if (to.cavity) {
    writeDest(f.row, cols, { connector: to.connector, cavity: to.cavity });
    return;
  }
  while (f.row.length < Math.max(cols.dest, cols.destPin ?? 0) + 1) f.row.push("");
  f.row[cols.dest] = to.connector;
  if (cols.destPin !== undefined) f.row[cols.destPin] = "";
}

/**
 * Lets go of the wire a row has. The colour and size go too unless
 * `keepDetails`: they belong to the wire when it is moved, and stay with the
 * cavity when the wire is taken out, so putting a wire back finds them there.
 */
function clearEnd(f: Found, keepDetails = false): void {
  const { cols } = f.ct;
  while (f.row.length < width(f.ct)) f.row.push("");
  f.row[cols.dest] = "";
  if (cols.destPin !== undefined) f.row[cols.destPin] = "";
  if (keepDetails) return;
  for (const prop of PROPS) {
    const col = cols[prop];
    if (col !== undefined) f.row[col] = "";
  }
}

/** The heading of a row's Section column, which says what unit a bare size there is in. */
const sizeHeading = (f: Found | null): string | undefined => {
  const col = f?.ct.cols.section;
  return col === undefined ? undefined : f?.ct.table.head?.[col];
};

/**
 * A wire detail as `f`'s table writes it, read from the row it comes from: a
 * size goes from the way one column writes it to the way the other does.
 */
const carried = (f: Found, prop: Prop, { value, from }: Detail, unit: WireUnit): string =>
  prop === "section" ? sizeAcross(value, sizeHeading(from), sizeHeading(f), unit) : value;

/** Gives the loser the details the winner has, wherever the winner has one. */
function adopt(winner: Found, loser: Found, unit: WireUnit): void {
  for (const prop of PROPS) {
    const to = loser.ct.cols[prop];
    const value = cell(winner.row, winner.ct.cols[prop]);
    if (to === undefined || isBlank(value)) continue;
    while (loser.row.length <= to) loser.row.push("");
    loser.row[to] = carried(loser, prop, { value, from: winner }, unit);
  }
}

/**
 * Which cavity's colour and size a wire takes when the two it joins disagree:
 * `start` is the cavity the wire comes from, `target` the one it is dropped on.
 */
export type Prefer = "start" | "target";

/** What is being done to a wire: one of its ends is moved, or a new wire starts at a cavity. */
export type WireOp =
  | { kind: "move"; ends: readonly [string, string]; moving: 0 | 1; wireId?: string }
  | { kind: "new"; from: string };

export interface DetailDifference {
  /** the column's heading, as the start's table writes it */
  label: string;
  start: string;
  target: string;
}

/** Two cavities about to share a wire that they describe differently. */
export interface DetailsConflict {
  start: string;
  target: string;
  differences: DetailDifference[];
}

/** The same text once spelled the way the tables vary it: case, spaces, a decimal comma. */
const plain = (v: string): string => v.trim().toLowerCase().replace(/\s+/g, " ").replace(/,/g, ".");

function sameDetail(prop: Prop, a: string, b: string): boolean {
  if (prop === "color") {
    const ka = wireColorKey(a);
    const kb = wireColorKey(b);
    if (ka && kb) return ka === kb;
  }
  return plain(a) === plain(b);
}

/** The end that stays and the end that is let go, for an operation; the latter only when a wire is moved. */
function endsOfOp(op: WireOp): { kept: End | null; old: End | null } {
  if (op.kind === "new") return { kept: parseEnd(op.from), old: null };
  return { kept: parseEnd(op.ends[op.moving === 0 ? 1 : 0]), old: parseEnd(op.ends[op.moving]) };
}

/** One of the wire's details, and the row it was read from. */
interface Detail {
  value: string;
  from: Found | null;
}

/** The colour and size the wire has: those of the end that stays, or of the one it leaves if that has none. */
function wireDetails(fk: Found | null, fo: Found | null): Record<Prop, Detail> {
  const out = {} as Record<Prop, Detail>;
  for (const prop of PROPS) {
    const own = fk ? cell(fk.row, fk.ct.cols[prop]) : "";
    const left = fo ? cell(fo.row, fo.ct.cols[prop]) : "";
    out[prop] = !isBlank(own)
      ? { value: own, from: fk }
      : !isBlank(left)
        ? { value: left, from: fo }
        : { value: "", from: null };
  }
  return out;
}

/** The unit a bare size in a row's Section column is in. */
const sizeUnitOf = (f: Found | null, unit: WireUnit): WireUnit => columnUnit(sizeHeading(f), unit);

/**
 * What the wire and the cavity it is dropped on disagree about, or null when
 * they agree or one of them has nothing to say. A blank is not a disagreement:
 * it takes what the other has, as it always did.
 */
export function detailsConflict(doc: HarnessDoc, op: WireOp, to: string): DetailsConflict | null {
  const { kept, old } = endsOfOp(op);
  const target = parseEnd(to);
  if (!kept || !target?.cavity) return null;
  const wireId = op.kind === "move" ? op.wireId : undefined;
  const wire = doc.wires?.find((w) => w.id === wireId);
  if (wireId !== undefined && doc.wires && !wire) return null;
  const tables = cavityTables(doc);
  const ft =
    occupiedDestination(tables, target) || modelOnlyOccupant(doc, target) ? null : rowOf(tables, target);
  if (!ft) return null;
  const keptRow =
    op.kind === "new" && (occupiedDestination(tables, kept) || modelOnlyOccupant(doc, kept))
      ? null
      : wireEndRow(tables, kept, wire);
  const oldRow = old ? wireEndRow(tables, old, wire) : null;
  const mine = wireDetails(keptRow, oldRow);
  const fk = keptRow ?? oldRow;
  const unit = wireUnitOf(doc);
  const differences: DetailDifference[] = [];
  for (const prop of PROPS) {
    const col = ft.ct.cols[prop];
    const theirs = cell(ft.row, col);
    const { value, from } = mine[prop];
    if (isBlank(value) || isBlank(theirs)) continue;
    const same =
      prop === "section"
        ? sameSize(value, sizeUnitOf(from, unit), theirs, sizeUnitOf(ft, unit))
        : sameDetail(prop, value, theirs);
    if (same) continue;
    const sourceCol = fk?.ct.cols[prop];
    const heading =
      fk && sourceCol !== undefined && fk.ct.table.head?.[sourceCol] !== undefined
        ? tableHeadingLabel(fk.ct.table, sourceCol, t)
        : undefined;
    // two sizes are shown each with its unit and a point, as the check shows them
    const shown = (text: string, f: Found | null): string =>
      prop === "section" ? sizeForCell(text, sizeUnitOf(f, unit), undefined) : text;
    differences.push({
      label:
        heading ??
        (col !== undefined && ft.ct.table.head?.[col] !== undefined
          ? tableHeadingLabel(ft.ct.table, col, t)
          : prop),
      start: shown(value, from),
      target: shown(theirs, ft),
    });
  }
  return differences.length ? { start: endLabel(kept), target: endLabel(target), differences } : null;
}

/** Puts a wire property in a row that has nothing there yet, a dash included. */
function fill(f: Found, prop: Prop, detail: Detail, unit: WireUnit): void {
  const col = f.ct.cols[prop];
  if (col === undefined || !detail.value || !isBlank(cell(f.row, col))) return;
  while (f.row.length <= col) f.row.push("");
  f.row[col] = carried(f, prop, detail, unit);
}

/** Puts a wire property in a row, over whatever it said; a value with nothing in it changes nothing. */
function overwrite(f: Found, prop: Prop, detail: Detail, unit: WireUnit): void {
  const col = f.ct.cols[prop];
  if (col === undefined || isBlank(detail.value)) return;
  while (f.row.length <= col) f.row.push("");
  f.row[col] = carried(f, prop, detail, unit);
}

/** A shared contact can have a wire hidden behind its first row. */
function occupiedDestination(tables: readonly CavityTable[], end: End): string | null {
  if (!end.cavity) return null;
  for (const ct of tables) {
    if (ct.owner !== end.connector) continue;
    for (const [index, row] of ct.table.rows.entries()) {
      if (cell(row, ct.cols.cavity) !== end.cavity) continue;
      const dest = destText({ ct, index, row });
      if (dest) return dest;
    }
  }
  return pointedAt(tables, end);
}

/** A model-only wire has no destination row to reveal the occupied contact. */
function modelOnlyOccupant(doc: HarnessDoc, end: End): boolean {
  if (!end.cavity) return false;
  const contact = doc.contacts?.find((c) => contactLabel(c) === endLabel(end));
  return (
    !!contact &&
    !!doc.wires?.some((w) => !w.sources?.length && (w.from === contact.id || w.to === contact.id))
  );
}

/**
 * A cavity that some other cavity already sends its wire to, though its own row
 * says nothing (a wire written on one side only). Returns that other cavity.
 */
function pointedAt(tables: readonly CavityTable[], end: End, besides?: End): string | null {
  if (!end.cavity) return null;
  const excluded = besides && endLabel(besides);
  for (const ct of tables) {
    for (const row of ct.table.rows) {
      const dest = resolveDest(row, ct.cols);
      if (dest?.connector !== end.connector || dest.cavity !== end.cavity) continue;
      const from = `${ct.owner}.${cell(row, ct.cols.cavity)}`;
      if (from !== excluded) return from;
    }
  }
  return null;
}

type ConnectCheck =
  { ok: false; outcome: RewireOutcome } | { ok: true; a: End; b: End; tables: CavityTable[] };

/** The very same contact: the same cavity of the same connector. Different cavities join. */
const sameContact = (a: End, b: End): boolean => a.connector === b.connector && a.cavity === b.cavity;

function checkConnect(doc: HarnessDoc, from: string, to: string): ConnectCheck {
  const a = parseEnd(from);
  const b = parseEnd(to);
  if (!a || !b) return { ok: false, outcome: { ok: false, reason: "no-end" } };
  if (sameContact(a, b)) return { ok: false, outcome: { ok: false, reason: "same-connector" } };

  const tables = cavityTables(doc);
  if (!hasTable(tables, a) && !hasTable(tables, b))
    return { ok: false, outcome: { ok: false, reason: "no-table" } };
  return { ok: true, a, b, tables };
}

/** Whether `connectEnds` would accept this pair, without changing the document. */
export function canConnectEnds(doc: HarnessDoc, from: string, to: string, prefer?: Prefer): RewireOutcome {
  void prefer;
  const check = checkConnect(doc, from, to);
  // A wire ID is only assigned while the new physical wire is created.
  return check.ok ? { ok: true } : check.outcome;
}

/**
 * Makes a new wire, allocating independent rows for shared contacts. Mutates the document, so it has
 * to be called from inside a store edit.
 */
export function connectEnds(doc: HarnessDoc, from: string, to: string, prefer?: Prefer): RewireOutcome {
  const check = checkConnect(doc, from, to);
  if (!check.ok) return check.outcome;
  const { a, b, tables } = check;

  // the end that has a table is the one the wire is written on; the far end is
  // filled in by mutual linking, the way it would be had it been typed
  const [near, far] = hasTable(tables, a) ? [a, b] : [b, a];
  const nearShared = !!occupiedDestination(tables, near) || modelOnlyOccupant(doc, near);
  const farShared = !!occupiedDestination(tables, far) || modelOnlyOccupant(doc, far);
  const row = rowForWire(
    doc,
    tables,
    near,
    nearShared,
    !farShared ? rowWireDetails(doc, rowOf(tables, far)) : undefined,
  );
  if (!row) return { ok: false, reason: "no-table" };
  const mirror = mirrorRow(doc, tables, row, far, farShared);
  writeEnd(row, far);
  // mirrorRow may insert a row before this one, so its index is re-read
  const rowIndex = row.ct.table.rows.indexOf(row.row);
  autoLinkRow(doc, row.ct.table.id, rowIndex, mirror?.row);
  // a wire made here is a new wire: it starts from the defaults, at both ends
  const unit = wireUnitOf(doc);
  const defaultsRow = (found: Found) => ({ row: found.row, cols: found.ct.cols, head: found.ct.table.head });
  applyWireDefaults(defaultsRow(row), mirror ? defaultsRow(mirror) : null, doc.defaults, unit);
  if (prefer) settleRows(near === a ? row : mirror, near === a ? mirror : row, prefer, unit);
  if (!nearShared && !farShared) return { ok: true };

  // Bind the new pair explicitly even when another parallel wire has exactly
  // the same endpoints and properties (and so cannot be identified by text).
  const sources = [{ tableId: row.ct.table.id, row: rowIndex }];
  if (mirror && destText(mirror) === endLabel(near))
    sources.push({ tableId: mirror.ct.table.id, row: mirror.ct.table.rows.indexOf(mirror.row) });
  const wireId = bindNewWireRows(doc, sources);
  return wireId ? { ok: true, wireId } : { ok: true };
}

function settleRows(fs: Found | null, ft: Found | null, prefer: Prefer, unit: WireUnit): void {
  if (!fs || !ft) return;
  if (prefer === "start") adopt(fs, ft, unit);
  else adopt(ft, fs, unit);
}

/**
 * Takes a wire out: both cavities let go of it. Each end is cleared only if it
 * really points at the other, so a table that disagrees about the wire is not
 * made to lose a different one. What the cavity says about the wire (colour,
 * size, type, function, notes) stays, so that putting the wire back, or another one
 * in its place, does not start from an empty row.
 *
 * Returns how many rows were cleared, or one for a physical wire without rows.
 * Zero means no matching wire was found.
 */
export function disconnectWire(doc: HarnessDoc, ends: readonly [string, string], wireId?: string): number {
  const tables = cavityTables(doc);
  if (wireId !== undefined && doc.wires) {
    const wire = doc.wires.find((candidate) => candidate.id === wireId);
    if (!wire) return 0;
    const rows = wire.sources?.filter(({ tableId, row }) =>
      tables.some(({ table }) => table.id === tableId && !!table.rows[row]),
    );
    return removePhysicalWire(doc, wireId) ? rows?.length || 1 : 0;
  }
  const a = parseEnd(ends[0]);
  const b = parseEnd(ends[1]);
  if (!a || !b) return 0;
  let cleared = 0;
  const clearSide = (mine: End, other: End): void => {
    const wanted = endLabel(other);
    if (!mine.cavity) {
      const found = rowOf(tables, mine);
      if (found && destText(found) === wanted) {
        clearEnd(found, true);
        cleared++;
      }
      return;
    }
    for (const ct of tables) {
      if (ct.owner !== mine.connector) continue;
      let touched = false;
      // every row of the cavity that still points at the other end goes, not just the first
      for (let index = ct.table.rows.length - 1; index >= 0; index--) {
        const row = ct.table.rows[index]!;
        if (cell(row, ct.cols.cavity) !== mine.cavity) continue;
        if (destText({ ct, index, row }) !== wanted) continue;
        clearEnd({ ct, index, row }, true);
        touched = true;
        cleared++;
      }
      if (touched) dropDuplicateRows(doc, ct, mine.cavity);
    }
  };
  for (const [mine, other] of [
    [a, b],
    [b, a],
  ] as const)
    clearSide(mine, other);
  return cleared;
}

/** Remove rows of the cavity that repeat an earlier row exactly, remapping wire sources. */
function dropDuplicateRows(doc: HarnessDoc, ct: CavityTable, cavity: string): void {
  const seen = new Set<string>();
  for (let index = ct.table.rows.length - 1; index >= 0; index--) {
    const row = ct.table.rows[index]!;
    if (cell(row, ct.cols.cavity) !== cavity) continue;
    const key = JSON.stringify(row.filter((_, column) => column !== ct.cols.cavity));
    if (!seen.has(key)) {
      seen.add(key);
      continue;
    }
    ct.table.rows.splice(index, 1);
    for (const wire of doc.wires ?? [])
      for (const source of wire.sources ?? [])
        if (source.tableId === ct.table.id && source.row > index) source.row--;
  }
}

/** A row that sends its wire to the connector, including annotated bare destinations. */
const pointsAt = (f: Found, name: string): boolean => !!name && endpointConnector(destText(f)) === name;

function connectorTables(doc: HarnessDoc, name: string, nodeId?: string): Set<string> {
  const ids = new Set(doc.tables.filter((table) => !!nodeId && table.node === nodeId).map(({ id }) => id));
  for (const { table, owner } of cavityTables(doc)) {
    if (owner === name && (!nodeId || !table.node || table.node === nodeId)) ids.add(table.id);
  }
  return ids;
}

function connectorContacts(
  doc: HarnessDoc,
  name: string,
  nodeId: string | undefined,
  tables: ReadonlySet<string>,
): Set<string> {
  return new Set(
    (doc.contacts ?? [])
      .filter((contact) => {
        if (nodeId && contact.nodeId) return contact.nodeId === nodeId;
        if (contact.tableId) return tables.has(contact.tableId);
        return !!name && contact.owner === name;
      })
      .map(({ id }) => id),
  );
}

function connectorWires(doc: HarnessDoc, contacts: ReadonlySet<string>): PhysicalWire[] {
  return (doc.wires ?? []).filter(({ from, to }) => contacts.has(from) || contacts.has(to));
}

/** Counts physical wires once, even when several share a contact or have no table projection. */
export function connectionCount(doc: HarnessDoc, name: string, nodeId?: string): number {
  if (doc.contacts && doc.wires) {
    const tables = connectorTables(doc, name, nodeId);
    return connectorWires(doc, connectorContacts(doc, name, nodeId, tables)).length;
  }
  const wires = new Set<string>();
  for (const ct of cavityTables(doc)) {
    ct.table.rows.forEach((row, index) => {
      const found = { ct, index, row };
      const dest = destText(found);
      if (!dest || (ct.owner !== name && !pointsAt(found, name))) return;
      wires.add([`${ct.owner}.${cell(row, ct.cols.cavity)}`, dest].sort().join("|"));
    });
  }
  return wires.size;
}

/** Delete a connector or splice and its electrical connections in the caller's store transaction. */
export function deleteConnector(doc: HarnessDoc, name: string, nodeId?: string): number {
  const count = connectionCount(doc, name, nodeId);
  const own = connectorTables(doc, name, nodeId);
  const contacts = connectorContacts(doc, name, nodeId, own);
  for (const wire of connectorWires(doc, contacts)) removePhysicalWire(doc, wire.id);
  if (doc.contacts) doc.contacts = doc.contacts.filter(({ id }) => !contacts.has(id));

  // Clear remaining legacy declarations before reconciliation can create a wire
  // leading back to the deleted connector. Preserve each row's other details.
  for (const ct of cavityTables(doc)) {
    if (own.has(ct.table.id)) continue;
    ct.table.rows.forEach((row, index) => {
      const found = { ct, index, row };
      if (pointsAt(found, name)) clearEnd(found, true);
    });
  }
  doc.tables = doc.tables.filter((table) => !own.has(table.id));
  if (doc.schematic) delete doc.schematic[name];
  if (nodeId) deleteEntity(doc, "node", nodeId);
  return count;
}

/** Attach a standalone contact table to a connector without renumbering its contacts or wires. */
export function linkCavityTable(doc: HarnessDoc, tableId: string, nodeId: string): boolean {
  const table = findTable(doc, tableId);
  const node = findNode(doc, nodeId);
  if (!table || !isCavityTable(table) || node?.kind !== "connector" || node.style === "splice") return false;
  const source = nodeForTable(doc, table);
  const linked = tableForNode(doc, nodeId);
  if (linked && linked.id !== tableId) return false;
  const previousNode = source && source.id !== nodeId ? source : undefined;
  // Rebinding a table must not silently change a physical mated joint.
  if (previousNode?.mate) return false;

  const owner = ownerName(doc, table);
  const name = node.name.trim() || owner || nextName(doc, "C");
  if (!NAME_RE.test(name) || doc.nodes.some((other) => other.id !== nodeId && other.name === name))
    return false;
  const contacts = (doc.contacts ?? []).filter(
    (contact) =>
      contact.tableId === tableId ||
      (!contact.tableId && !!source && contact.nodeId === source.id && !!contact.cavity) ||
      (!contact.nodeId && !contact.tableId && !!owner && contact.owner === owner),
  );
  const moved = new Set(contacts.map(({ id }) => id));
  const cavities = new Set(contacts.map(({ cavity }) => cavity));
  if (
    cavities.size !== contacts.length ||
    (doc.contacts ?? []).some(
      (contact) =>
        !moved.has(contact.id) &&
        cavities.has(contact.cavity) &&
        (contact.nodeId === nodeId || contact.owner === name),
    )
  )
    return false;

  const transferring = contacts.some((contact) => contact.nodeId !== nodeId || contact.owner !== name);
  const destinationContacts = new Set(
    (doc.contacts ?? [])
      .filter((contact) => moved.has(contact.id) || contact.nodeId === nodeId || contact.owner === name)
      .map(({ id }) => id),
  );
  if (
    transferring &&
    doc.wires?.some(
      ({ from, to }) =>
        (moved.has(from) || moved.has(to)) && destinationContacts.has(from) && destinationContacts.has(to),
    )
  )
    return false;

  const protection = previousNode?.endProtection;
  const movingGroups =
    protection?.groups?.filter((group) => group.contactIds.some((id) => moved.has(id))) ?? [];
  // A group cannot be installed on two connectors. A table transfer includes all its numbered ends.
  if (movingGroups.some((group) => group.contactIds.some((id) => !moved.has(id)))) return false;
  const movedAssignments = new Set([...moved, ...movingGroups.map(({ id }) => id)]);
  const movingProtection =
    protection?.contacts.filter(({ contactId }) => movedAssignments.has(contactId)) ?? [];
  if (node.endProtection?.contacts.some(({ contactId }) => movedAssignments.has(contactId)) && previousNode)
    return false;

  node.name = name;
  table.node = nodeId;
  if (previousNode && protection) {
    protection.contacts = protection.contacts.filter(({ contactId }) => !movedAssignments.has(contactId));
    if (protection.groups) {
      protection.groups = protection.groups.filter((group) => !movedAssignments.has(group.id));
      if (!protection.groups.length) delete protection.groups;
    }
    if (!protection.contacts.length && !protection.bootId && !protection.groups?.length)
      delete previousNode.endProtection;
    if (movingProtection.length) (node.endProtection ??= { contacts: [] }).contacts.push(...movingProtection);
    if (movingGroups.length) ((node.endProtection ??= { contacts: [] }).groups ??= []).push(...movingGroups);
  }
  if (
    previousNode &&
    table.connectorTypeId &&
    !previousNode.endProtection?.contacts.some(({ terminalId }) => terminalId)
  )
    previousNode.style = "none";
  const title = table.title ?? "";
  table.title = titleMatchesName(title, owner)
    ? name + title.slice(owner.length)
    : title
      ? `${name} ${title}`
      : name;
  if (!previousNode && owner && owner !== name && doc.schematic?.[owner]) {
    doc.schematic[name] ??= doc.schematic[owner];
    delete doc.schematic[owner];
  }
  for (const contact of contacts) {
    contact.owner = name;
    contact.nodeId = nodeId;
    if (contact.cavity) contact.tableId = tableId;
  }
  for (const wire of doc.wires ?? []) {
    if (wire.toDisplay && moved.has(wire.to) && endpointConnector(wire.toDisplay) === owner)
      wire.toDisplay = name + wire.toDisplay.slice(owner.length);
  }
  // Use the canonical wire projections for both the linked and the remote contact tables.
  projectWiringToTables(doc);
  return true;
}

/** Remove the physical connector, retaining its individual conductors, their contacts and cable route. */
export function detachConnector(doc: HarnessDoc, name: string, nodeId?: string): boolean {
  const node = nodeId ? findNode(doc, nodeId) : doc.nodes.find((candidate) => candidate.name === name);
  if (node?.kind !== "connector" || node.style === "splice") return false;
  const changed = stripConnectorComponents(doc, node.id) || node.style !== "none" || !!node.mate;
  node.style = "none";
  delete node.mate;
  normalizeMates(doc);
  return changed;
}

interface MovePrepared {
  kept: End;
  old: End;
  target: End;
  wire: PhysicalWire | undefined;
  tables: CavityTable[];
  targetShared: boolean;
}

type MoveCheck =
  | { ok: false; outcome: RewireOutcome }
  | ({ ok: true; modelOnly: true; wire: PhysicalWire; modelContact: WireContact } & MovePrepared)
  | ({
      ok: true;
      modelOnly: false;
      fk: Found | null;
      fo: Found | null;
    } & MovePrepared);

function checkMoveWireEnd(
  doc: HarnessDoc,
  ends: readonly [string, string],
  moving: 0 | 1,
  to: string,
  wireId?: string,
): MoveCheck {
  const kept = parseEnd(ends[moving === 0 ? 1 : 0]);
  const old = parseEnd(ends[moving]);
  const target = parseEnd(to);
  if (!kept || !old || !target) return { ok: false, outcome: { ok: false, reason: "no-end" } };
  if (endLabel(target) === endLabel(old)) return { ok: false, outcome: { ok: false, reason: "unchanged" } };
  if (sameContact(target, kept)) return { ok: false, outcome: { ok: false, reason: "same-connector" } };

  const wire = doc.wires?.find((w) => w.id === wireId);
  if (wireId !== undefined && doc.wires && !wire)
    return { ok: false, outcome: { ok: false, reason: "no-end" } };
  const tables = cavityTables(doc);
  const targetShared = !!occupiedDestination(tables, target) || modelOnlyOccupant(doc, target);

  if (wire && !wire.sources?.length) {
    // A model-only wire has no table row to rewrite. Move its contact reference
    // directly and preserve the physical wire's identity and properties.
    const contact = doc.contacts?.find((c) => contactLabel(c) === endLabel(target));
    if (!contact) return { ok: false, outcome: { ok: false, reason: "no-end" } };
    return {
      ok: true,
      modelOnly: true,
      kept,
      old,
      target,
      wire,
      modelContact: contact,
      tables,
      targetShared,
    };
  }

  const fk = wireEndRow(tables, kept, wire);
  // with no row on the end that stays, the wire has to be kept on the new end
  if (!fk && !hasTable(tables, target)) return { ok: false, outcome: { ok: false, reason: "no-table" } };

  const fo = wireEndRow(tables, old, wire);
  if (wire && !fk && !fo) return { ok: false, outcome: { ok: false, reason: "no-end" } };
  return { ok: true, modelOnly: false, kept, old, target, wire, tables, targetShared, fk, fo };
}

/** Whether `moveWireEnd` would accept this move, without changing the document. */
export function canMoveWireEnd(
  doc: HarnessDoc,
  ends: readonly [string, string],
  moving: 0 | 1,
  to: string,
  prefer?: Prefer,
  wireId?: string,
): RewireOutcome {
  void prefer;
  const check = checkMoveWireEnd(doc, ends, moving, to, wireId);
  return check.ok ? { ok: true } : check.outcome;
}

/**
 * Moves one end of a wire to another cavity, or another connector.
 *
 * `ends` are the wire's two endpoints as the tables write them and `moving` is
 * which of them is picked up. The end that stays is re-pointed at the new place
 * and the new place at it; the cavity that was left lets go, taking nothing but
 * its own description with it: the colour, size and type belong to the wire and
 * go where it goes.
 */
export function moveWireEnd(
  doc: HarnessDoc,
  ends: readonly [string, string],
  moving: 0 | 1,
  to: string,
  prefer?: Prefer,
  wireId?: string,
): RewireOutcome {
  const check = checkMoveWireEnd(doc, ends, moving, to, wireId);
  if (!check.ok) return check.outcome;
  const { kept, old, target, wire, tables, targetShared } = check;

  if (check.modelOnly) {
    const contact = check.modelContact;
    if (moving === 0) {
      check.wire.from = contact.id;
      delete check.wire.fromTermination;
    } else {
      check.wire.to = contact.id;
      delete check.wire.toDisplay;
      delete check.wire.toTermination;
    }
    return { ok: true };
  }

  const { fk, fo } = check;
  const props = wireDetails(fk, fo);
  const unit = wireUnitOf(doc);

  if (fo) {
    const shared =
      !!wire && fo.ct.table.rows.filter((row) => cell(row, fo.ct.cols.cavity) === old.cavity).length > 1;
    clearEnd(fo, shared);
    if (wire) clearReleasedWireProjection(doc, fo.ct, fo.row, wire, true);
  }

  let far: Found | null;
  if (fk) {
    far = mirrorRow(doc, tables, fk, target, targetShared, wire);
    // the mirror may have been inserted before the kept row: re-read its index
    const fkIndex = fk.ct.table.rows.indexOf(fk.row);
    writeEnd(fk, target);
    for (const prop of PROPS) fill(fk, prop, props[prop], unit);
    autoLinkRow(doc, fk.ct.table.id, fkIndex, far?.row);
    // the far end fills in by linking, which leaves a dash where one was typed
    if (far) for (const prop of PROPS) fill(far, prop, props[prop], unit);
    fk.index = fkIndex;
  } else {
    const row = rowForWire(doc, tables, target, targetShared, wire);
    if (!row) return { ok: false, reason: "no-table" };
    far = row;
    writeEnd(row, kept);
    // the end that stays is a splice, which has no row: its side of the question is
    // the wire's own details, those of the cavity being left, which the window showed
    for (const prop of PROPS) {
      if (prefer === "start") overwrite(row, prop, props[prop], unit);
      else fill(row, prop, props[prop], unit);
    }
  }
  if (prefer) settleRows(fk, far, prefer, unit);
  if (wire) {
    // A one-way move can replace the only source row. Keep the new row with
    // the selected ID before the store reconciles the document.
    const sources: NonNullable<PhysicalWire["sources"]> = [];
    if (fk) sources.push({ tableId: fk.ct.table.id, row: fk.ct.table.rows.indexOf(fk.row) });
    if (far && destText(far) === endLabel(kept))
      sources.push({ tableId: far.ct.table.id, row: far.ct.table.rows.indexOf(far.row) });
    const previous = { ...wire };
    wire.sources = sources;
    if (targetShared) {
      // The independent destination row belongs to this physical wire. Carry
      // its canonical fields, including those absent from the source tables.
      const contact = doc.contacts?.find((c) => contactLabel(c) === endLabel(target));
      const oldContact = doc.contacts?.find((c) => contactLabel(c) === endLabel(old));
      if (contact && oldContact) {
        // Terminals belong to contacts. Leave the new endpoint's projection
        // empty so catalogue reconciliation uses its physical assignment.
        if (wire.from === oldContact.id) {
          wire.from = contact.id;
          delete wire.fromTermination;
        }
        if (wire.to === oldContact.id) {
          wire.to = contact.id;
          delete wire.toDisplay;
          delete wire.toTermination;
        }
        delete wire.ambiguous;
        const addedRows =
          far && destText(far) === endLabel(kept)
            ? [{ tableId: far.ct.table.id, row: far.ct.table.rows.indexOf(far.row) }]
            : [];
        projectWiringToTables(doc, { wire, previous, addedRows });
      }
    }
  }
  return { ok: true };
}

/**
 * Joins a wire to a cavity through a new splice instead of making one wire of
 * the two: the cavity that stays and the one the wire is dropped on each keep
 * their own colour and size and each send a wire to the splice. The splice is
 * put on the sheet where it is on the way, at the nearest junction between
 * the two connectors, so that both wires can be followed to it. When a branch
 * had to be split for that junction, `split` is the length it had, which the
 * split leaves for the person to write again on each half.
 */
export function connectViaSplice(
  doc: HarnessDoc,
  op: WireOp,
  to: string,
): RewireOutcome & { splice?: string; split?: string } {
  const { kept, old } = endsOfOp(op);
  const target = parseEnd(to);
  if (!kept?.cavity || !target?.cavity || (op.kind === "move" && !old))
    return { ok: false, reason: "no-end" };
  if (old && endLabel(target) === endLabel(old)) return { ok: false, reason: "unchanged" };
  if (sameContact(target, kept)) return { ok: false, reason: "same-connector" };

  const wireId = op.kind === "move" ? op.wireId : undefined;
  const wire = doc.wires?.find((w) => w.id === wireId);
  if (wireId !== undefined && doc.wires && !wire) return { ok: false, reason: "no-end" };
  const tables = cavityTables(doc);
  const fk = wireEndRow(tables, kept, wire);
  const ft = rowOf(tables, target);
  if (!fk || !ft) return { ok: false, reason: "no-table" };
  // the cavity that stays has its wire only when that wire is the one being moved
  const taken = wire
    ? occupiedDestination(tables, target)
    : destText(ft) || (op.kind === "new" ? destText(fk) : "") || pointedAt(tables, target, kept);
  if (taken) return { ok: false, reason: "occupied", other: taken };

  const fo = old ? wireEndRow(tables, old, wire) : null;
  const { name: splice, split } = addSpliceBetween(doc, kept.connector, target.connector);
  if (fo) clearEnd(fo);
  writeEnd(fk, { connector: splice });
  writeEnd(ft, { connector: splice });
  if (wire) wire.sources = [{ tableId: fk.ct.table.id, row: fk.index }];
  // the wire to the cavity dropped on is new, and so is the other one unless it
  // is a wire being moved, which keeps the cells it has as any moved wire does
  applyBirthDefaults(doc, ft.ct.table.id, ft.index);
  if (op.kind === "new") applyBirthDefaults(doc, fk.ct.table.id, fk.index);
  return split ? { ok: true, splice, split } : { ok: true, splice };
}

/**
 * A new splice on the sheet, on the way from one connector to the other: a
 * leaf off the first junction the bundle passes through, or off a junction put
 * in the middle of the first branch when it passes through none. When the two
 * connectors are not joined at all it is put by the first one and left for
 * the check to say that no branch reaches it. Returns the splice's name, and
 * the length of the branch it split, if it split one that had a length.
 */
function addSpliceBetween(doc: HarnessDoc, from: string, to: string): { name: string; split?: string } {
  const names = namedNodes(doc);
  const a = names.get(from);
  const b = names.get(to);
  let anchor: HNode | undefined;
  let split = "";
  const path = a && b ? findPath(doc, a.id, b.id) : null;
  if (a && path?.length) {
    const along = pathNodes(doc, a.id, path).slice(1, -1);
    anchor = along.map((id) => findNode(doc, id)).find((n) => n?.kind === "junction");
    const first = findSegment(doc, path[0] ?? "");
    if (!anchor && first) {
      const len = first.len.trim();
      anchor = splitSegment(doc, first, 0.5) ?? undefined;
      if (anchor) split = len;
    }
  }
  const at = anchor ?? a;
  const name = nextName(doc, "S");
  const node: HNode = {
    id: uid("n"),
    x: (at?.x ?? 0) + (anchor ? 0 : 80),
    y: (at?.y ?? 0) + 70,
    kind: "connector",
    name,
    style: "splice",
    refs: "",
  };
  doc.nodes.push(node);
  if (anchor) connectNodes(doc, anchor.id, node.id);
  return split ? { name, split } : { name };
}
