import type { ProductionCell, ProductionColumn, ProductionSharedTerminalGroup } from "./production-types";

/** Record a physical group without suppressing any of its per-wire row data. */
export function appendSharedTerminalRows(
  rows: ProductionCell[][],
  groups: ProductionSharedTerminalGroup[],
  columns: readonly ProductionColumn[],
  commonColumnIds: readonly string[],
  memberRows: ProductionCell[][],
  label: string,
): void {
  if (memberRows.length >= 2) {
    const sharedColumns = columns.flatMap(({ id }, index) =>
      commonColumnIds.includes(id) && memberRows.every((row) => row[index] === memberRows[0]![index])
        ? [index]
        : [],
    );
    if (sharedColumns.length) {
      groups.push({ startRow: rows.length, rowCount: memberRows.length, columns: sharedColumns, label });
    }
  }
  rows.push(...memberRows);
}
