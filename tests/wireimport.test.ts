import { describe, expect, it } from "vitest";
import { Store } from "@/core/store";
import {
  applyWireImport,
  guessWireImportColumns,
  parseWireImport,
  previewWireImport,
} from "@/core/wire-import";
import { parseCsv } from "@/core/wirelist";
import type { HarnessDoc, WireContact } from "@/core/types";
import { ru } from "@/i18n/ru";

const contacts: WireContact[] = [
  { id: "c1", owner: "E1", cavity: "1" },
  { id: "c7a", owner: "E7", cavity: "1" },
  { id: "c7b", owner: "E7", cavity: "2" },
  { id: "c28", owner: "E28", cavity: "" },
  { id: "c31", owner: "E31", cavity: "4" },
];

function document(): Store {
  const store = new Store();
  store.load({ version: 2, contacts, wires: [] });
  return store;
}

function plan(doc: HarnessDoc, text: string, source?: string) {
  const [header = [], ...rows] = parseWireImport(text);
  return previewWireImport(doc, rows, guessWireImportColumns(header), source);
}

describe("wire import input", () => {
  it("reads semicolon CSV using the first record outside quotes", () => {
    expect(parseWireImport('\uFEFFfrom;to;section;"Notes, quoted"\r\nc1;c28;0,5;"A; B ""quoted"""')).toEqual([
      ["from", "to", "section", "Notes, quoted"],
      ["c1", "c28", "0,5", 'A; B "quoted"'],
    ]);
  });

  it("keeps embedded newlines and a quoted semicolon in comma CSV", () => {
    expect(parseWireImport('from,to,"Description; note"\nE1.1,E28,"first\nsecond"')).toEqual([
      ["from", "to", "Description; note"],
      ["E1.1", "E28", "first\nsecond"],
    ]);
  });

  it("rejects malformed quoted fields while retaining permissive sheet imports", () => {
    const unclosed = 'from,to,description\nE1.1,E28,"first\nE1.1,E31.4,next';
    const trailingText = 'from,to,description\nE1.1,E28,"first"unexpected';
    for (const text of [unclosed, trailingText]) {
      expect(() => parseWireImport(text)).toThrow(SyntaxError);
      expect(() => parseCsv(text)).not.toThrow();
    }
  });

  it("guesses endpoint, termination and combined columns from a pasted table", () => {
    const [header = []] = parseWireImport(
      "No\tЦвет и сечение (мм²)\tУзел A\tКлемма A\tПуть\tКлемма B\tУзел B",
    );
    expect(guessWireImportColumns(header)).toEqual({
      key: 0,
      combined: 1,
      from: 2,
      fromTermination: 3,
      route: 4,
      toTermination: 5,
      to: 6,
    });
  });
});

