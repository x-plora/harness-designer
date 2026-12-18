import { DEST_RE, NOT_CONNECTED_RE, cavityTables, cell, resolveDest } from "./doc";
import type { HarnessDoc } from "./types";
import { updatePhysicalWire } from "./wire-edit";

interface ColourCell {
  row: string[];
  column: number | undefined;
}

/**
 * Changes a physical wire through the common editing procedure when its ID is
 * available. Old callers that supply only endpoint labels can still edit the
 * legacy rows, using the first matching declaration of a repeated pair.
 * Returns the number of applicable cells, or one for a model-only wire.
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
  if (wireId !== undefined && doc.wires) {
    const wire = doc.wires.find((candidate) => candidate.id === wireId);
    if (!wire) return 0;
    const changed = updatePhysicalWire(doc, wireId, { color });
    if (!changed && wire.color !== color.trim()) return 0;
    return (
      wire.sources?.filter(({ tableId, row }) =>
        tables.some(
          ({ table, cols }) => table.id === tableId && cols.color !== undefined && !!table.rows[row],
        ),
      ).length || 1
    );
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
