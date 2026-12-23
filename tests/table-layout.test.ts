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
  allowedTableHeight,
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
import { layoutTableEndProtection, fitTableEndProtection } from "@/render/connector-end-protection";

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
        // six rows per block: the second block starts the seventh drawn row
        expect(rect.y).toBe(table.y + 2 * ROW_H + (index % 6) * ROW_H);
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

    // two rows of one per block under the 145-high projections and the head
    expect(size).toEqual({ w: CONNECTOR_PROJECTIONS_WIDTH, h: 196 });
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
    expect(tableRowsBounds(table, [lastRow], connectorType)).toMatchObject({ y: edgeCell.y, h: ROW_H });
    expect(tableRowsBounds(table, [0, lastRow], connectorType)).toMatchObject({
      x: table.x,
      y: headY + ROW_H,
      w: size.w,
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
    // 24 cavities in six blocks of four
    expect(size).toEqual({ w: 382, h: 247 });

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
          const naturalWidth = tableColumnWidths(displayedTable, t, protection).reduce((a, b) => a + b, 0);
          const expectedWidth = Math.max(naturalWidth, projections.w + protection.w);
          const size = tableSize(displayedTable, doc.meta, t, activeType, protection);
          const fitted = fitTableEndProtection(protection, size.w - projections.w);
          const headerWidth = projections.w + fitted.w;
          const headerHeight = Math.max(projections.h, fitted.h);
          expect(size.w).toBeGreaterThanOrEqual(expectedWidth);
          expect(size.h).toBeLessThanOrEqual(allowedTableHeight(size.w));
          expect(size.h).toBeLessThanOrEqual(headerHeight + ROW_H * (2 + table.rows.length));
          expect(cellRect(displayedTable, HEAD_ROW, 0, activeType, protection)?.y).toBe(
            table.y + ROW_H + headerHeight,
          );
          const headY = table.y + ROW_H + headerHeight;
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
          expect(tableRowsBounds(displayedTable, [0, lastRow], activeType, protection)).toMatchObject({
            x: table.x,
            y: headY + ROW_H,
            w: size.w,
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
          const headerX = (size.w - headerWidth) / 2;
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
          expect(cards.map((card) => card.getAttribute("transform"))).toEqual(
            fitted.items.map(({ x, y }) => `translate(${x},${y})`),
          );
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

  it("keeps a long pinout table within one printed page by laying it out in blocks", () => {
    const doc = emptyDoc();
    const node: HNode = { id: "C1", name: "C1", kind: "connector", style: "pin", refs: "", x: 0, y: 0 };
    const table: Table = {
      id: "long",
      x: 40,
      y: 60,
      kind: "table",
      title: "C1",
      node: node.id,
      head: ["Cavity", "Dest"],
      rows: Array.from({ length: 50 }, (_, index) => [`A${index + 1}`, ""]),
    };
    doc.nodes = [node];
    doc.tables = [table];

    const size = tableSize(table, doc.meta, t);
    const natural = tableColumnWidths(table, t).reduce((a, b) => a + b, 0);
    expect(size.h).toBeLessThanOrEqual(allowedTableHeight(size.w) + 1e-9);
    // a narrow table needs five side-by-side copies, ten rows each
    expect(size.w).toBeCloseTo(natural * 5);
    const blockW = size.w / 5;
    const bodyY = cellRect(table, HEAD_ROW, 0)!.y + ROW_H - table.y;
    for (let block = 0; block < 5; block++) {
      for (let local = 0; local < 10; local++) {
        const row = block * 10 + local;
        if (row >= table.rows.length) break;
        expect(
          cellAt(table, { x: table.x + block * blockW + 4, y: table.y + bodyY + local * ROW_H + 1 }),
        ).toEqual({ row, col: 0 });
      }
    }
    // the frame follows the tallest block, not a shorter last one
    const lastRowCell = cellRect(table, table.rows.length - 1, 0)!;
    const firstRowCell = cellRect(table, 0, 0)!;
    expect(lastRowCell.y).toBe(firstRowCell.y + 9 * ROW_H);
    expect(lastRowCell.y + lastRowCell.h).toBe(table.y + size.h);
    expect(size.h).toBe(bodyY + 10 * ROW_H);

    // wide columns fit the same rows in a single block at their natural width
    const wide: Table = {
      ...table,
      head: ["Cavity", "Dest", "Notes", "Notes", "Notes", "Notes"],
      rows: table.rows.map((row) => [...row, ...Array.from({ length: 4 }, () => "N".repeat(160))]),
    };
    doc.tables = [wide];
    const wideNatural = tableColumnWidths(wide, t).reduce((a, b) => a + b, 0);
    const wideSize = tableSize(wide, doc.meta, t);
    expect(wideSize.w).toBeCloseTo(wideNatural);
    for (const row of [0, 49])
      expect(cellAt(wide, { x: wide.x + 4, y: wide.y + bodyY + row * ROW_H + 1 })).toEqual({
        row,
        col: 0,
      });
    expect(wideSize.h).toBe(bodyY + table.rows.length * ROW_H);

    // a short last block leaves empty cells but the frame still reaches the tallest one
    const uneven: Table = { ...table, id: "uneven", rows: table.rows.slice(0, 29) };
    doc.tables = [uneven];
    const unevenSize = tableSize(uneven, doc.meta, t);
    expect(unevenSize.w).toBeCloseTo(natural * 4);
    expect(unevenSize.h).toBe(bodyY + 8 * ROW_H);
    const tallest = cellRect(uneven, 7, 0)!;
    expect(tallest.y + tallest.h).toBe(table.y + unevenSize.h);
    const last = cellRect(uneven, 28, 0)!;
    expect(last.y + last.h).toBeLessThan(table.y + unevenSize.h);
    expect(
      cellAt(uneven, { x: table.x + (unevenSize.w / 4) * 3 + 4, y: table.y + bodyY + 8 * ROW_H }),
    ).toBeNull();
  });

  it("adds no block for an empty table or one exactly at the page limit", () => {
    const doc = emptyDoc();
    const build = (rows: number): Table => ({
      id: `n${rows}`,
      x: 0,
      y: 0,
      kind: "table",
      head: ["Cavity", "Dest"],
      rows: Array.from({ length: rows }, (_, index) => [`A${index + 1}`, ""]),
    });
    const empty = build(0);
    const natural = tableColumnWidths(empty, t).reduce((a, b) => a + b, 0);
    const limit = Math.floor((allowedTableHeight(natural) - ROW_H) / ROW_H);
    expect(limit).toBeGreaterThan(0);

    doc.tables = [empty];
    expect(tableSize(empty, doc.meta, t).w).toBe(natural);

    const exact = build(limit);
    doc.tables = [exact];
    const size = tableSize(exact, doc.meta, t);
    expect(size.w).toBe(natural);
    expect(size.h).toBe(ROW_H + limit * ROW_H);
    expect(size.h).toBeLessThanOrEqual(allowedTableHeight(size.w));

    doc.tables = [build(limit + 1)];
    const over = tableSize(doc.tables[0]!, doc.meta, t);
    expect(over.w).toBeGreaterThan(natural);
  });

  it("cuts a shared cavity span at the block edge and repeats it with the cell marks", () => {
    const doc = emptyDoc();
    const table: Table = {
      id: "spanned",
      x: 10,
      y: 20,
      kind: "table",
      head: ["Cavity", "Dest"],
      rows: Array.from({ length: 30 }, (_, index) => [
        index === 0 ? "SHARED" : index === 10 ? "NEXT" : "B",
        "",
      ]),
    };
    doc.tables = [table];
    const rows = table.rows.map((_, row) => ({
      row,
      cavity: row === 0 ? "SHARED" : row === 10 ? "NEXT" : "B",
      cavitySpan: row === 0 ? 10 : row === 10 ? 2 : 0,
      termination: "",
      terminationSpan: 1,
    }));
    const protection = { w: 0, h: 0, items: [], rows };
    const size = tableSize(table, doc.meta, t, undefined, protection);
    const natural = tableColumnWidths(table, t, protection).reduce((a, b) => a + b, 0);
    const blocks = 4;
    expect(size.w).toBeCloseTo(natural * blocks);

    const xml = new DOMImplementation().createDocument(SVGNS, "svg", null);
    const svg = xml.createElementNS(SVGNS, "svg");
    drawTable(
      table,
      doc.meta,
      t,
      svg as unknown as Element,
      undefined,
      new Set(["r:1:0"]),
      "r:1:0",
      false,
      undefined,
      protection,
      undefined,
      false,
      new Set([1]),
    );
    const root = svg as unknown as Element;
    const texts = Array.from(root.getElementsByTagNameNS(SVGNS, "text"));
    // the cavity is repeated only where its span is cut: the first block and the
    // one the cut continuation drops into
    const shared = texts.filter((item) => item.textContent === "SHARED");
    expect(shared).toHaveLength(2);
    const bodyY = cellRect(table, HEAD_ROW, 0, undefined, protection)!.y + ROW_H - table.y;
    // the continuation stops at the block edge and does not cover the next group
    expect(
      cellAt(
        table,
        { x: size.w > 0 ? table.x + size.w / blocks + 4 : 0, y: table.y + bodyY + 1 },
        undefined,
        protection,
      ),
    ).toEqual({ row: 8, col: 0 });
    expect(
      cellAt(
        table,
        { x: table.x + size.w / blocks + 4, y: table.y + bodyY + 2 * ROW_H + 1 },
        undefined,
        protection,
      ),
    ).toEqual({ row: 10, col: 0 });
    const next = texts.filter((item) => item.textContent === "NEXT");
    // the next group reaches the end, so its continuation repeats in every later block
    expect(next).toHaveLength(blocks - 1);
    // both labels are centred over their own rows, in row order
    const continuationY = Number(shared[1]!.getAttribute("y"));
    const nextY = Number(next[0]!.getAttribute("y"));
    expect(continuationY).toBeGreaterThanOrEqual(bodyY);
    expect(continuationY).toBeLessThan(bodyY + 2 * ROW_H);
    expect(nextY).toBeGreaterThanOrEqual(bodyY + 2 * ROW_H);
    expect(nextY).toBeLessThan(bodyY + 4 * ROW_H);
    // a heading clicked in a later block gets its editor there, not in the first one
    const secondHeading = cellRect(table, HEAD_ROW, 0, undefined, protection, t, {
      x: table.x + size.w / blocks + 1,
      y: table.y,
    })!;
    expect(secondHeading.x).toBeCloseTo(table.x + size.w / blocks);

    const rowsPerBlock = 8;
    for (let block = 0; block < blocks; block++)
      expect(
        cellAt(
          table,
          { x: table.x + (size.w / blocks) * block + 4, y: table.y + bodyY + 1 },
          undefined,
          protection,
        ),
      ).toEqual({ row: block * rowsPerBlock, col: 0 });

    // Find and the report frame follow the logical row into its own block
    const cell = cellRect(table, 1, 0, undefined, protection)!;
    const report = Array.from(root.getElementsByTagNameNS(SVGNS, "rect")).find(
      (rect) => rect.getAttribute("data-report-row") === "1",
    )!;
    expect(Number(report.getAttribute("y"))).toBe(cell.y - table.y + 1);
    const current = Array.from(root.getElementsByTagNameNS(SVGNS, "rect")).filter(
      (rect) => rect.getAttribute("stroke-width") === "1.5",
    );
    expect(current).toHaveLength(1);
    expect(Number(current[0]!.getAttribute("x")) + table.x).toBe(cell.x);
    expect(Number(current[0]!.getAttribute("y"))).toBe(cell.y - table.y);
    // the header is repeated over every block
    expect(
      Array.from(root.getElementsByTagNameNS(SVGNS, "rect")).filter(
        (rect) => rect.getAttribute("data-row") === "-1",
      ),
    ).toHaveLength(blocks * table.head!.length);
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
