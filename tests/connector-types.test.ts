import { describe, expect, it, vi } from "vitest";
import { addEntry, catalogOf, entryRow, fieldColumn, removeEntry } from "@/core/catalog";
import {
  connectorTypeChoices,
  connectorTypeConflicts,
  connectorTypeForTable,
  normalizeConnectorTypes,
  placeTypedConnector,
} from "@/core/connector-types";
import { emptyDoc, normalizeDoc, tableColumns } from "@/core/doc";
import { catalogTable, cavityTable } from "@/core/factories";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";
import { createPhysicalWire } from "@/core/wire-edit";
import { parseCsv } from "@/core/wirelist";
import { validateDoc } from "@/core/validate";
import { t } from "@/i18n";

const first = (doc: HarnessDoc) => connectorTypeChoices(doc).find((type) => type.id === "delphi-15300027")!;
const second = (doc: HarnessDoc) => connectorTypeChoices(doc).find((type) => type.id === "te-282191-1")!;
const boardAt = { x: 70, y: 120 };
const schematicAt = { x: 380, y: 50 };

describe("connector type snapshots", () => {
  it("uses the stored projections in preference to the bundled part", () => {
    const doc = emptyDoc();
    const custom = structuredClone(first(doc));
    custom.name = "Stored variant";
    custom.wireSide.contacts[0]!.x = 20;
    doc.connectorTypes = [custom];
    const table = cavityTable(t, 0, 0);
    table.connectorTypeId = custom.id;
    table.rows = custom.pins.map((pin) => [pin]);
    doc.tables.push(table);

    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(connectorTypeChoices(reopened)).toHaveLength(2);
    expect(connectorTypeForTable(reopened, reopened.tables[0]!)).toEqual(custom);
  });

  it("keeps qualified strokes and one position per label in a portable snapshot", () => {
    const definition = structuredClone(first(emptyDoc()));
    definition.pins.push(" B ", "");
    definition.wireSide.outlines.push([{ x: 7, y: 7 }]);
    definition.wireSide.outlines.push([
      { x: 5, y: 5 },
      { x: Infinity, y: 5 },
    ]);
    definition.latchSide.outlines.push([
      { x: 101, y: 30 },
      { x: 40, y: 30 },
    ]);
    definition.wireSide.contacts.push({ label: " B ", x: 1, y: 1 }, { label: "other", x: 10, y: 20 });

    const [valid] = normalizeConnectorTypes([definition, definition]);
    expect(valid?.pins).toEqual(["B", "A"]);
    expect(valid?.wireSide.outlines).toEqual(first(emptyDoc()).wireSide.outlines);
    expect(valid?.latchSide.outlines).toEqual(first(emptyDoc()).latchSide.outlines);
    expect(valid?.wireSide.contacts).toEqual(first(emptyDoc()).wireSide.contacts);
    definition.latchSide.contacts[0]!.x = Number.NaN;
    expect(normalizeConnectorTypes([definition])).toEqual([]);
  });

  it("leaves a legacy housing generic even when its article matches a built-in type", () => {
    const doc = emptyDoc();
    const type = first(doc);
    const housing = catalogTable(t, "housings", 0, 0);
    addEntry(housing, { name: type.name, partNumber: type.partNumber });
    const table = cavityTable(t, 0, 0);
    table.housing = type.name;
    doc.tables = [housing, table];

    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(reopened.connectorTypes).toBeUndefined();
    expect(connectorTypeForTable(reopened, reopened.tables[1]!)).toBeUndefined();
    expect(reopened.tables[1]?.rows.map((row) => row[0])).toEqual(["1", "2"]);
  });
});

