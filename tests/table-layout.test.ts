import { describe, expect, it } from "vitest";
import { connectorTypeChoices, connectorTypeForTable } from "@/core/connector-types";
import { emptyDoc } from "@/core/doc";
import { titleBlock } from "@/core/factories";
import {
  CONNECTOR_PROJECTION_GAP,
  CONNECTOR_PROJECTION_MARGIN,
  CONNECTOR_PROJECTION_PANEL_HEIGHT,
  CONNECTOR_PROJECTION_PANEL_WIDTH,
  CONNECTOR_PROJECTIONS_THREE_WIDTH,
  connectorProjectionsSize,
} from "@/core/schematic";
import type { HNode, Table } from "@/core/types";
import { t } from "@/i18n";
import { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH } from "@/render/connector-projections";
import { cellAt, cellRect, HEAD_ROW, ROW_H, tableSize, titleBlockLayout, TITLE_ROW } from "@/render/tables";
import { layoutTableEndProtection } from "@/render/connector-end-protection";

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

  it("reserves all three Aptiv projections on one row above the editable grid", () => {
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
    expect(CONNECTOR_PROJECTION_PANEL_WIDTH).toBe(180);
    expect(CONNECTOR_PROJECTION_PANEL_HEIGHT).toBe(140);
    expect(projectionSize).toEqual({ w: CONNECTOR_PROJECTIONS_THREE_WIDTH, h: CONNECTOR_PROJECTIONS_HEIGHT });
    const size = tableSize(table, doc.meta, t, activeType);
    expect(size).toEqual({ w: CONNECTOR_PROJECTIONS_THREE_WIDTH, h: projectionSize.h + ROW_H * 26 });

    const gridY = table.y + ROW_H + projectionSize.h;
    for (let view = 0; view < 3; view++) {
      const x =
        table.x +
        CONNECTOR_PROJECTION_MARGIN +
        view * (CONNECTOR_PROJECTION_PANEL_WIDTH + CONNECTOR_PROJECTION_GAP) +
        CONNECTOR_PROJECTION_PANEL_WIDTH / 2;
      for (const y of [table.y + ROW_H, gridY - 1]) {
        expect(cellAt(table, { x, y }, activeType)).toBeNull();
      }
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

  it("includes the protection header in table geometry, hit tests and editor placement with or without projections", () => {
    const doc = emptyDoc();
    const type = connectorTypeChoices(doc).find(({ id }) => id === "aptiv-33504115-black")!;
    const node: HNode = {
      id: "C1",
      name: "C1",
      kind: "connector",
      style: "pin",
      refs: "",
      x: 0,
      y: 0,
      endProtection: { bootId: "RTI-102M", contacts: [] },
    };
    const table: Table = {
      id: "protected",
      x: -180,
      y: 120,
      kind: "table",
      title: "C1",
      node: node.id,
      head: ["Cavity", "Dest"],
      rows: [["A1", ""]],
      connectorTypeId: type.id,
    };
    doc.nodes = [node];
    doc.tables = [table];
    const protection = layoutTableEndProtection(doc, table, t)!;
    const projections = connectorProjectionsSize(type);
    const withBoth = tableSize(table, doc.meta, t, type, protection);
    expect(withBoth).toEqual({
      w: projections.w + protection.w,
      h: ROW_H * 3 + Math.max(projections.h, protection.h),
    });
    const check = (connectorType?: typeof type) => {
      const size = tableSize(table, doc.meta, t, connectorType, protection);
      const gridY = table.y + size.h - 2 * ROW_H;
      expect(cellRect(table, HEAD_ROW, 0, connectorType, protection)?.y).toBe(gridY);
      expect(cellAt(table, { x: table.x + size.w - 8, y: gridY - 1 }, connectorType, protection)).toBeNull();
      expect(cellAt(table, { x: table.x + size.w - 8, y: gridY }, connectorType, protection)).toEqual({
        row: HEAD_ROW,
        col: 1,
      });
      const last = cellRect(table, 0, 1, connectorType, protection)!;
      expect(last.y + last.h).toBe(table.y + size.h);
      expect(last.x + last.w).toBeCloseTo(table.x + size.w);
    };
    check(type);

    delete table.connectorTypeId;
    expect(tableSize(table, doc.meta, t, undefined, protection)).toEqual({
      w: protection.w,
      h: ROW_H * 3 + protection.h,
    });
    check();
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
