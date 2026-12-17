import { DEST_RE, NOT_CONNECTED_RE, cavityTables, cell, resolveDest } from "./doc";
import type { HarnessDoc } from "./types";

interface ColourCell {
  row: string[];
  column: number | undefined;
}

/**
 * Gives a wire a colour.
 *
 * A wire is not stored anywhere: it is what two cavity tables say about each
 * other, and each of them keeps its own colour cell. So recolouring one means
 * writing the cell at both ends, and `ends` are the endpoints as the tables
 * write them (`C3.2`). An end that is a splice or a bare connector has no
 * cavity and so no cell, and is skipped: the wire is still coloured by the end
 * that has one.
 *
 * Returns how many cells were written. For repeated rows of the same legacy
 * pair, the first matching colour cell represents that pair in the wire list.
 */
export function setWireColor(
  doc: HarnessDoc,
  ends: readonly string[],
  color: string,
  wireId?: string,
): number {
  const first = ends[0]?.trim();
  const second = ends[1]?.trim();
  if (ends.length !== 2 || !first || !second || first === second) return 0;

  const tables = cavityTables(doc);
  const wire = wireId ? doc.wires?.find((candidate) => candidate.id === wireId) : undefined;
  if (wire) {
    if (!wire.sources?.length) {
      wire.color = color;
      return 1;
    }
    let written = 0;
    for (const source of wire.sources) {
      const owner = tables.find(({ table }) => table.id === source.tableId);
      const column = owner?.cols.color;
      const row = owner?.table.rows[source.row];
      if (!row || column === undefined) continue;
      while (row.length <= column) row.push("");
      row[column] = color;
      written++;
    }
    if (written) wire.color = color;
    return written;
  }

  const cells: ColourCell[] = [];
  let hasWire = false;
  for (const [end, other] of [
    [first, second],
    [second, first],
  ] as const) {
    const match = DEST_RE.exec(end);
    const owner = match?.[1];
    const cavity = match?.[2];
    if (!owner || !cavity) continue;

    let exact: ColourCell | undefined;
    let empty: ColourCell | undefined;
    let cavityRows = 0;
    for (const { table, cols, owner: tableOwner } of tables) {
      if (tableOwner !== owner) continue;
      for (const row of table.rows) {
        if (cell(row, cols.cavity) !== cavity) continue;
        cavityRows++;
        const destination = resolveDest(row, cols);
        const raw = cell(row, cols.dest);
        const label = destination ? `${destination.connector}.${destination.cavity}` : raw;
        if (label === other && !NOT_CONNECTED_RE.test(label)) {
          if (!exact || (exact.column === undefined && cols.color !== undefined)) {
            exact = { row, column: cols.color };
          }
        } else if (!raw || NOT_CONNECTED_RE.test(raw)) {
          const pin = cell(row, cols.destPin);
          if (!pin || NOT_CONNECTED_RE.test(pin)) empty = { row, column: cols.color };
        }
      }
    }
    if (exact) hasWire = true;
    // A one-way wire can also use its opposite cavity's one unassigned row.
    const target = exact ?? (cavityRows === 1 ? empty : undefined);
    if (target) cells.push(target);
  }
  if (!hasWire) return 0;

  let written = 0;
  for (const { row, column } of cells) {
    if (column === undefined) continue;
    while (row.length <= column) row.push("");
    row[column] = color;
    written++;
  }
  return written;
}
