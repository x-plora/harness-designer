import { describe, expect, it } from "vitest";
import { cavityHeadings, standardizeCavityTable } from "@/core/cavity-table";
import { emptyDoc, resolveDest, tableColumns, writeDest } from "@/core/doc";
import type { Table } from "@/core/types";
import { t } from "@/i18n";
import { cellAt, ROW_H, tableColumnWidths, tableSize } from "@/render/tables";

const table = (head: string[], rows: string[][]): Table => ({
  id: "pinout",
  x: 0,
  y: 0,
  kind: "table",
  head,
  rows,
});

describe("circuit marking headings", () => {
  it("keeps an Italian Circuito marking out of the Destination and writes the real column", () => {
    const italian = table(["Cavità", "Circuito", "Destinazione"], [["1", "W01", "C2.1"]]);
    const cols = tableColumns(italian);
    expect(cols.dest).toBe(2);
    expect(resolveDest(italian.rows[0], cols)).toEqual({ connector: "C2", cavity: "1" });
    writeDest(italian.rows[0]!, cols, { connector: "C3", cavity: "2" });
    expect(italian.rows[0]).toEqual(["1", "W01", "C3.2"]);

    const copy = structuredClone(italian);
    copy.rows[0] = ["1", "W01", "C2.1"];
    standardizeCavityTable(copy);
    expect(copy.head).toEqual(cavityHeadings());
    const standardCols = tableColumns(copy);
    expect(copy.rows[0]?.[1]).toBe("W01");
    expect(resolveDest(copy.rows[0], standardCols)).toEqual({ connector: "C2", cavity: "1" });
    expect(copy.rows[0]?.filter((value) => value === "W01")).toHaveLength(1);
  });

  it.each([
    ["Cavità", "Label", "Circuito", "Destinazione"],
    ["Cavità", "Circuito", "Label", "Destinazione"],
  ])("keeps a mixed marking pair (%j) out of the Destination", (...head) => {
    const mixed = table(head, [["1", "W00", "W01", "C2.1"]]);
    const cols = tableColumns(mixed);
    expect(cols.dest).toBe(3);
    expect(resolveDest(mixed.rows[0], cols)).toEqual({ connector: "C2", cavity: "1" });
    writeDest(mixed.rows[0]!, cols, { connector: "C3", cavity: "2" });
    expect(mixed.rows[0]).toEqual(["1", "W00", "W01", "C3.2"]);

    mixed.rows[0] = ["1", "W00", "W01", "C2.1"];
    standardizeCavityTable(mixed);
    const standardCols = tableColumns(mixed);
    expect(resolveDest(mixed.rows[0], standardCols)).toEqual({ connector: "C2", cavity: "1" });
    expect(mixed.rows[0]?.filter((value) => value === "W00")).toHaveLength(1);
    expect(mixed.rows[0]?.filter((value) => value === "W01")).toHaveLength(1);
  });
});

describe("tables past the block limit", () => {
  it("still covers the last row and keeps it inside the frame", () => {
    const doc = emptyDoc();
    const huge: Table = {
      id: "huge",
      x: 40,
      y: 60,
      kind: "table",
      title: "C1",
      head: ["Cavity", "Dest"],
      rows: Array.from({ length: 9000 }, (_, index) => [String(index + 1), ""]),
    };
    doc.tables = [huge];
    const natural = tableColumnWidths(huge, t).reduce((a, b) => a + b, 0);
    const size = tableSize(huge, doc.meta, t);
    expect(size.w).toBeGreaterThan(natural * 24);
    const blocks = Math.round(size.w / natural);
    const rowsPerBlock = Math.ceil(huge.rows.length / blocks);
    const bodyY = size.h - rowsPerBlock * ROW_H;
    const local = huge.rows.length - 1 - (blocks - 1) * rowsPerBlock;
    const last = cellAt(huge, {
      x: huge.x + (blocks - 1) * natural + 4,
      y: huge.y + bodyY + local * ROW_H + 1,
    });
    expect(last).toEqual({ row: 8999, col: 0 });
    expect(local).toBeGreaterThanOrEqual(0);
    expect(huge.y + bodyY + (local + 1) * ROW_H).toBeLessThanOrEqual(huge.y + size.h);
  });
});
