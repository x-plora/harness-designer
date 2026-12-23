import { applyWireDefaults } from "./defaults";
import { columnUnit, sameSize, sizeAcross, wireUnitOf } from "./wiresize";
import {
  NOT_CONNECTED_RE,
  cavityTables,
  cell,
  isAutoLinkEnabled,
  resolveDest,
  tableColumns,
  writeDest,
} from "./doc";
import type { CavityTable } from "./doc";
import type { HarnessDoc, PhysicalWire, Table, WireUnit } from "./types";

/**
 * Automatic mutual linking between cavity tables.
 *
 * Filling cavity 1 of C1 with destination C3 pin 3 fills cavity 3 of C3 with
 * destination C1 pin 1 and with the same wire properties (colour, section and type).
 * There is only one wire: the two tables describe its two ends, and keeping
 * them in step by hand is the work this function removes.
 *
 * Two principles drive the implementation:
 * 1. data the user already entered is never overwritten with something else: if
 *    the target cavity points elsewhere a conflict is reported and nothing is
 *    touched, because silently losing a link is worse than not creating one;
 * 2. a table with tracking disabled neither writes nor is written to: it stays
 *    an isolated note.
 */

export type AutoLinkStatus =
  /** the target cavity was filled in */
  | "linked"
  /** the link already existed: wire properties were brought in step */
  | "already"
  /** the link already existed and colour, section or type were updated at the other end */
  | "updated"
  /** the target cavity points at another connector: left untouched */
  | "conflict"
  /** the row states no usable destination */
  | "no-destination"
  /** the source table has tracking disabled */
  | "source-disabled"
  /** the target table has tracking disabled */
  | "target-disabled"
  /** the sheet has no cavity table for the target connector */
  | "no-target-table"
  /** the source table cannot be traced back to a connector */
  | "no-owner";

export interface AutoLinkResult {
  status: AutoLinkStatus;
  /** source connector and source cavity */
  from?: string;
  /** requested destination, in readable form ("C3.3") */
  to?: string;
  /** id of the table that was changed */
  targetTableId?: string;
  /** destination already in place that prevented the link */
  conflictWith?: string;
  /** true if the target cavity had no row and one was added */
  rowCreated?: boolean;
  /** properties brought in step at the other end, to report back to the user */
  updatedFields?: ("color" | "section" | "type")[];
}

const label = (connector: string, cavity: string): string => `${connector}.${cavity}`;

/** Minimum width so that every recognized column can be written to. */
function padRow(row: string[], width: number): string[] {
  while (row.length < width) row.push("");
  return row;
}

const tableWidth = (table: Table): number =>
  Math.max(table.head?.length ?? 0, ...table.rows.map((r) => r.length), 1);

/**
 * Inserts a row for a missing cavity while keeping numeric order, so the table
 * does not fall out of sequence when pins are filled in at random.
 */
export function insertCavityRow(doc: HarnessDoc, target: CavityTable, cavity: string): string[] {
  const row = padRow([], tableWidth(target.table));
  row[target.cols.cavity] = cavity;

  const asNumber = Number.parseInt(cavity, 10);
  let at = target.table.rows.length;
  if (Number.isFinite(asNumber)) {
    const index = target.table.rows.findIndex((r) => {
      const value = Number.parseInt(cell(r, target.cols.cavity), 10);
      return Number.isFinite(value) && value > asNumber;
    });
    if (index >= 0) at = index;
  }
  target.table.rows.splice(at, 0, row);
  // Linking several rows in one edit must see the current projection indices.
  for (const wire of doc.wires ?? []) {
    for (const source of wire.sources ?? []) {
      if (source.tableId === target.table.id && source.row >= at) source.row++;
    }
  }
  return row;
}

/**
 * Brings one wire property in step at the other end.
 *
 * With `overwrite` false only empty cells are filled; with `overwrite` true the
 * source value wins. The distinction matters: until both ends confirm the link,
 * data the user already wrote is left alone; once both ends do declare
 * themselves linked they describe the same physical wire, which has a single
 * colour and a single section, and the latest edit is the right one.
 *
 * Returns true if anything changed.
 */