describe("typed connector integrity", () => {
  function placed(): { store: Store; id: string } {
    const store = new Store();
    let id = "";
    store.edit((doc) => {
      id = placeTypedConnector(doc, t, first(doc), boardAt, schematicAt).table.id;
    });
    return { store, id };
  }

  it("rolls back a renamed, removed or CSV-replaced position without saving or creating undo history", () => {
    const { store, id } = placed();
    const before = store.snapshot();
    const position = store.historyPosition;
    const save = vi.fn();
    const conflict = vi.fn();
    store.setPersister(save);
    store.on("connectorTypeConflict", conflict);

    for (const edit of [
      (doc: HarnessDoc) => {
        doc.tables.find((table) => table.id === id)!.rows[0]![0] = "C";
      },
      (doc: HarnessDoc) => {
        doc.tables.find((table) => table.id === id)!.rows.shift();
      },
      (doc: HarnessDoc) => {
        const table = doc.tables.find((candidate) => candidate.id === id)!;
        const [header, ...rows] = parseCsv("Cavity,To,PIN\nC,,\nA,,");
        table.head = header;
        table.rows = rows;
      },
    ]) {
      expect(store.edit(edit)).toBe(false);
      expect(store.snapshot()).toEqual(before);
      expect(store.historyPosition).toBe(position);
    }

    expect(save).not.toHaveBeenCalled();
    expect(conflict.mock.calls).toEqual([
      [{ kind: "pin", name: "C1", part: "15300027", pin: "C" }],
      [{ kind: "pin", name: "C1", part: "15300027", pin: "B" }],
      [{ kind: "pin", name: "C1", part: "15300027", pin: "C" }],
    ]);
  });

  it("rejects a one-way wire from another table to an unsupported contact", () => {
    const { store } = placed();
    let sourceId = "";
    store.edit((doc) => {
      sourceId = placeTypedConnector(doc, t, second(doc), { x: 200, y: 120 }, { x: 700, y: 50 }).table.id;
    });
    const before = store.snapshot();
    const changed = store.edit((doc) => {
      const source = doc.tables.find((table) => table.id === sourceId)!;
      const cols = tableColumns(source);
      const row = source.rows[0]!;
      row[cols.dest!] = "C1";
      row[cols.destPin!] = "C";
    });
    expect(changed).toBe(false);
    expect(store.snapshot()).toEqual(before);
  });

  it("allows table ordering, blank rows and multiple uses of a valid position", () => {
    const { store, id } = placed();
    expect(
      store.edit((doc) => {
        const table = doc.tables.find((candidate) => candidate.id === id)!;
        table.rows.reverse();
        table.rows.push(["B"], [""]);
      }),
    ).toBe(true);
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
    expect(
      connectorTypeForTable(
        store.doc,
        store.doc.tables.find((table) => table.id === id)!,
      )?.id,
    ).toBe("delphi-15300027");
  });

  it.each([
    ["partNumber", "different"],
    ["manufacturer", "another maker"],
    ["series", ""],
    ["cavities", "3"],
  ] as const)("rejects an incompatible change in housing %s", (key, value) => {
    const { store } = placed();
    const before = store.snapshot();
    const conflict = vi.fn();
    store.on("connectorTypeConflict", conflict);
    expect(
      store.edit((doc) => {
        catalogOf(doc, "housings")!.rows[0]![fieldColumn("housings", key)] = value;
      }),
    ).toBe(false);
    expect(store.snapshot()).toEqual(before);
    expect(conflict).toHaveBeenCalledWith({ kind: "housing", name: "C1", part: "15300027", pin: undefined });
  });

  it("preserves conflicting saved data, suppresses the physical projections and allows repair", () => {
    const { store, id } = placed();
    const raw = store.snapshot();
    raw.tables.find((table) => table.id === id)!.rows[0]![0] = "C";
    catalogOf(raw, "housings")!.rows[0]![fieldColumn("housings", "partNumber")] = "unknown";
    store.load(raw);
    const table = store.doc.tables.find((candidate) => candidate.id === id)!;
    expect(table.connectorTypeId).toBe("delphi-15300027");
    expect(table.rows[0]?.[0]).toBe("C");
    expect(catalogOf(store.doc, "housings")?.rows[0]?.[fieldColumn("housings", "partNumber")]).toBe(
      "unknown",
    );
    expect(connectorTypeForTable(store.doc, table)).toBeUndefined();
    const issues = validateDoc(store.doc, (key) => key).filter((issue) => issue.rule === "connector-types");
    expect(issues.map((issue) => issue.message)).toEqual([
      "connectorTypes.housingMismatch",
      "connectorTypes.pinMismatch",
      "connectorTypes.pinMismatch",
    ]);
    expect(
      store.edit((doc) => {
        doc.tables.find((item) => item.id === id)!.rows[0]![0] = "B";
      }),
    ).toBe(true);
    expect(
      store.edit((doc) => {
        catalogOf(doc, "housings")!.rows[0]![fieldColumn("housings", "partNumber")] = "15300027";
      }),
    ).toBe(true);
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
  });

  it("reports an unused canonical contact that is outside its assigned housing", () => {
    const { store, id } = placed();
    const raw = store.snapshot();
    raw.contacts!.push({ id: "unused-C", owner: "C1", tableId: id, cavity: "C" });
    store.load(raw);
    expect(store.doc.contacts?.some((contact) => contact.id === "unused-C")).toBe(true);
    expect(connectorTypeConflicts(store.doc)).toMatchObject([{ tableId: id, kind: "pin", pin: "C" }]);
    expect(
      connectorTypeForTable(
        store.doc,
        store.doc.tables.find((table) => table.id === id)!,
      ),
    ).toBeUndefined();
  });
});