describe("wire import preview and apply", () => {
  it("uses only the route ends and keeps Russian combined colour, size and terminal data", () => {
    const { doc } = document();
    const preview = plan(
      doc,
      "No\tЦвет и сечение\tУзел A\tКлемма A\tПуть\tКлемма B\tУзел B\tНазначение\n" +
        '1\t"жёлто-голубой 0,5 мм²"\t\tГнездо\t1 - 07 - 28\tНаконечник D10\t\t"Пуск, сигнал"',
      "harness",
    );
    expect(preview[0]).toMatchObject({
      status: "add",
      line: 2,
      fields: {
        from: "c1",
        to: "c28",
        color: "YE/LBU",
        section: "0.5 mm²",
        func: "Пуск, сигнал",
        sourceRoute: "1 - 07 - 28",
        fromTermination: "Гнездо",
        toTermination: "Наконечник D10",
      },
    });
    expect(doc.wires).toEqual([]);
  });

  it("imports all localized field headings and keeps normalized Russian colours on repeat import", () => {
    const store = document();
    const headings = [
      ru["wire.import.field.from"],
      ru["wire.import.field.to"],
      ru["wire.import.field.label"],
      ru["wire.import.field.color"],
      ru["wire.import.field.section"],
      ru["wire.import.field.func"],
      ru["wire.import.field.type"],
      ru["wire.import.field.route"],
      ru["wire.import.field.fromTermination"],
      ru["wire.import.field.toTermination"],
      ru["wire.import.field.key"],
    ];
    expect(guessWireImportColumns(headings)).toEqual({
      from: 0,
      to: 1,
      label: 2,
      color: 3,
      section: 4,
      func: 5,
      type: 6,
      route: 7,
      fromTermination: 8,
      toTermination: 9,
      key: 10,
    });
    const input =
      headings.join(";") + "\nE1.1;E28;W41;белый/жёлтый;0,5 кв. мм;Сигнал;GXL;1 - 28;Гнездо;Клемма;41";
    const preview = plan(store.doc, input);
    expect(preview[0]).toMatchObject({
      status: "add",
      fields: {
        label: "W41",
        color: "WH/YE",
        section: "0.5 mm²",
        fromTermination: "Гнездо",
        toTermination: "Клемма",
      },
    });
    store.edit((doc) => void applyWireImport(doc, preview));
    expect(plan(store.doc, input)[0]?.status).toBe("same");
  });

  it("leaves a route end with multiple existing positions unresolved", () => {
    const { doc } = document();
    const text = "Путь;Цвет;Сечение\n1 - 03 - 7;белый;1,5";
    expect(plan(doc, text)).toEqual([{ line: 2, status: "conflict", reason: "ambiguous-endpoint" }]);
    const [header = [], ...rows] = parseWireImport(text);
    rows[0]!.push("c7b");
    const selected = previewWireImport(doc, rows, { ...guessWireImportColumns(header), to: 3 });
    expect(selected[0]).toMatchObject({ status: "add", fields: { to: "c7b" } });
  });

  it("applies the valid rows atomically and reports malformed or unknown rows", () => {
    const store = document();
    const text =
      "from,to,wire label,color,section\nE1.1,E28,W13,red,0.5\nE1.1,E31.4,W13,blue,1.5\nE1.1,E7.1,W7,blue,zero\nE1.1,Z9.7,W9,red,0.5";
    const preview = plan(store.doc, text);
    expect(preview.map(({ status, reason }) => [status, reason])).toEqual([
      ["add", undefined],
      ["add", undefined],
      ["invalid", "invalid-section"],
      ["conflict", "unknown-endpoint"],
    ]);
    expect(
      store.edit((doc) => {
        expect(applyWireImport(doc, preview)).toBe(2);
      }),
    ).toBe(true);
    expect(store.doc.wires?.map((wire) => wire.label)).toEqual(["W13", "W13"]);
    expect(plan(store.doc, text).map((row) => row.status)).toEqual(["same", "same", "invalid", "conflict"]);
    expect(store.undo()).toBe(true);
    expect(store.doc.wires).toEqual([]);
    expect(store.redo()).toBe(true);
    expect(store.doc.wires).toHaveLength(2);
  });

  it("updates the existing ID by explicit key and refuses to replace its endpoints", () => {
    const store = document();
    const header = "key,from,to,color,section";
    const first = plan(store.doc, `${header}\n42,c1,c28,red,0.5`, "source");
    store.edit((doc) => {
      expect(applyWireImport(doc, first)).toBe(1);
    });
    const id = store.doc.wires?.[0]?.id;
    const update = plan(store.doc, `${header}\n42,c1,c28,blue,1.5`, "source");
    expect(update[0]).toMatchObject({ status: "update", id });
    store.edit((doc) => {
      expect(applyWireImport(doc, update)).toBe(1);
    });
    expect(store.doc.wires).toHaveLength(1);
    expect(store.doc.wires?.[0]).toMatchObject({ id, color: "blue", section: "1.5 mm²" });
    const move = plan(store.doc, `${header}\n42,c1,c31,blue,1.5`, "source");
    expect(move[0]).toMatchObject({ status: "conflict", reason: "endpoint-change" });
    expect(applyWireImport(store.doc, move)).toBe(0);
    expect(store.doc.wires?.[0]?.to).toBe("c28");
  });

  it("rejects all rows claiming the same explicit key or derived identity", () => {
    const { doc } = document();
    for (const text of [
      "key,from,to,color\n42,c1,c28,red\n42,c1,c31,blue",
      "from,to,wire label,color\nc1,c28,W13,red\nc1,c28,W13,blue",
    ]) {
      const preview = plan(doc, text);
      expect(preview.map(({ status, reason }) => [status, reason])).toEqual([
        ["conflict", "duplicate-key"],
        ["conflict", "duplicate-key"],
      ]);
      expect(applyWireImport(doc, preview)).toBe(0);
    }
  });
});
