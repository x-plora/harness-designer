import type { ProductionCell, ProductionTable } from "../src/core/production-types";

export const SHARED_TERMINAL_COLUMNS: Readonly<Record<"crimp" | "assembly", readonly string[]>>;

/** Pass a strictly increasing subset of source row indices to project a filtered table. */
export function projectProductionRows(
  table: ProductionTable,
  rowIndices?: readonly number[],
): { rowIndex: number; cells: { column: number; value: ProductionCell; rowSpan: number }[] }[];
