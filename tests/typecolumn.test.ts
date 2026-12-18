import { describe, expect, it } from "vitest";
import type { AppContext } from "@/app/context";
import { cavityHeadings, tableHeadingLabel } from "@/core/cavity-table";
import { normalizeDoc, tableColumns } from "@/core/doc";
import { Store } from "@/core/store";
import { addTypeColumn } from "@/core/typecolumn";
import type { HarnessDoc, Table } from "@/core/types";
import { en } from "@/i18n/en";
import { ru } from "@/i18n/ru";
import { addTerminationColumn } from "@/ui/catalog";

const table = (id: string, head: string[], rows: string[][]): Table => ({
  id,
  x: 0,
  y: 0,
  kind: "table",
  head,
  rows,
});

const docWith = (...tables: Table[]): HarnessDoc => normalizeDoc({ tables });

describe("tableColumns", () => {
  it("recognizes a Wire type column in English and Italian", () => {
    expect(tableColumns(table("t", ["Cavity", "Wire type", "To"], [])).type).toBe(1);
    expect(tableColumns(table("t", ["Cavità", "Tipo filo", "Verso"], [])).type).toBe(1);
    expect(tableColumns(table("t", ["Cavity", "Wire-type", "To"], [])).type).toBe(1);
  });

  it("does not take a plain Type column for the wire type", () => {
    // older sheets use it for the terminal, and a wire type picked into it would overwrite that
    expect(tableColumns(table("t", ["Cavity", "Type", "To"], [])).type).toBeUndefined();
    expect(tableColumns(table("t", ["Cavità", "Tipo", "Verso"], [])).type).toBeUndefined();
    expect(tableColumns(table("t", ["Cavity", "Terminal type", "To"], [])).type).toBeUndefined();
  });

  it("does not take a Wire type column for the cavity or the destination", () => {
    const cols = tableColumns(table("t", ["Cavity", "To", "Wire type"], []));
    expect(cols).toMatchObject({ cavity: 0, dest: 1, type: 2 });
  });

  it("finds none where there is no such heading", () => {
    expect(tableColumns(table("t", ["Cavity", "To", "Function"], [])).type).toBeUndefined();
  });
});

describe("addTypeColumn", () => {
  it("puts the column after the section and keeps every row in step", () => {
    const doc = docWith(
      table(
        "t",
        ["Cavity", "To", "Function", "Colour", "Section", "Notes"],
        [["1", "B.1", "Power", "Red", "1.5", "n"]],
      ),
    );
    expect(addTypeColumn(doc, "Wire type")).toEqual(["t"]);
    expect(doc.tables[0]?.head).toEqual([
      "Cavity",
      "To",
      "Function",
      "Colour",
      "Section",
      "wire-type",
      "Notes",
    ]);
    expect(doc.tables[0]?.rows[0]).toEqual(["1", "B.1", "Power", "Red", "1.5", "", "n"]);
  });

  it("falls back to after the colour, then after the cavity", () => {
    const doc = docWith(
      table("a", ["Cavity", "Colour", "To"], [["1", "Red", "B.1"]]),
      table("b", ["Cavity", "To"], [["1", "B.1"]]),
    );
    addTypeColumn(doc, "Wire type");
    expect(doc.tables[0]?.head).toEqual(["Cavity", "Colour", "wire-type", "To"]);
    expect(doc.tables[1]?.head).toEqual(["Cavity", "wire-type", "To"]);
  });

  it("pads a row that is shorter than the place the column goes", () => {
    const doc = docWith(table("t", ["Cavity", "To", "Colour", "Section"], [["1"]]));
    addTypeColumn(doc, "Wire type");
    expect(doc.tables[0]?.rows[0]).toEqual(["1", "", "", "", ""]);
  });

  it("leaves tables that already have one, and tables that are not cavity tables", () => {
    const doc = docWith(
      table("a", ["Cavity", "Wire type", "To"], [["1", "GXL", "B.1"]]),
      table("n", ["#", "Note"], [["1", "text"]]),
    );
    expect(addTypeColumn(doc, "Wire type")).toEqual([]);
    expect(doc.tables[0]?.head).toEqual(["Cavity", "Wire type", "To"]);
    expect(doc.tables[1]?.head).toEqual(["#", "Note"]);
  });

  it("leaves a plain Type column alone and adds a Wire type column beside it", () => {
    const doc = docWith(table("t", ["Cavity", "Type", "Colour", "To"], [["1", "blade", "Red", "B.1"]]));
    expect(addTypeColumn(doc, "Wire type")).toEqual(["t"]);
    expect(doc.tables[0]?.head).toEqual(["Cavity", "Type", "Colour", "wire-type", "To"]);
    expect(doc.tables[0]?.rows[0]).toEqual(["1", "blade", "Red", "", "B.1"]);
  });

  it("keeps the destination readable by the rest of the application", () => {
    const doc = docWith(table("t", ["Cavity", "To", "Colour"], [["1", "B.1", "Red"]]));
    addTypeColumn(doc, "Wire type");
    const cols = tableColumns(doc.tables[0]!);
    expect(cols).toMatchObject({ cavity: 0, dest: 1, color: 2, type: 3 });
    expect(doc.tables[0]?.rows[0]?.[cols.dest!]).toBe("B.1");
  });

  it("keeps the caller's heading for a legacy table that has no destination column", () => {
    const doc = docWith(table("t", ["Cavity", "Colour"], [["1", "Red"]]));
    expect(addTypeColumn(doc, "Тип провода")).toEqual(["t"]);
    expect(doc.tables[0]?.head).toEqual(["Cavity", "Colour", "Тип провода"]);
  });

  it("re-adds the two standard columns in order and displays them in either interface language", () => {
    const russian = (key: string) => ru[key as keyof typeof ru] ?? key;
    const english = (key: string) => en[key as keyof typeof en] ?? key;
    const store = new Store();
    store.load({
      tables: [
        table(
          "t",
          [...cavityHeadings("mm2"), "Customer data"],
          [["1", "Red", "0.5", "GXL", "D8", "B", "1", "Power", "note", "keep"]],
        ),
      ],
    });
    store.edit((doc) => {
      doc.tables[0]!.head!.splice(3, 2);
      doc.tables[0]!.rows[0]!.splice(3, 2);
    });
    const without = store.snapshot();
    store.edit((doc) => void addTypeColumn(doc, russian("table.head.type")));
    const app = { store, t: russian } as unknown as AppContext;
    addTerminationColumn(app, "t");
    const restored = store.doc.tables[0]!;
    expect(restored.head).toEqual([...cavityHeadings("mm2"), "Customer data"]);
    expect(restored.rows[0]).toEqual(["1", "Red", "0.5", "", "", "B", "1", "Power", "note", "keep"]);
    expect(tableHeadingLabel(restored, 3, russian)).toBe("Тип провода");
    expect(tableHeadingLabel(restored, 4, russian)).toBe("Оконцевание");
    expect(tableHeadingLabel(restored, 3, english)).toBe("Wire type");
    expect(tableHeadingLabel(restored, 4, english)).toBe("Termination");
    expect(store.undo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(without);
    expect(store.redo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.doc.tables[0]).toEqual(restored);
  });
});