function alignField(
  from: string[],
  to: string[],
  sourceCol: number | undefined,
  targetCol: number | undefined,
  overwrite: boolean,
  size?: { from: string | undefined; to: string | undefined; unit: WireUnit },
): boolean {
  if (sourceCol === undefined || targetCol === undefined) return false;
  const value = cell(from, sourceCol);
  if (!value) return false;
  const current = cell(to, targetCol);
  // a size is the same one however each column writes it: "1.5" under
  // "Section (mm²)" is "1.5 mm²" under "Section"
  const same = size
    ? sameSize(value, columnUnit(size.from, size.unit), current, columnUnit(size.to, size.unit))
    : current === value;
  if (same) return false;
  // a dash is a cell with nothing in it: it does not hold the other end's value back
  if (current && !overwrite && !NOT_CONNECTED_RE.test(current)) return false;
  padRow(to, targetCol + 1);
  to[targetCol] = size ? sizeAcross(value, size.from, size.to, size.unit) : value;
  return true;
}

const headingOf = (ct: CavityTable, col: number | undefined): string | undefined =>
  col === undefined ? undefined : ct.table.head?.[col];

/** A source index may be temporarily stale while a row is inserted or a
 * destination is edited. Verify the declaration against the physical ends. */
function projectedWire(doc: HarnessDoc, ct: CavityTable, index: number): PhysicalWire | undefined {
  const row = ct.table.rows[index];
  if (!row) return undefined;
  const cavity = cell(row, ct.cols.cavity);
  const dest = resolveDest(row, ct.cols);
  if (!cavity || !dest) return undefined;
  const from = doc.contacts?.find((contact) => contact.owner === ct.owner && contact.cavity === cavity);
  const to = doc.contacts?.find(
    (contact) => contact.owner === dest.connector && contact.cavity === dest.cavity,
  );
  if (!from || !to) return undefined;
  return doc.wires?.find(
    (wire) =>
      ((wire.from === from.id && wire.to === to.id) || (wire.from === to.id && wire.to === from.id)) &&
      wire.sources?.some(({ tableId, row }) => tableId === ct.table.id && row === index),
  );
}

/** Find the confirmed mirror first, then a free row of the needed cavity, and
 * never adopt a row owned by another wire when nothing free is left. */
function mirrorCandidate(
  doc: HarnessDoc,
  source: CavityTable,
  rowIndex: number,
  target: CavityTable,
  cavity: string,
): { row?: string[]; foreign: boolean } {
  const wire = projectedWire(doc, source, rowIndex);
  const sameTable = target.table.id === source.table.id;
  const linked =
    wire && !wire.ambiguous
      ? wire.sources?.find(
          ({ tableId, row }) =>
            tableId === target.table.id &&
            !(sameTable && row === rowIndex) &&
            projectedWire(doc, target, row)?.id === wire.id,
        )
      : undefined;
  if (linked) {
    const row = target.table.rows[linked.row];
    if (row) return { row, foreign: false };
  }
  const free = target.table.rows.findIndex(
    (candidate, index) =>
      cell(candidate, target.cols.cavity) === cavity &&
      !(sameTable && index === rowIndex) &&
      !cell(candidate, target.cols.dest) &&
      !cell(candidate, target.cols.destPin),
  );
  if (free >= 0) return { row: target.table.rows[free], foreign: false };
  const fallback = target.table.rows.findIndex(
    (candidate, index) =>
      cell(candidate, target.cols.cavity) === cavity && !(sameTable && index === rowIndex),
  );
  if (fallback < 0) return { row: undefined, foreign: false };
  const owner = projectedWire(doc, target, fallback);
  return { row: target.table.rows[fallback], foreign: !!owner && owner.id !== wire?.id };
}

/**
 * Applies mutual linking for one row. Mutates the document, so it must be
 * called from inside a store edit.
 */
