import { describe, expect, it } from "vitest";
import { connectorTypeChoices, connectorTypeForTable } from "@/core/connector-types";
import { emptyDoc } from "@/core/doc";
import { titleBlock } from "@/core/factories";
import { connectorProjectionsSize } from "@/core/schematic";
import type { Table } from "@/core/types";
import { t } from "@/i18n";
import { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH } from "@/render/connector-projections";
import { cellAt, cellRect, HEAD_ROW, ROW_H, tableSize, titleBlockLayout, TITLE_ROW } from "@/render/tables";

describe("formboard table layout", () => {
  it("keeps the projections between the title and the editable grid", () => {
    const doc = emptyDoc();
    const type = connectorTypeChoices(doc)[0]!;
    const table: Table = {
      id: "typed",
      x: 100,
      y: 80,
      kind: "table",
      title: "C1",
      head: ["PIN", "To"],
      rows: type.pins.map((pin) => [pin, ""]),
      connectorTypeId: type.id,
    };
    doc.tables = [table];
    const connectorType = connectorTypeForTable(doc, table);
    expect(connectorType).toBeDefined();
    const size = tableSize(table, doc.meta, t, connectorType);
    const headY = table.y + ROW_H + CONNECTOR_PROJECTIONS_HEIGHT;

    expect(size).toEqual({
      w: CONNECTOR_PROJECTIONS_WIDTH,
      h: ROW_H * (2 + table.rows.length) + CONNECTOR_PROJECTIONS_HEIGHT,
    });
    expect(cellRect(table, TITLE_ROW, 0, connectorType)).toEqual({
      x: table.x,
      y: table.y,
      w: size.w,
      h: ROW_H,
    });
    expect(cellAt(table, { x: table.x + 8, y: table.y + ROW_H }, connectorType)).toBeNull();
    expect(cellAt(table, { x: table.x + size.w - 8, y: headY - 1 }, connectorType)).toBeNull();
    expect(cellAt(table, { x: table.x + size.w - 8, y: headY }, connectorType)).toEqual({
      row: HEAD_ROW,
      col: 1,
    });

    const lastRow = table.rows.length - 1;
    const edgeCell = cellRect(table, lastRow, 1, connectorType)!;
    expect(edgeCell.x + edgeCell.w).toBeCloseTo(table.x + size.w);
    expect(edgeCell.y + edgeCell.h).toBe(table.y + size.h);
    expect(cellAt(table, { x: edgeCell.x + 2, y: edgeCell.y + 2 }, connectorType)).toEqual({
      row: lastRow,
      col: 1,
    });
    expect(cellAt(table, { x: edgeCell.x + 2, y: edgeCell.y + ROW_H }, connectorType)).toBeNull();

    table.rows[0]![0] = "unknown pin";
    const conflictingType = connectorTypeForTable(doc, table);
    expect(conflictingType).toBeUndefined();
    expect(cellRect(table, HEAD_ROW, 0, conflictingType)?.y).toBe(table.y + ROW_H);
  });

  it("reserves all three Aptiv projections and their note above the editable grid", () => {
    const doc = emptyDoc();
    const type = connectorTypeChoices(doc).find(({ id }) => id === "aptiv-33504115-black")!;
    const table: Table = {
      id: "aptiv",
      x: -180,
      y: 120,
      kind: "table",
      title: "C2",
      head: ["PIN", "To"],
      rows: type.pins.map((pin) => [pin, ""]),
      connectorTypeId: type.id,
    };
    doc.tables = [table];
    const activeType = connectorTypeForTable(doc, table)!;
    expect(activeType.topSide).toBeDefined();
    const projectionSize = connectorProjectionsSize(activeType);
    expect(projectionSize).toEqual({ w: 344, h: 696 });
    const size = tableSize(table, doc.meta, t, activeType);
    expect(size).toEqual({ w: 344, h: projectionSize.h + ROW_H * 26 });

    const gridY = table.y + ROW_H + projectionSize.h;
    for (const y of [table.y + ROW_H, table.y + ROW_H + 242, table.y + ROW_H + 484, gridY - 1]) {
      expect(cellAt(table, { x: table.x + 172, y }, activeType)).toBeNull();
    }
    expect(cellAt(table, { x: table.x + size.w - 8, y: gridY }, activeType)).toEqual({
      row: HEAD_ROW,
      col: 1,
    });
    const lastRow = cellRect(table, 23, 1, activeType)!;
    expect(lastRow.x + lastRow.w).toBeCloseTo(table.x + size.w);
    expect(lastRow.y + lastRow.h).toBe(table.y + size.h);
    expect(cellAt(table, { x: lastRow.x + 2, y: lastRow.y + 2 }, activeType)).toEqual({ row: 23, col: 1 });
  });

  it("preserves legacy table and title block geometry", () => {
    const { meta } = emptyDoc();
    const table: Table = {
      id: "legacy",
      x: -40,
      y: -20,
      kind: "table",
      title: "Таблица контактов",
      head: ["PIN", "Назначение"],
      rows: [["1", "Масса"]],
    };
    expect(tableSize(table, meta, t).h).toBe(ROW_H * 3);
    expect(cellAt(table, { x: table.x + 3, y: table.y + ROW_H })).toEqual({ row: HEAD_ROW, col: 0 });
    expect(cellRect(table, 0, 0)?.y).toBe(table.y + ROW_H * 2);

    const block = titleBlock(0, 0);
    const { W, H } = titleBlockLayout(meta, t);
    expect(tableSize(block, meta, t)).toEqual({ w: W, h: H });
    expect(cellAt(block, { x: 5, y: 5 })).toBeNull();
    expect(cellRect(block, 0, 0)).toBeNull();
  });
});
