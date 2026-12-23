import { describe, expect, it } from "vitest";
import { cavityHeadings } from "@/core/cavity-table";
import { Store } from "@/core/store";
import {
  applyWireImport,
  guessContactWireImportColumns,
  guessWireImportColumns,
  parseWireImport,
  previewContactTableImport,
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

  it("reads Circuit as the marking, Circuit Function as the function and keeps legacy label headings", () => {
    const columns = guessWireImportColumns(["from", "to", "Circuit", "Circuit Function"]);
    expect(columns).toMatchObject({ label: 2, func: 3 });
    expect(guessWireImportColumns(["from", "to", "circuito"]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Circuit ID"]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Circuit no."]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Circuito nr"]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "цепь №"]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "цепь №12"]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Circuit description"]).func).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Circuito descrizione"]).func).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Circuit no. 2"]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Номер цепи"]).label).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Funzione del circuito"]).func).toBe(2);
    expect(guessWireImportColumns(["from", "to", "Circuit Function"]).func).toBe(2);
    expect(guessContactWireImportColumns(["Cavity", "To", "Circuit", "Circuit Function"])).toMatchObject({
      from: 0,
      to: 1,
      label: 2,
      func: 3,
    });
    for (const heading of ["Wire label", "label", "wire marking", "маркировка", "цепь"]) {
      expect(guessWireImportColumns(["from", "to", heading])).toMatchObject({ label: 2 });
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

  it("imports a Circuit column as the wire label and Circuit Function as the function", () => {
    const store = document();
    const csv = "from;to;Circuit\nE1.1;E28;W41";
    const preview = plan(store.doc, csv);
    expect(preview[0]).toMatchObject({ status: "add", fields: { label: "W41" } });
    expect(preview[0]?.fields?.func).toBe("");
    store.edit((doc) => void applyWireImport(doc, preview));
    expect(store.doc.wires?.[0]).toMatchObject({ label: "W41", func: "" });

    const withFunction = plan(store.doc, "from;to;Circuit;Circuit Function\nE1.1;E7.1;W42;Power");
    expect(withFunction[0]).toMatchObject({ fields: { label: "W42", func: "Power" } });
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

  it("accepts two cavities of one connector and still refuses the same contact", () => {
    const { doc } = document();
    expect(plan(doc, "from;to\nE7.1;E7.2")).toEqual([expect.objectContaining({ status: "add" })]);
    expect(plan(doc, "from;to\nE7.1;E7.1")[0]).toMatchObject({
      status: "invalid",
      reason: "same-endpoint",
    });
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

describe("contact-table CSV in the wire importer", () => {
  const targetStore = (): Store => {
    const store = new Store();
    store.load({
      nodes: [
        { id: "a", kind: "connector", name: "A", style: "plug", x: 0, y: 0 },
        { id: "b", kind: "connector", name: "B", style: "plug", x: 100, y: 0 },
      ],
      tables: [
        {
          id: "tb",
          node: "b",
          kind: "table",
          title: "B",
          x: 0,
          y: 0,
          head: ["Cavity", "To", "Color"],
          rows: [
            ["2", "A.1", "BK"],
            ["3", "", ""],
          ],
        },
        {
          id: "ta",
          node: "a",
          kind: "table",
          title: "A",
          x: 0,
          y: 0,
          head: ["Cavity", "To", "Color", "Existing custom"],
          rows: [
            ["1", "B.2", "BK", "preserve"],
            ["2", "", "", "note"],
          ],
        },
      ],
    });
    return store;
  };
  const preview = (store: Store, text: string) => {
    const [header = [], ...rows] = parseWireImport(text);
    return previewContactTableImport(store.doc, "ta", header, rows, guessContactWireImportColumns(header));
  };
  it("updates an existing reversed wire by identity and keeps contact-only rows and arbitrary CSV columns", () => {
    const store = targetStore();
    const existing = store.doc.wires?.[0]?.id;
    const csv =
      "Cavity;To;PIN;Color;Notes\n1;B;2;RD;connected\n2;;;BL;no connection\n3;B;3;BK;added\n4;;;;new unwired";
    const rows = preview(store, csv);
    expect(rows.map(({ status }) => status)).toEqual(["update", "contact", "add", "contact"]);
    expect(() => JSON.stringify(rows)).not.toThrow();
    expect(
      store.edit((doc) => {
        expect(applyWireImport(doc, rows)).toBe(4);
      }),
    ).toBe(true);
    const table = store.doc.tables.find(({ id }) => id === "ta");
    expect(table?.head).toEqual([...cavityHeadings(), "Existing custom"]);
    expect(table?.rows).toEqual([
      ["1", "", "RD", "", "", "", "B", "2", "", "connected", "preserve"],
      ["2", "", "BL", "", "", "", "", "", "", "no connection", "note"],
      ["3", "", "BK", "", "", "", "B", "3", "", "added", ""],
      ["4", "", "", "", "", "", "", "", "", "new unwired", ""],
    ]);
    expect(store.doc.wires).toHaveLength(2);
    expect(store.doc.wires?.find(({ id }) => id === existing)?.color).toBe("RD");
    expect(preview(store, csv).map(({ status }) => status)).toEqual(["same", "same", "same", "same"]);
    expect(store.undo()).toBe(true);
    expect(store.doc.wires).toHaveLength(1);
    expect(store.redo()).toBe(true);
    expect(store.doc.wires).toHaveLength(2);
  });
  it("keeps an unwired record even if another imported row wires the same contact", () => {
    const store = targetStore();
    const csv = "Cavity;To;Color;Existing custom\n2;;;note\n2;B.3;BK;connected";
    const rows = preview(store, csv);
    expect(rows.map(({ status }) => status)).toEqual(["same", "add"]);
    store.edit((doc) => void applyWireImport(doc, rows));
    const table = store.doc.tables.find(({ id }) => id === "ta");
    expect(table?.rows.filter((row) => row[0] === "2")).toEqual([
      ["2", "", "", "", "", "", "", "", "", "", "note"],
      ["2", "", "BK", "", "", "", "B", "3", "", "", "connected"],
    ]);
    expect(preview(store, csv).map(({ status }) => status)).toEqual(["same", "same"]);
  });

  it("accepts legacy PIN headings in both source and destination roles", () => {
    const store = targetStore();
    store.edit((doc) => {
      const table = doc.tables.find(({ id }) => id === "ta")!;
      table.head = ["PIN", "Dest", "PIN", "Color", "Existing custom"];
      table.rows = [
        ["1", "B", "2", "BK", "preserve"],
        ["2", "", "", "", "note"],
      ];
    });
    const csv = "PIN;Dest;PIN;Color;Notes\n1;B;2;RD;connected\n2;NC;NC;BL;free";
    const rows = preview(store, csv);
    expect(rows.map(({ status }) => status)).toEqual(["update", "contact"]);
    store.edit((doc) => void applyWireImport(doc, rows));
    expect(store.doc.tables.find(({ id }) => id === "ta")?.rows).toEqual([
      ["1", "B", "2", "RD", "preserve", "connected"],
      ["2", "NC", "NC", "BL", "note", "free"],
    ]);
    expect(preview(store, csv).map(({ status }) => status)).toEqual(["same", "same"]);
  });

  it("preserves mapped data in headers that are not projected by the wire editor", () => {
    const store = targetStore();
    const csv = "Cavity;To;Color;Description;Type\n1;B.2;RD;data saved;custom type";
    const rows = preview(store, csv);
    store.edit((doc) => void applyWireImport(doc, rows));
    const table = store.doc.tables.find(({ id }) => id === "ta");
    expect(table?.head).toContain("Description");
    expect(table?.head).toContain("Type");
    expect(table?.rows[0]).toEqual([
      "1",
      "",
      "RD",
      "",
      "custom type",
      "",
      "B",
      "2",
      "data saved",
      "",
      "preserve",
      "data saved",
      "custom type",
    ]);
    expect(store.doc.wires?.[0]).toMatchObject({ func: "data saved", type: "custom type" });
    expect(preview(store, csv).map(({ status }) => status)).toEqual(["same"]);
  });

  it("imports localized notes into the same standard column and keeps custom data", () => {
    const store = targetStore();
    const head = [...cavityHeadings(), "Existing custom"];
    for (const [heading, value] of [
      ["Note", "italian"],
      ["Примечания", "russian"],
      ["Notes", "english"],
    ]) {
      const csv = `Cavity;To;Color;${heading}\n1;B.2;BK;${value}`;
      const rows = preview(store, csv);
      expect(rows.map(({ status }) => status)).toEqual(["update"]);
      store.edit((doc) => void applyWireImport(doc, rows));
      const table = store.doc.tables.find(({ id }) => id === "ta");
      expect(table?.head).toEqual(head);
      expect(table?.rows[0]?.slice(9)).toEqual([value, "preserve"]);
      expect(preview(store, csv).map(({ status }) => status)).toEqual(["same"]);
    }
  });

  it("uses distinct wire labels to update or add parallel wires on the same pair", () => {
    const store = targetStore();
    const existing = store.doc.wires?.[0]?.id;
    store.edit((doc) => {
      if (doc.wires?.[0]) doc.wires[0].label = "W1";
    });
    const csv = "Cavity;To;Color;Wire label\n1;B.2;RD;W1\n1;B.2;BL;W2";
    const rows = preview(store, csv);
    expect(rows.map(({ status }) => status)).toEqual(["update", "add"]);
    store.edit((doc) => void applyWireImport(doc, rows));
    expect(store.doc.wires?.find(({ id }) => id === existing)).toMatchObject({ label: "W1", color: "RD" });
    expect(store.doc.wires?.find(({ label }) => label === "W2")).toMatchObject({ color: "BL" });
    expect(store.doc.wires).toHaveLength(2);
    expect(preview(store, csv).map(({ status }) => status)).toEqual(["same", "same"]);
    expect(
      preview(store, "Cavity;To;Color;Wire label\n1;B.2;RD;W1\n1;B.2;BK;W1").map(({ status }) => status),
    ).toEqual(["conflict", "conflict"]);
    expect(
      preview(store, "Cavity;To;Color;Wire label\n1;B.2;RD;\n1;B.2;BK;W1").map(({ status }) => status),
    ).toEqual(["conflict", "conflict"]);
  });

  it("reports duplicate arbitrary headings and unresolved wire destinations without changing the table", () => {
    const store = targetStore();
    const before = JSON.stringify(store.doc);
    expect(preview(store, "Cavity;To;Notes;Notes\n1;B.2;a;b")[0]?.reason).toBe("ambiguous-column");
    expect(preview(store, "Cavity;To;Notes\n1;Z.2;a")[0]?.reason).toBe("unknown-endpoint");
    expect(JSON.stringify(store.doc)).toBe(before);
  });
});