export function autoLinkRow(
  doc: HarnessDoc,
  tableId: string,
  rowIndex: number,
  /** Explicit mirror row for a schematic operation on a shared contact. */
  mirror?: string[],
): AutoLinkResult {
  const tables = cavityTables(doc);
  const source = tables.find((c) => c.table.id === tableId);
  if (!source) return { status: "no-owner" };
  if (!isAutoLinkEnabled(source.table)) return { status: "source-disabled" };

  const row = source.table.rows[rowIndex];
  if (!row) return { status: "no-destination" };

  const cavity = cell(row, source.cols.cavity);
  const dest = resolveDest(row, source.cols);
  if (!cavity || !dest) return { status: "no-destination" };

  const from = label(source.owner, cavity);
  const to = label(dest.connector, dest.cavity);

  const target = tables.find((c) => c.owner === dest.connector);
  if (!target) return { status: "no-target-table", from, to };
  if (!isAutoLinkEnabled(target.table)) return { status: "target-disabled", from, to };

  const candidate = mirror
    ? { row: mirror, foreign: false }
    : mirrorCandidate(doc, source, rowIndex, target, dest.cavity);
  let created = false;
  let targetRow = candidate.row;
  if (!targetRow) {
    targetRow = insertCavityRow(doc, target, dest.cavity);
    created = true;
  }

  const existing = resolveDest(targetRow, target.cols);
  const raw = cell(targetRow, target.cols.dest);
  if (
    candidate.foreign ||
    (existing && (existing.connector !== source.owner || existing.cavity !== cavity)) ||
    (!existing && raw && !NOT_CONNECTED_RE.test(raw))
  ) {
    return {
      status: "conflict",
      from,
      to,
      targetTableId: target.table.id,
      conflictWith: existing ? label(existing.connector, existing.cavity) : raw || to,
    };
  }

  // link confirmed by both ends: from here on they describe the same wire
  const already = !!existing;
  if (!already) writeDest(targetRow, target.cols, { connector: source.owner, cavity });

  // A newly linked projection belongs to this physical wire immediately,
  // including when AutoLinkAll visits the mirror later in the same edit.
  const wire = projectedWire(doc, source, rowIndex);
  const targetIndex = target.table.rows.indexOf(targetRow);
  if (
    wire &&
    !wire.ambiguous &&
    targetIndex >= 0 &&
    !wire.sources?.some(({ tableId, row }) => tableId === target.table.id && row === targetIndex)
  ) {
    (wire.sources ??= []).push({ tableId: target.table.id, row: targetIndex });
  }

  const updatedFields: ("color" | "section" | "type")[] = [];
  if (alignField(row, targetRow, source.cols.color, target.cols.color, already)) updatedFields.push("color");
  const sizes = {
    from: headingOf(source, source.cols.section),
    to: headingOf(target, target.cols.section),
    unit: wireUnitOf(doc),
  };
  if (alignField(row, targetRow, source.cols.section, target.cols.section, already, sizes)) {
    updatedFields.push("section");
  }
  if (alignField(row, targetRow, source.cols.type, target.cols.type, already)) updatedFields.push("type");
  // function is a description, not a physical property: never overwritten
  alignField(row, targetRow, source.cols.func, target.cols.func, false);

  const changed = already && updatedFields.length > 0;
  return {
    status: changed ? "updated" : already ? "already" : "linked",
    from,
    to,
    targetTableId: target.table.id,
    ...(created ? { rowCreated: true } : {}),
    ...(updatedFields.length ? { updatedFields } : {}),
  };
}

/**
 * Realigns the whole document. Useful after a CSV import, or when tracking is
 * switched back on for a table that fell behind.
 */
export function autoLinkAll(doc: HarnessDoc): AutoLinkResult[] {
  const results: AutoLinkResult[] = [];
  for (const { table } of cavityTables(doc)) {
    if (!isAutoLinkEnabled(table)) continue;
    // length is read on every pass: a row can be born during the loop
    for (let i = 0; i < table.rows.length; i++) {
      const result = autoLinkRow(doc, table.id, i);
      if (result.status === "linked" || result.status === "updated" || result.status === "conflict") {
        results.push(result);
      }
    }
  }
  return results;
}

/** True if the given row holds a destination that tracking would act on. */
export function rowHasDestination(table: Table, rowIndex: number): boolean {
  const cols = tableColumns(table);
  const row = table.rows[rowIndex];
  return !!row && !!cell(row, cols.cavity) && !!resolveDest(row, cols);
}

/**
 * Gives the wire a row has just been given its starting colour, size and type,
 * from the drawing's defaults. Called where a wire is born, once the link is
 * made: a destination typed into an empty cell. Never by the linking itself,
 * which runs after every edit and would fill again a cell somebody emptied.
 * Mutates the document, so it must be called from inside a store edit.
 */
export function applyBirthDefaults(doc: HarnessDoc, tableId: string, rowIndex: number): void {
  if (!doc.defaults) return;
  const tables = cavityTables(doc);
  const source = tables.find((c) => c.table.id === tableId);
  const row = source?.table.rows[rowIndex];
  if (!source || !row) return;
  const dest = resolveDest(row, source.cols);
  const target = dest ? tables.find((c) => c.owner === dest.connector) : undefined;
  const candidate = dest && target ? mirrorCandidate(doc, source, rowIndex, target, dest.cavity) : undefined;
  const farRow = candidate && !candidate.foreign ? candidate.row : undefined;
  const reverse = target && farRow ? resolveDest(farRow, target.cols) : null;
  applyWireDefaults(
    { row, cols: source.cols, head: source.table.head },
    target &&
      farRow &&
      reverse?.connector === source.owner &&
      reverse.cavity === cell(row, source.cols.cavity)
      ? { row: farRow, cols: target.cols, head: target.table.head }
      : null,
    doc.defaults,
    wireUnitOf(doc),
  );
}