describe("placing specific connectors", () => {
  it("places and wires two kinds with the same labels in the table and both projections", () => {
    const store = new Store();
    store.edit((doc) => placeTypedConnector(doc, t, first(doc), boardAt, schematicAt));
    store.edit((doc) => placeTypedConnector(doc, t, second(doc), { x: 800, y: 120 }, { x: 700, y: 50 }));
    const [left, right] = store.doc.nodes;
    expect(left).toMatchObject({ name: "C1", ...boardAt });
    expect(right?.name).toBe("C2");
    expect(store.doc.schematic?.["C1"]).toEqual(schematicAt);
    const c1 = store.doc.tables.find((table) => table.node === left?.id)!;
    const c2 = store.doc.tables.find((table) => table.node === right?.id)!;
    for (const [table, pins] of [
      [c1, ["B", "A"]],
      [c2, ["1", "2", "3"]],
    ] as const) {
      const type = connectorTypeForTable(store.doc, table)!;
      expect(table.rows.map((row) => row[0])).toEqual(pins);
      expect(type.pins).toEqual(pins);
      expect(new Set(type.wireSide.contacts.map(({ label }) => label))).toEqual(new Set(pins));
      expect(new Set(type.latchSide.contacts.map(({ label }) => label))).toEqual(new Set(pins));
    }

    const from = store.doc.contacts?.find((contact) => contact.owner === "C1" && contact.cavity === "B");
    const to = store.doc.contacts?.find((contact) => contact.owner === "C2" && contact.cavity === "3");
    expect(from).toBeDefined();
    expect(to).toBeDefined();
    store.edit((doc) =>
      createPhysicalWire(doc, {
        from: from!.id,
        to: to!.id,
        label: "W1",
        color: "red",
        section: "0.5",
        func: "",
      }),
    );

    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(store.doc)));
    expect(reopened.doc.connectorTypes).toEqual(store.doc.connectorTypes);
    expect(reopened.doc.wires?.[0]).toMatchObject({ from: from!.id, to: to!.id, label: "W1" });
    expect(reopened.doc.schematic).toEqual(store.doc.schematic);
  });

  it("undoes placement as one edit and reuses an equivalent housing entry", () => {
    const store = new Store();
    const type = first(store.doc);
    const add = () => store.edit((doc) => placeTypedConnector(doc, t, type, boardAt, schematicAt));
    add();
    add();
    const catalog = catalogOf(store.doc, "housings")!;
    const quantity = fieldColumn("housings", "quantity");
    expect(catalog.rows).toHaveLength(1);
    expect(catalog.rows[0]?.[quantity]).toBe("2");
    expect(store.doc.connectorTypes).toHaveLength(1);
    expect(store.undo()).toBe(true);
    expect(store.doc.nodes.map((node) => node.name)).toEqual(["C1"]);
    expect(catalogOf(store.doc, "housings")?.rows[0]?.[quantity]).toBe("1");
    expect(store.undo()).toBe(true);
    expect(store.doc.nodes).toEqual([]);
    expect(store.doc.connectorTypes).toBeUndefined();
    expect(catalogOf(store.doc, "housings")).toBeUndefined();
  });

  it("keeps a different part with the same name and avoids an existing contact table name", () => {
    const store = new Store();
    const type = first(store.doc);
    const housing = catalogTable(t, "housings", 0, 0);
    addEntry(housing, { name: type.name, partNumber: "different" });
    store.load({ ...emptyDoc(), tables: [housing, cavityTable(t, 0, 0, "C1")] });
    let placed!: ReturnType<typeof placeTypedConnector>;
    store.edit((doc) => {
      placed = placeTypedConnector(doc, t, type, boardAt, schematicAt);
    });
    expect(placed.node.name).toBe("C2");
    expect(placed.table.housing).not.toBe(type.name);
    const catalog = catalogOf(store.doc, "housings")!;
    const article = fieldColumn("housings", "partNumber");
    expect(catalog.rows[entryRow(catalog, type.name)]?.[article]).toBe("different");
    expect(catalog.rows[entryRow(catalog, placed.table.housing!)]?.[article]).toBe(type.partNumber);
  });

  it("clears the type binding when its housing entry or housing catalogue is removed", () => {
    for (const entireCatalogue of [false, true]) {
      const store = new Store();
      const type = first(store.doc);
      store.edit((doc) => placeTypedConnector(doc, t, type, boardAt, schematicAt));
      store.edit((doc) => {
        const catalog = catalogOf(doc, "housings")!;
        if (entireCatalogue) doc.tables = doc.tables.filter((table) => table !== catalog);
        else removeEntry(doc, catalog, 0);
      });
      const table = store.doc.tables.find((table) => table.kind === "table")!;
      expect(table.housing).toBeUndefined();
      expect(table.connectorTypeId).toBeUndefined();
      expect(connectorTypeChoices(store.doc).find((choice) => choice.id === type.id)).toEqual(type);
    }
  });
});
