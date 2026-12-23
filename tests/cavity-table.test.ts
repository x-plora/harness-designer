import { describe, expect, it } from "vitest";
import {
  cavityHeadings,
  isStandardCavityHeading,
  standardizeCavityTable,
  tableHeadingLabel,
} from "@/core/cavity-table";
import { emptyDoc, normalizeDoc, resolveDest, tableColumns } from "@/core/doc";
import { cavityTable } from "@/core/factories";
import { Store } from "@/core/store";
import type { Table } from "@/core/types";
import { syncWiringFromTables } from "@/core/wiring";
import { setWireUnit, wireUnitOf } from "@/core/wiresize";
import { en } from "@/i18n/en";
import { it as italian } from "@/i18n/it";
import { ru } from "@/i18n/ru";

const table = (head: string[], rows: string[][]): Table => ({
  id: "pinout",
  x: 0,
  y: 0,
  kind: "table",
  head,
  rows,
});

describe("standard cavity tables", () => {
  it("migrates the old combined destination without losing custom, duplicate or unlabelled columns", () => {
    const old = table(
      ["Cavity", "Dest", "Function", "Color", "Section (mm²)", "Termination", "Notes", "Wire label", "notes"],
      [
        ["1", "E28.W01", "starter", "red", "2.5", "D8", "main", "W13", "second", "unnamed"],
        ["2", " N/C ", "unused", "", "", "", "keep"],
        ["3", "B+ (FUS 15A)", "supply", "", "", "", "fuse"],
      ],
    );
    standardizeCavityTable(old);
    expect(old.head).toEqual([...cavityHeadings("mm2"), "Wire label", "notes", ""]);
    expect(old.rows).toEqual([
      ["1", "red", "2.5", "", "D8", "E28", "W01", "starter", "main", "W13", "second", "unnamed"],
      ["2", "", "", "", "", " N/C ", "", "unused", "keep", "", "", ""],
      ["3", "", "", "", "", "B+ (FUS 15A)", "", "supply", "fuse", "", "", ""],
    ]);
    expect(isStandardCavityHeading(old, 8)).toBe(true);
    expect(isStandardCavityHeading(old, 10)).toBe(false);
    const once = structuredClone(old);
    standardizeCavityTable(old);
    expect(old).toEqual(once);
  });

  it("recognizes mixed Russian, Italian and English headings and preserves explicit pin markers", () => {
    const old = table(
      [
        "Примечания",
        "Cavità",
        "Verso",
        "PIN",
        "Colore",
        "Sezione (AWG)",
        "Tipo filo",
        "Оконцевание",
        "Функция",
      ],
      [
        ["testo", "1", "X", "3", "Verde", "18", "TXL", "D10", "segnale"],
        ["testo 2", "2", "X.4", "—", "", "", "", "", ""],
      ],
    );
    const originalDestinations = old.rows.map((row) => resolveDest(row, tableColumns(old)));
    standardizeCavityTable(old);
    expect(old.head).toEqual(cavityHeadings("awg"));
    expect(old.rows).toEqual([
      ["1", "Verde", "18", "TXL", "D10", "X", "3", "segnale", "testo"],
      ["2", "", "", "", "", "X.4", "—", "", "testo 2"],
    ]);
    expect(old.rows.map((row) => resolveDest(row, tableColumns(old)))).toEqual(originalDestinations);
  });

  it("keeps the document's canonical contacts, wires and source rows through loading and reopening", () => {
    const old = normalizeDoc({
      nodes: [
        { id: "a", kind: "connector", name: "A" },
        { id: "b", kind: "connector", name: "B" },
      ],
      tables: [
        {
          ...table(["Cavity", "Dest", "Color", "Notes"], [["1", "B.2", "Blue", "note A"]]),
          id: "ta",
          node: "a",
        },
        {
          ...table(["Контакт", "Куда", "Пин", "Цвет", "Примечания"], [["2", "A", "1", "Blue", "note B"]]),
          id: "tb",
          node: "b",
        },
      ],
    });
    syncWiringFromTables(old);
    const wire = old.wires![0]!;
    wire.type = "GXL";
    wire.fromTermination = "D8";
    wire.toTermination = "D10";
    wire.importKey = "source";
    const expectedWires = structuredClone(old.wires);
    const expectedContacts = structuredClone(old.contacts);
    const store = new Store();
    store.load(old);
    expect(store.doc.wires).toEqual(expectedWires);
    expect(store.doc.contacts).toEqual(expectedContacts);
    expect(store.doc.tables[0]?.rows).toEqual([["1", "Blue", "", "GXL", "D8", "B", "2", "", "note A"]]);
    expect(store.doc.tables[1]?.rows).toEqual([["2", "Blue", "", "GXL", "D10", "A", "1", "", "note B"]]);
    const once = store.snapshot();
    store.load(JSON.parse(JSON.stringify(once)));
    expect(store.doc).toEqual(once);
  });

  it("uses stable new table IDs and localized labels without changing the saved headers", () => {
    const russian = (key: string) => ru[key as keyof typeof ru] ?? key;
    const english = (key: string) => en[key as keyof typeof en] ?? key;
    const italianTranslation = (key: string) => italian[key as keyof typeof italian] ?? key;
    const standard = cavityTable(russian, 0, 0, "A", "mm2");
    expect(standard.head).toEqual(cavityTable(english, 0, 0, "A", "mm2").head);
    expect(standard.rows.every((row) => row.length === standard.head?.length)).toBe(true);
    expect(standard.head?.map((_, index) => tableHeadingLabel(standard, index, russian))).toEqual([
      "Полость",
      "Цвет",
      "Сечение (mm²)",
      "Тип провода",
      "Оконцевание",
      "Куда",
      "Пин",
      "Функция",
      "Примечания",
    ]);
    expect(tableHeadingLabel(standard, 0, english)).toBe("Cavity");
    expect(tableHeadingLabel(standard, 0, italianTranslation)).toBe("Cavità");
    expect(standard.head).toEqual(cavityHeadings("mm2"));
    standard.rows[0]![2] = "1.5";
    const doc = { ...emptyDoc(), tables: [standard] };
    expect(wireUnitOf(doc)).toBe("mm2");
    setWireUnit(doc, "awg");
    expect(standard.head?.[2]).toBe("section:awg");
    expect(standard.rows[0]?.[2]).toBe("16");
    expect(tableHeadingLabel(standard, 2, russian)).toBe("Сечение (AWG)");
  });

  it("keeps explicit PIN values and unresolved destinations through loading and reopening", () => {
    const source = table(
      ["Cavity", "Dest", "PIN", "Notes"],
      [
        ["1", "B+ (FUS 15A)", "—", "annotated"],
        ["2", "B.4", "5", "conflicting"],
        ["3", " N/C ", "unused", "disconnected"],
      ],
    );
    source.title = "A";
    const store = new Store();
    store.load({ tables: [source] });
    const migrated = store.doc.tables[0]!;
    expect(migrated.head).toEqual(cavityHeadings());
    expect(migrated.rows.map((row) => row.slice(5, 9))).toEqual([
      ["B+ (FUS 15A)", "—", "", "annotated"],
      ["B.4", "5", "", "conflicting"],
      [" N/C ", "unused", "", "disconnected"],
    ]);
    const saved = store.snapshot();
    store.load(saved);
    expect(store.doc).toEqual(saved);
  });

  it("keeps the columns and literal labels of tables that are not pinouts", () => {
    const custom = table(["Part", "section", "notes"], [["Bolt", "16", "text"]]);
    const before = structuredClone(custom);
    standardizeCavityTable(custom);
    expect(custom).toEqual(before);
    expect(tableHeadingLabel(custom, 1, (key) => key.toUpperCase())).toBe("section");
  });
});
