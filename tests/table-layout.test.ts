import { DOMImplementation, DOMParser, type Element as XmlElement } from "@xmldom/xmldom";
import { describe, expect, it, vi } from "vitest";
import { connectorTypeChoices, connectorTypeForTable } from "@/core/connector-types";
import { emptyDoc } from "@/core/doc";
import { DEFAULT_FIND_OPTIONS, findAll, replaceAt } from "@/core/find";
import { projectTerminationTable } from "@/core/termination-table";
import { titleBlock } from "@/core/factories";
import { connectorProjectionPanel, connectorProjectionsSize } from "@/core/schematic";
import type { HNode, Table } from "@/core/types";
import { getLocale, setLocale, t } from "@/i18n";
import { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH } from "@/render/connector-projections";
import {
  cellAt,
  cellRect,
  drawTable,
  FONT,
  HEAD_ROW,
  ROW_H,
  tableColumnWidths,
  tableRowsBounds,
  tableSize,
  titleBlockLayout,
  TITLE_ROW,
} from "@/render/tables";
import { SVGNS, textWidth } from "@/render/svg";
import { layoutTableEndProtection } from "@/render/connector-end-protection";

describe("formboard table layout", () => {
  it.each([false, true])(
    "sorts untyped contact rows naturally (attached=%s) without moving stored cells",
    (attached) => {
      const doc = emptyDoc();
      const table: Table = {
        id: "c1",
        x: 25,
        y: 40,
        kind: "table",
        title: "C1",
        head: ["Cavity", "To", "Function"],
        rows: ["", "A10", "10", "B1", "2", "A2", "A", "1", "A1", "B", "A2", " "].map((label, index) => [
          label,
          "",
          `Signal ${index}`,
        ]),
        ...(attached ? { node: "node" } : {}),
      };
      if (attached)
        doc.nodes = [{ id: "node", name: "C1", kind: "connector", style: "plug", refs: "", x: 0, y: 0 }];
      doc.tables = [table];
      const before = JSON.stringify(doc);
      const storedLabels = table.rows.map((row) => row[0]);
      const rows = [7, 4, 2, 6, 8, 5, 10, 1, 9, 3, 0, 11];
      const layout = layoutTableEndProtection(doc, table, t)!;
      expect(layout).toMatchObject({ w: 0, h: 0, items: [] });
      expect(layout.rows?.map(({ row }) => row)).toEqual(rows);
      for (const [index, row] of rows.entries()) {
        const rect = cellRect(table, row, 0, undefined, layout)!;
        expect(rect.y).toBe(table.y + (index + 2) * ROW_H);
        expect(cellAt(table, { x: rect.x + 1, y: rect.y + 1 }, undefined, layout)).toEqual({ row, col: 0 });
      }
      const root = new DOMImplementation().createDocument(SVGNS, "svg", null).documentElement!;
      drawTable(
        table,
        doc.meta,
        t,
        root as unknown as Element,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        layout,
      );
      expect(
        Array.from(root.getElementsByTagName("rect"))
          .filter(
            (rect) => rect.getAttribute("data-col") === "0" && Number(rect.getAttribute("data-row")) >= 0,
          )
          .map((rect) => Number(rect.getAttribute("data-row"))),
      ).toEqual(rows);
      const hits = findAll(doc, "Signal", DEFAULT_FIND_OPTIONS);
      expect(hits.map((hit) => (hit.kind === "cell" ? hit.row : -1))).toEqual(rows);
      expect(JSON.stringify(doc)).toBe(before);
      expect(replaceAt(doc, hits[0]!, "Signal", "Renamed", DEFAULT_FIND_OPTIONS)).toBe(true);
      expect(table.rows[7]?.[2]).toBe("Renamed 7");
      expect(table.rows[0]?.[2]).toBe("Signal 0");
      expect(table.rows.map((row) => row[0])).toEqual(storedLabels);
    },
  );

  it("uses the same sorted row projection with typed connectors and leaves non-contact tables in their stored order", () => {
    const doc = emptyDoc();
    const type = connectorTypeChoices(doc).find(({ id }) => id === "dc-sm-4p-panel")!;
    const table: Table = {
      id: "c4",
      x: 0,
      y: 0,
      kind: "table",
      title: "C4",
      node: "node",
      connectorTypeId: type.id,
      head: ["Cavity", "To"],
      rows: ["1", "3", "2", "4"].map((pin) => [pin, ""]),
    };
    doc.nodes = [{ id: "node", name: "C4", kind: "connector", style: "plug", refs: "", x: 0, y: 0 }];
    doc.tables = [table];
    const layout = layoutTableEndProtection(doc, table, t)!;
    expect(layout.rows?.map(({ row }) => row)).toEqual([0, 2, 1, 3]);
    const connector = connectorTypeForTable(doc, table);
    expect(connector?.pins).toEqual(["1", "2", "3", "4"]);
    const rect = cellRect(table, 2, 0, connector, layout)!;
    expect(cellAt(table, { x: rect.x + 1, y: rect.y + 1 }, connector, layout)).toEqual({ row: 2, col: 0 });
    const notes = {
      ...table,
      id: "notes",
      head: ["Order", "Note"],
      rows: [
        ["10", ""],
        ["2", ""],
      ],
    };
    expect(layoutTableEndProtection(doc, notes, t)).toBeUndefined();
    expect(projectTerminationTable(doc, notes, t).rows.map(({ row }) => row)).toEqual([0, 1]);
  });

  it("measures localized column labels and protected terminations for the same hit geometry", () => {
    const doc = emptyDoc();
    const table: Table = {
      id: "c1",
      x: 25,
      y: 40,
      kind: "table",
      title: "C1",
      head: ["cavity", "section:mm2", "wire-type", "termination", "dest", "pin", "Custom heading"],
      rows: [["A", "", "", "G155", "", "", ""]],
    };
    const display = "G155 + Изол. штыря + ТУТсК 4/1 чёрная";
    const protection = { w: 0, h: 0, items: [], terminations: new Map([[0, display]]) };
    const before = JSON.stringify(table);
    const locale = getLocale();
    try {
      for (const language of ["ru", "en", "it"] as const) {
        setLocale(language);
        const widths = tableColumnWidths(table, t, protection);
        expect(widths[1]).toBe(textWidth(`${t("table.head.section")} (mm²)`, FONT, true) + 14);
        expect(widths[2]).toBe(textWidth(t("table.head.type"), FONT, true) + 14);
        expect(widths[6]).toBe(textWidth("Custom heading", FONT, true) + 14);
        expect(widths[3]).toBeGreaterThan(tableColumnWidths(table)[3]!);
        expect(widths[3]).toBe(textWidth(display, FONT) + 14);
        const size = tableSize(table, doc.meta, t, undefined, protection);
        const rect = cellRect(table, 0, 3, undefined, protection, t)!;
        const end = cellRect(table, 0, 6, undefined, protection, t)!;
        expect(end.x + end.w).toBeCloseTo(table.x + size.w);
        expect(cellAt(table, { x: rect.x + rect.w - 1, y: rect.y + 2 }, undefined, protection, t)).toEqual({
          row: 0,
          col: 3,
        });
        expect(JSON.stringify(table)).toBe(before);
      }
    } finally {
      setLocale(locale);
    }
  });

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
    expect(connectorProjectionsSize(connectorType!)).toEqual({ w: 256, h: 145 });
    expect([0, 1].map(connectorProjectionPanel)).toEqual([
      { x: 8, y: 0, w: 114, h: 108 },
      { x: 134, y: 0, w: 114, h: 108 },
    ]);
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
    expect(tableRowsBounds(table, [lastRow], connectorType)).toEqual({
      x: table.x,
      y: edgeCell.y,
      w: size.w,
      h: ROW_H,
    });
    expect(tableRowsBounds(table, [0, lastRow], connectorType)).toEqual({
      x: table.x,
      y: headY + ROW_H,
      w: size.w,
      h: table.rows.length * ROW_H,
    });
    expect(tableRowsBounds(table, [], connectorType)).toBeNull();
    expect(tableRowsBounds(table, [table.rows.length], connectorType)).toBeNull();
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

  it("reserves all three Aptiv projections above the editable grid", () => {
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
    expect(projectionSize).toEqual({ w: 382, h: 145 });
    const panels = [0, 1, 2].map(connectorProjectionPanel);
    expect(panels).toEqual([
      { x: 8, y: 0, w: 114, h: 108 },
      { x: 134, y: 0, w: 114, h: 108 },
      { x: 260, y: 0, w: 114, h: 108 },
    ]);
    const size = tableSize(table, doc.meta, t, activeType);
    expect(size).toEqual({ w: 382, h: projectionSize.h + ROW_H * 26 });

    const gridY = table.y + ROW_H + projectionSize.h;
    for (const panel of panels) {
      for (const y of [table.y + ROW_H, table.y + ROW_H + 70, gridY - 1]) {
        expect(cellAt(table, { x: table.x + panel.x + panel.w / 2, y }, activeType)).toBeNull();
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

  it("fits the E34 boot and terminal cards side by side when the columns provide enough room", () => {
    const doc = emptyDoc();
    const type = connectorTypeChoices(doc).find(({ id }) => id === "te-282191-1")!;
    const node: HNode = {
      id: "E34",
      name: "E34",
      kind: "connector",
      style: "pin",
      refs: "",
      x: 0,
      y: 0,
      endProtection: {
        bootId: "RTI-102M",
        contacts: [
          { contactId: "1", terminalId: "929937-1" },
          { contactId: "2", terminalId: "929937-1" },
        ],
      },
    };
    const table: Table = {
      id: "protected",
      x: 90,
      y: 120,
      kind: "table",
      title: node.name,
      node: node.id,
      connectorTypeId: type.id,
      head: ["Cavity", "termination", "Dest"],
      rows: type.pins.map((pin) => [pin, "", ""]),
    };
    doc.nodes = [node];
    doc.tables = [table];
    doc.contacts = type.pins.map((cavity) => ({ id: cavity, owner: node.name, nodeId: node.id, cavity }));

    const protection = layoutTableEndProtection(doc, table, t)!;
    expect(protection.items.map(({ productId, quantity, w, h }) => ({ productId, quantity, w, h }))).toEqual([
      { productId: "RTI-102M", quantity: 1, w: 240, h: 101 },
      { productId: "929937-1", quantity: 2, w: 240, h: 116 },
    ]);
    expect(protection.w).toBe(256);
    expect(protection.h).toBe(237);

    const xml = new DOMImplementation().createDocument(SVGNS, "svg", null);
    vi.stubGlobal("DOMParser", DOMParser);
    vi.stubGlobal("document", {
      documentElement: xml.documentElement,
      createElementNS: xml.createElementNS.bind(xml),
      createElement: () => ({ getContext: () => null }),
    });
    const narrow = table;
    const wide: Table = {
      ...table,
      head: [...table.head!, "Function", "Notes", "Custom"],
      rows: table.rows.map((row) => [...row, "W".repeat(60), "W".repeat(60), "W".repeat(60)]),
    };
    try {
      for (const activeType of [type, undefined]) {
        const projections = activeType ? connectorProjectionsSize(activeType) : { w: 0, h: 0 };
        for (const displayedTable of [narrow, wide]) {
          const sideBySide = displayedTable === wide;
          const packedWidth = sideBySide ? 500 : 256;
          const packedHeight = sideBySide ? 132 : 237;
          const headerWidth = projections.w + packedWidth;
          const headerHeight = Math.max(projections.h, packedHeight);
          const naturalWidth = tableColumnWidths(displayedTable, t, protection).reduce((a, b) => a + b, 0);
          const expectedWidth = Math.max(naturalWidth, projections.w + 256);
          const size = tableSize(displayedTable, doc.meta, t, activeType, protection);
          expect(size).toEqual({ w: expectedWidth, h: headerHeight + ROW_H * (2 + table.rows.length) });
          const headY = table.y + ROW_H + headerHeight;
          expect(cellRect(displayedTable, HEAD_ROW, 0, activeType, protection)?.y).toBe(headY);
          expect(cellAt(displayedTable, { x: table.x + 1, y: headY - 1 }, activeType, protection)).toBeNull();
          expect(cellAt(displayedTable, { x: table.x + 1, y: headY }, activeType, protection)).toEqual({
            row: HEAD_ROW,
            col: 0,
          });
          const lastRow = table.rows.length - 1;
          const lastCol = displayedTable.head!.length - 1;
          const lastCell = cellRect(displayedTable, lastRow, lastCol, activeType, protection)!;
          expect(lastCell.x + lastCell.w).toBeCloseTo(table.x + size.w);
          expect(lastCell.y + lastCell.h).toBe(table.y + size.h);
          expect(
            cellAt(displayedTable, { x: lastCell.x + 1, y: lastCell.y + 1 }, activeType, protection),
          ).toEqual({ row: lastRow, col: lastCol });
          expect(tableRowsBounds(displayedTable, [0, lastRow], activeType, protection)).toEqual({
            x: table.x,
            y: headY + ROW_H,
            w: size.w,
            h: table.rows.length * ROW_H,
          });

          const svg = xml.createElementNS(SVGNS, "svg");
          drawTable(
            displayedTable,
            doc.meta,
            t,
            svg as unknown as Element,
            undefined,
            undefined,
            undefined,
            false,
            activeType,
            protection,
          );
          const groups = Array.from(svg.getElementsByTagNameNS(SVGNS, "g"));
          const header = groups.find((group) => group.getAttribute("data-table-end-protection") === "true")!;
          const headerX = (expectedWidth - headerWidth) / 2;
          expect(header.getAttribute("transform")).toBe(`translate(${headerX + projections.w},${ROW_H})`);
          const views = groups.filter((group) => group.hasAttribute("data-connector-view"));
          expect(views.map((view) => view.getAttribute("transform"))).toEqual(
            activeType ? ["translate(8,0)", "translate(134,0)"] : [],
          );
          if (activeType)
            expect((views[0]!.parentNode as XmlElement).getAttribute("transform")).toBe(
              `translate(${headerX},${ROW_H})`,
            );
          const cards = groups.filter((group) => group.hasAttribute("data-end-protection-part"));
          expect(cards.map((card) => card.getAttribute("data-end-protection-part"))).toEqual([
            "RTI-102M",
            "929937-1",
          ]);
          expect(cards.map((card) => card.getAttribute("transform"))).toEqual([
            "translate(8,8)",
            sideBySide ? "translate(252,8)" : "translate(8,113)",
          ]);
          for (const [index, card] of cards.entries()) {
            const rect = card.firstChild as XmlElement;
            expect(rect.getAttribute("width")).toBe("240");
            expect(rect.getAttribute("height")).toBe(String(index === 0 ? 101 : 116));
            const drawings = Array.from(card.getElementsByTagNameNS(SVGNS, "svg"));
            expect(
              drawings.map((drawing) => [drawing.getAttribute("width"), drawing.getAttribute("height")]),
            ).toEqual([
              ["104", "62"],
              ["104", "62"],
            ]);
          }
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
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
