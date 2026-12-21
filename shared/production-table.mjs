/** Only physical-contact fields may be merged; every wire field retains its own cell. */
export const SHARED_TERMINAL_COLUMNS = Object.freeze({
  crimp: Object.freeze([
    "contact",
    "contactId",
    "terminal",
    "method",
    "description",
    "tool",
    "die",
    "heightMm",
    "widthMm",
    "maxWires",
    "source",
    "status",
  ]),
  assembly: Object.freeze([
    "connector",
    "housing",
    "cavity",
    "cavityState",
    "contactId",
    "terminal",
    "seal",
    "vacant",
    "secondaryLock",
    "boot",
    "instructions",
    "source",
    "status",
  ]),
});

function projectRow(table, rowIndex, sharedColumns, sharedSpan) {
  const cells = [];
  table.rows[rowIndex].forEach((value, column) => {
    const rowSpan = sharedColumns?.has(column) ? sharedSpan : 1;
    if (rowSpan) cells.push({ column, value, rowSpan });
  });
  return { rowIndex, cells };
}

/** Project the visible rows in source order, moving the merged cell to the first visible member. */
export function projectProductionRows(table, rowIndices = Array.from(table.rows.keys())) {
  const groups = table.sharedTerminalGroups ?? [];
  const rows = [];
  let groupIndex = 0;
  let index = 0;
  while (index < rowIndices.length) {
    const rowIndex = rowIndices[index];
    while (
      groupIndex < groups.length &&
      groups[groupIndex].startRow + groups[groupIndex].rowCount <= rowIndex
    )
      groupIndex++;
    const group = groups[groupIndex];
    if (!group || rowIndex < group.startRow) {
      rows.push(projectRow(table, rowIndex));
      index++;
      continue;
    }

    const sharedColumns = new Set(group.columns);
    let end = index + 1;
    while (end < rowIndices.length && rowIndices[end] < group.startRow + group.rowCount) end++;
    rows.push(projectRow(table, rowIndex, sharedColumns, end - index));
    for (index++; index < end; index++) rows.push(projectRow(table, rowIndices[index], sharedColumns, 0));
  }
  return rows;
}
