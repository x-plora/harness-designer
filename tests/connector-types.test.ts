import { describe, expect, it, vi } from "vitest";
import { addEntry, catalogOf, entryRow, fieldColumn, legacyHousingChoices } from "@/core/catalog";
import { setConnectorEndProtection } from "@/core/connector-end-protection";
import {
  assignTypedConnector,
  clearConnectorHousing,
  connectorAssignmentPins,
  connectorAssignmentWires,
  connectorTypeChoices,
  connectorTypeConflicts,
  connectorTypeForTable,
  normalizeConnectorTypes,
  placeTypedConnector,
} from "@/core/connector-types";
import { emptyDoc, findNode, findTable, normalizeDoc, tableColumns } from "@/core/doc";
import { catalogTable, cavityTable } from "@/core/factories";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";
import { createPhysicalWire } from "@/core/wire-edit";
import { buildWireList, parseCsv } from "@/core/wirelist";
import { validateDoc } from "@/core/validate";
import { t } from "@/i18n";
import { serializeDoc } from "@/io/file";

const first = (doc: HarnessDoc) => connectorTypeChoices(doc).find((type) => type.id === "delphi-15300027")!;
const second = (doc: HarnessDoc) => connectorTypeChoices(doc).find((type) => type.id === "te-282191-1")!;
const boardAt = { x: 70, y: 120 };
const schematicAt = { x: 380, y: 50 };

function existingHarness(
  ownRows: string[][] | undefined,
  aRows: string[][],
  bRows: string[][],
  mated = false,
): Store {
  const head = ["Cavity", "To", "PIN", "Color", "Section", "Function", "Termination", "Notes"];
  const tables = [
    { id: "own", owner: "E1", rows: ownRows },
    { id: "a", owner: "E20", rows: aRows },
    { id: "b", owner: "E26", rows: bRows },
  ].flatMap(({ id, owner, rows }) =>
    rows ? [{ id, title: owner, node: `n-${owner}`, kind: "table", x: 25, y: 53, head, rows }] : [],
  );
  const store = new Store();
  store.load({
    version: 1,
    nodes: [
      {
        id: "n-E1",
        name: "E1",
        kind: "connector",
        style: "ring",
        x: 0,
        y: 0,
        ...(mated ? { mate: "n-E20" } : {}),
      },
      { id: "j", name: "", kind: "junction", x: 100, y: 0 },
      { id: "n-E20", name: "E20", kind: "connector", x: 150, y: 110, ...(mated ? { mate: "n-E1" } : {}) },
      { id: "n-E26", name: "E26", kind: "connector", x: 200, y: 0 },
    ],
    segments: [
      { id: "s1", a: "n-E1", b: "j", len: "400 mm" },
      { id: "s2", a: "j", b: "n-E20", len: "300 mm" },
      { id: "s3", a: "j", b: "n-E26", len: "600 mm" },
    ],
    tables,
    schematic: { E1: { x: 425, y: 41 } },
  });
  return store;
}

describe("assigning a housing to a placed connector", () => {
  it("lists physical wires from either end of a shared contact without merging identical properties", () => {
    const doc = existingHarness([["W13"], ["W14"]], [["1"]], [["1"]]).snapshot();
    const contactId = (owner: string, cavity: string) =>
      doc.contacts!.find((contact) => contact.owner === owner && contact.cavity === cavity)!.id;
    const shared = contactId("E1", "W13");
    const far = contactId("E20", "1");
    const other = contactId("E26", "1");
    const properties = { label: "W13", color: "White/Blue", section: "0.5", func: "" };
    doc.wires = [
      { ...properties, id: "forward", from: shared, to: far },
      { ...properties, id: "reverse", from: far, to: shared },
      { id: "empty", from: other, to: shared, label: "", color: "", section: "", func: "" },
      { ...properties, id: "unrelated", from: far, to: other },
    ];

    expect(connectorAssignmentWires(doc, "E1")).toEqual(
      new Map([
        [
          "W13",
          [
            { id: "forward", label: "W13", color: "White/Blue", section: "0.5" },
            { id: "reverse", label: "W13", color: "White/Blue", section: "0.5" },
            { id: "empty", label: "", color: "", section: "" },
          ],
        ],
      ]),
    );
    expect(connectorAssignmentWires(doc, "unknown").size).toBe(0);
    expect(connectorAssignmentWires({ ...doc, wires: [] }, "E1").size).toBe(0);
  });

  it("can drop positions marked as not connected and keeps the selected rows", () => {
    const store = existingHarness([["1", " NC ", "n.c."], ["2", "—", "/"], ["3", "n/a", "–"], [""]], [], []);
    expect(store.doc.wires).toEqual([]);
    expect(connectorAssignmentPins(store.doc, "E1")).toEqual([
      { label: "1", required: false },
      { label: "2", required: false },
      { label: "3", required: false },
    ]);

    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            "E1",
            first(doc),
            new Map([
              ["1", "A"],
              ["2", "B"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(store.doc.tables.find(({ id }) => id === "own")?.rows).toEqual([
      ["A", "", "", "", "", "", " NC ", "n.c.", "", ""],
      ["B", "", "", "", "", "", "—", "/", "", ""],
      ["", "", "", "", "", "", "", "", "", ""],
    ]);
    expect(store.doc.wires).toEqual([]);
  });

  it("protects notes and destination text beyond the existing not-connected markers", () => {
    const { doc } = existingHarness(
      [
        ["1", "NC", "", "", "", "", "", "NC"],
        ["2", "NC", "NC pin"],
      ],
      [],
      [],
    );
    expect(connectorAssignmentPins(doc, "E1")).toEqual([
      { label: "1", required: true },
      { label: "2", required: true },
    ]);
  });

  it("keeps the node, both shared-contact wires, mirror rows and manual routes through save and undo", () => {
    const store = existingHarness(
      [
        ["W13", "E20", "W13", "red", "0.5", "sensor", "", "keep first"],
        ["unused"],
        ["W13", "E26", "W13", "blue", "1.5", "signal", "", "keep second"],
        ["W14", "", "", "", "", "", "spare terminal", "keep unused data"],
      ],
      [["W13", "E1", "W13", "red", "0.5"]],
      [["W13", "E1", "W13", "blue", "1.5"]],
    );
    store.edit((doc) => {
      doc.wires![0]!.manualRoute = [
        { segmentId: "s1", direction: "forward" },
        { segmentId: "s2", direction: "forward" },
      ];
      doc.wires![0]!.sourceRoute = "raw route note";
    });
    const original = store.snapshot();
    const id = original.contacts?.find((contact) => contact.owner === "E1" && contact.cavity === "W13")?.id;
    expect(connectorAssignmentPins(store.doc, "E1")).toEqual([
      { label: "W13", required: true },
      { label: "unused", required: false },
      { label: "W14", required: true },
    ]);

    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            "E1",
            first(doc),
            new Map([
              ["W13", "B"],
              ["W14", "A"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(store.doc.nodes.find((node) => node.id === "n-E1")).toMatchObject({ name: "E1", x: 0, y: 0 });
    expect(store.doc.schematic).toEqual(original.schematic);
    expect(store.doc.segments).toEqual(original.segments);
    expect(store.doc.contacts?.find((contact) => contact.id === id)).toMatchObject({
      owner: "E1",
      cavity: "B",
      nodeId: "n-E1",
      tableId: "own",
    });
    const previousWires = new Map(original.wires?.map((wire) => [wire.id, wire]));
    expect(store.doc.wires?.map((wire) => wire.id)).toEqual(original.wires?.map((wire) => wire.id));
    for (const [index, wire] of (store.doc.wires ?? []).entries()) {
      expect(wire).toMatchObject({
        ...previousWires.get(wire.id),
        sources: [
          { tableId: "own", row: index },
          { tableId: index === 0 ? "a" : "b", row: 0 },
        ],
      });
    }
    const table = store.doc.tables.find((candidate) => candidate.id === "own")!;
    expect(table.rows.map((row) => [row[0], row[9]])).toEqual([
      ["B", "keep first"],
      ["B", "keep second"],
      ["A", "keep unused data"],
    ]);
    expect(store.doc.tables.find(({ id }) => id === "a")?.rows[0]?.[7]).toBe("B");
    expect(store.doc.tables.find(({ id }) => id === "b")?.rows[0]?.[7]).toBe("B");
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
    expect(validateDoc(store.doc, (key) => key).filter((issue) => issue.rule === "cross-references")).toEqual(
      [],
    );
    const after = store.snapshot();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(original);
    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(after)));
    expect(reopened.doc.wires).toEqual(after.wires);
    expect(reopened.doc.contacts).toEqual(after.contacts);
    expect(reopened.doc.tables.find(({ id }) => id === "own")).toEqual(table);
  });

  it("swaps positions without cycling references or replacing either contact", () => {
    const store = existingHarness(
      [
        ["B", "E20", "1", "red"],
        ["A", "E26", "1", "blue"],
      ],
      [["1", "E1", "B", "red"]],
      [["1", "E1", "A", "blue"]],
    );
    const before = store.snapshot();
    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            "E1",
            first(doc),
            new Map([
              ["A", "B"],
              ["B", "A"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    for (const contact of before.contacts?.filter((item) => item.owner === "E1") ?? []) {
      expect(store.doc.contacts?.find(({ id }) => id === contact.id)?.cavity).toBe(
        contact.cavity === "A" ? "B" : "A",
      );
    }
    expect(store.doc.wires?.map(({ id, from, to }) => [id, from, to])).toEqual(
      before.wires?.map(({ id, from, to }) => [id, from, to]),
    );
    expect(store.doc.tables.find(({ id }) => id === "a")?.rows[0]?.[7]).toBe("A");
    expect(store.doc.tables.find(({ id }) => id === "b")?.rows[0]?.[7]).toBe("B");
  });

  it("gives a formerly bare end a cavity and creates a reverse row for each of its wires", () => {
    const store = existingHarness(
      undefined,
      [["1", "E1 (existing note)", "", "red"]],
      [["1", "E1", "", "blue"]],
    );
    const before = store.snapshot();
    const bare = before.contacts?.find((contact) => contact.owner === "E1");
    expect(connectorAssignmentPins(store.doc, "E1")).toEqual([{ label: "", required: true }]);
    expect(
      connectorAssignmentWires(before, "E1")
        .get("")
        ?.map(({ color }) => color),
    ).toEqual(["red", "blue"]);
    expect(
      store.edit((doc) => {
        expect(assignTypedConnector(doc, t, "E1", first(doc), new Map([["", "B"]]))).toBe(true);
      }),
    ).toBe(true);
    const assigned = store.doc.tables.find((table) => table.node === "n-E1")!;
    expect(store.doc.contacts?.find((contact) => contact.id === bare?.id)).toMatchObject({
      cavity: "B",
      tableId: assigned.id,
      nodeId: "n-E1",
    });
    expect(assigned.rows.map((row) => row[0])).toEqual(["B", "A", "B"]);
    for (const wire of store.doc.wires ?? [])
      expect(wire.sources?.some(({ tableId }) => tableId === assigned.id)).toBe(true);
    const byId = new Map(store.doc.wires?.map((wire) => [wire.id, wire]));
    expect(before.wires?.every((wire) => byId.get(wire.id)?.toDisplay === wire.toDisplay)).toBe(true);
    const final = new Store();
    final.load(JSON.parse(JSON.stringify(store.doc)));
    expect(buildWireList(final.doc).map(({ to }) => to)).toEqual(["E1.B", "E1.B"]);
    expect(validateDoc(final.doc, (key) => key).filter((issue) => issue.rule === "cross-references")).toEqual(
      [],
    );
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("rejects incomplete or colliding mappings before changing anything", () => {
    const { doc } = existingHarness(
      [
        ["B", "E20", "B"],
        ["A", "", "", "", "", "", "", "required note"],
      ],
      [["B", "E1", "B"]],
      [],
    );
    const before = JSON.stringify(doc);
    for (const mappings of [
      new Map([["B", "B"]]),
      new Map([
        ["B", "B"],
        ["A", "B"],
      ]),
      new Map([
        ["B", "B"],
        ["A", "not present"],
      ]),
      new Map([
        ["B", "B"],
        ["A", "A"],
        ["unknown input", "A"],
      ]),
    ]) {
      expect(assignTypedConnector(doc, t, "E1", first(doc), mappings)).toBe(false);
      expect(JSON.stringify(doc)).toBe(before);
    }
  });

  it("requires the live positions at a mated connector to retain their labels", () => {
    const store = existingHarness([["B", "E26", "1"], ["A"]], [["B"], ["A"]], [["1", "E1", "B"]], true);
    const before = store.snapshot();
    expect(connectorAssignmentPins(store.doc, "E1")).toEqual([
      { label: "B", required: true, fixed: true },
      { label: "A", required: true, fixed: true },
    ]);
    expect(
      assignTypedConnector(
        store.doc,
        t,
        "E1",
        first(store.doc),
        new Map([
          ["B", "A"],
          ["A", "B"],
        ]),
      ),
    ).toBe(false);
    expect(store.doc).toEqual(before);
    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            "E1",
            first(doc),
            new Map([
              ["B", "B"],
              ["A", "A"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(store.doc.nodes.find((node) => node.id === "n-E1")?.mate).toBe("n-E20");
  });
});

describe("clearing an assigned housing", () => {
  it("keeps contacts, wires, mates and all end protection while clearing the housing usage", () => {
    const store = existingHarness(
      [["A", "E26", "1", "red", "0.5", "sensor", "", "keep note"], ["B"]],
      [["A"], ["B"]],
      [["1", "E1", "A", "red", "0.5"]],
      true,
    );
    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            "E1",
            first(doc),
            new Map([
              ["A", "A"],
              ["B", "B"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    // This older drawing predates the catalog's confirmed Delphi terminal list.
    const historical = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    const housing = historical.components!.find(({ id }) => id === first(store.doc).id)!;
    const properties = housing.properties as Record<string, unknown>;
    delete properties.compatibleTerminalIds;
    delete properties.compatibleTerminalIdsByPin;
    store.load(historical);
    const contact = store.doc.contacts!.find(({ nodeId, cavity }) => nodeId === "n-E1" && cavity === "A")!;
    const wireId = store.doc.wires![0]!.id;
    expect(
      store.edit((doc) => {
        doc.contacts!.find(({ id }) => id === contact.id)!.unconfirmed = true;
        doc.wires![0]!.manualRoute = [
          { segmentId: "s1", direction: "forward" },
          { segmentId: "s3", direction: "forward" },
        ];
        doc.tables.push(catalogTable(t, "terminations", 0, 0));
        expect(
          setConnectorEndProtection(doc, "n-E1", {
            bootId: "5903-3724242-01",
            contacts: [
              {
                contactId: contact.id,
                terminalId: "G155",
                insulatorId: "G155-insulator",
                heatShrink: { mode: "wires", productId: "heat-shrink-adhesive", wireIds: [wireId] },
              },
            ],
          }),
        ).toBe(true);
      }),
    ).toBe(true);
    const before = store.snapshot();
    const type = first(before);
    const originalTable = findTable(before, "own")!;
    const originalNode = findNode(before, "n-E1")!;
    const expectedTable = structuredClone(originalTable);
    delete expectedTable.connectorTypeId;
    delete expectedTable.housing;
    delete expectedTable.legacyHousingId;
    const originalSpecification = buildProtectionSpecification(before);
    expect(originalSpecification.map(({ kind, quantity }) => ({ kind, quantity }))).toEqual([
      { kind: "terminal", quantity: 1 },
      { kind: "boot", quantity: 1 },
      { kind: "insulator", quantity: 1 },
      { kind: "heat-shrink", quantity: 1 },
    ]);
    expect(catalogOf(before, "housings")?.rows).toHaveLength(1);
    const verify = () => {
      expect(findNode(store.doc, "n-E1")).toEqual({ ...originalNode, style: "pin" });
      expect(findNode(store.doc, "n-E20")?.mate).toBe("n-E1");
      expect(findTable(store.doc, "own")).toEqual(expectedTable);
      expect(store.doc.contacts).toEqual(before.contacts);
      expect(store.doc.wires).toEqual(before.wires);
      expect(store.doc.segments).toEqual(before.segments);
      expect(connectorTypeChoices(store.doc).find(({ id }) => id === type.id)).toEqual(type);
      expect(catalogOf(store.doc, "housings")?.rows).toEqual([]);
      expect(catalogOf(store.doc, "terminations")).toEqual(catalogOf(before, "terminations"));
      expect(buildProtectionSpecification(store.doc)).toEqual(originalSpecification);
    };

    const historyPosition = store.historyPosition;
    expect(
      store.edit((doc) => {
        expect(clearConnectorHousing(doc, "n-E1")).toBe(true);
      }),
    ).toBe(true);
    expect(store.historyPosition).toBe(historyPosition + 1);
    verify();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    verify();
    store.load(JSON.parse(serializeDoc(store.doc)));
    verify();
  });

  it("clears the housing symbol for an unprotected connector and accepts a prepared bare end", () => {
    const store = new Store();
    store.load(emptyDoc());
    let nodeId = "";
    let tableId = "";
    store.edit((doc) => {
      const { node, table } = placeTypedConnector(doc, t, first(doc), boardAt, schematicAt);
      nodeId = node.id;
      tableId = table.id;
    });
    const raw = store.snapshot();
    findTable(raw, tableId)!.legacyHousingId = first(raw).id;
    store.load(raw);
    const beforeContacts = structuredClone(store.doc.contacts);
    const beforeRows = structuredClone(findTable(store.doc, tableId)!.rows);
    expect(
      store.edit((doc) => {
        expect(clearConnectorHousing(doc, nodeId)).toBe(true);
      }),
    ).toBe(true);
    expect(findNode(store.doc, nodeId)?.style).toBe("none");
    expect(findTable(store.doc, tableId)?.connectorTypeId).toBeUndefined();
    expect(findTable(store.doc, tableId)?.housing).toBeUndefined();
    expect(findTable(store.doc, tableId)?.legacyHousingId).toBeUndefined();
    expect(findTable(store.doc, tableId)?.rows).toEqual(beforeRows);
    expect(store.doc.contacts).toEqual(beforeContacts);
    expect(catalogOf(store.doc, "housings")?.rows).toEqual([]);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(store.doc, nodeId)?.style).toBe("none");

    const doc = emptyDoc();
    doc.nodes.push(
      { id: "bare", kind: "connector", name: "E1", style: "none", refs: "", x: 0, y: 0 },
      { id: "junction", kind: "junction", name: "", style: "none", refs: "", x: 100, y: 0 },
      { id: "splice", kind: "connector", name: "S1", style: "splice", refs: "", x: 200, y: 0 },
    );
    const before = structuredClone(doc);
    expect(clearConnectorHousing(doc, "bare")).toBe(true);
    expect(clearConnectorHousing(doc, "missing")).toBe(false);
    expect(clearConnectorHousing(doc, "junction")).toBe(false);
    expect(clearConnectorHousing(doc, "splice")).toBe(false);
    expect(doc).toEqual(before);
  });
});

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
    expect(connectorTypeChoices(reopened).filter((type) => type.id === custom.id)).toEqual([custom]);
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

  it("keeps a top view without visible contacts while requiring complete electrical faces", () => {
    const definition = structuredClone(
      connectorTypeChoices(emptyDoc()).find((type) => type.id === "aptiv-33504115-black")!,
    );
    expect(definition.topSide?.contacts).toEqual([]);
    expect(normalizeConnectorTypes([definition])).toEqual([definition]);

    const incomplete = structuredClone(definition);
    incomplete.latchSide.contacts.pop();
    expect(normalizeConnectorTypes([incomplete])).toEqual([]);
    incomplete.latchSide = definition.latchSide;
    incomplete.topSide!.outlines = [];
    expect(normalizeConnectorTypes([incomplete])).toEqual([]);

    delete definition.topSide;
    expect(normalizeConnectorTypes([definition])).toEqual([definition]);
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
    store.load(emptyDoc());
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
  ] as const)("regenerates the derived housing report if its %s is edited", (key, value) => {
    const { store } = placed();
    const before = store.snapshot();
    expect(
      store.edit((doc) => {
        catalogOf(doc, "housings")!.rows[0]![fieldColumn("housings", key)] = value;
      }),
    ).toBe(false);
    expect(store.snapshot()).toEqual(before);
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
  });

  it("preserves conflicting saved data, suppresses the physical projections and allows repair", () => {
    const { store, id } = placed();
    const raw = store.snapshot();
    // The old file format kept two separate sources of component information.
    delete raw.componentAssignments;
    raw.tables.find((table) => table.id === id)!.rows[0]![0] = "C";
    catalogOf(raw, "housings")!.rows[0]![fieldColumn("housings", "partNumber")] = "unknown";
    store.load(raw);
    const table = store.doc.tables.find((candidate) => candidate.id === id)!;
    expect(table.connectorTypeId).toBe("delphi-15300027");
    expect(table.rows[0]?.[0]).toBe("C");
    expect(table.legacyHousingId).toBeDefined();
    const original = store.doc.components?.find((part) => part.id === table.legacyHousingId);
    expect(original?.partNumber).toBe("unknown");
    const properties = original?.properties as { legacyCatalogRow?: string[] } | undefined;
    expect(properties?.legacyCatalogRow?.[fieldColumn("housings", "partNumber")]).toBe("unknown");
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
        expect(
          assignTypedConnector(
            doc,
            t,
            "C1",
            first(doc),
            new Map([
              ["A", "A"],
              ["B", "B"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
    expect(store.doc.tables.find((item) => item.id === id)?.legacyHousingId).toBeUndefined();
    expect(store.doc.components?.some((part) => part.id === original?.id)).toBe(true);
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
  it.each([
    { id: "delphi-12162279", pins: ["A", "B", "C"], wire: ["A", "B", "C"], latch: ["C", "B", "A"] },
    {
      id: "dc-sm-4p-latch",
      pins: ["1", "2", "3", "4"],
      wire: ["1", "2", "3", "4"],
      latch: ["4", "3", "2", "1"],
    },
    {
      id: "dc-sm-4p-panel",
      pins: ["1", "2", "3", "4"],
      wire: ["4", "3", "2", "1"],
      latch: ["1", "2", "3", "4"],
    },
    { id: "din43650-c-8mm", pins: ["1", "2", "PE"], wire: ["1", "2"], latch: ["2", "1"] },
    { id: "sb202-l", pins: ["1", "2", "PE"], wire: ["1", "2"], latch: ["2", "1"] },
    { id: "sb202-l-diode", pins: ["1", "2", "PE"], wire: ["1", "2"], latch: ["2", "1"] },
  ])("places $id with the correct pin positions and saves both projections", ({ id, pins, wire, latch }) => {
    const store = new Store();
    const type = connectorTypeChoices(store.doc).find((choice) => choice.id === id)!;
    store.edit((doc) => placeTypedConnector(doc, t, type, boardAt, schematicAt));
    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(store.doc)));

    const table = reopened.doc.tables.find((candidate) => candidate.connectorTypeId === id)!;
    const definition = connectorTypeForTable(reopened.doc, table)!;
    expect(table.rows.map((row) => row[0])).toEqual(pins);
    expect(reopened.doc.connectorTypes).toEqual([type]);
    for (const [view, expected] of [
      [definition.wireSide, wire],
      [definition.latchSide, latch],
    ] as const) {
      const leftToRight = view.contacts
        .filter((contact) => contact.label !== "PE")
        .sort((a, b) => a.x - b.x)
        .map(({ label }) => label);
      expect(leftToRight).toEqual(expected);
      if (pins.includes("PE")) {
        const earth = view.contacts.find((contact) => contact.label === "PE")!;
        expect(earth.x).toBe(50);
        expect(earth.y).toBeLessThan(view.contacts.find((contact) => contact.label === "1")!.y);
      }
    }
  });

  it("places Aptiv 33504115 BLACK with all 24 contacts and three portable projections", () => {
    const store = new Store();
    const type = connectorTypeChoices(store.doc).find((choice) => choice.id === "aptiv-33504115-black")!;
    const pins = ["A", "B", "C"].flatMap((row) => Array.from({ length: 8 }, (_, i) => `${i + 1}${row}`));
    expect(type).toMatchObject({ name: "Aptiv 33504115 BLACK", partNumber: "33504115", pins });
    expect(type.topSide?.outlines.length).toBeGreaterThan(0);
    expect(type.topSide?.contacts).toEqual([]);
    const before = store.snapshot();
    expect(store.edit((doc) => placeTypedConnector(doc, t, type, boardAt, schematicAt))).toBe(true);
    const placed = store.snapshot();
    expect(store.undo()).toBe(true);
    expect(store.snapshot()).toEqual(before);
    expect(store.redo()).toBe(true);
    expect(store.snapshot()).toEqual(placed);

    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(store.doc)));
    const table = reopened.doc.tables.find((candidate) => candidate.connectorTypeId === type.id)!;
    const definition = connectorTypeForTable(reopened.doc, table)!;
    expect(table.rows.map((row) => row[0])).toEqual(pins);
    expect(reopened.doc.contacts?.map((contact) => contact.cavity)).toEqual(pins);
    expect(reopened.doc.connectorTypes).toEqual([type]);
    expect(connectorTypeConflicts(reopened.doc)).toEqual([]);
    expect(definition.topSide).toEqual(type.topSide);
    for (const row of ["A", "B", "C"]) {
      const expected = pins.filter((pin) => pin.endsWith(row));
      const rear = definition.wireSide.contacts
        .filter((pin) => pin.label.endsWith(row))
        .sort((a, b) => a.x - b.x);
      const front = definition.latchSide.contacts
        .filter((pin) => pin.label.endsWith(row))
        .sort((a, b) => a.x - b.x);
      expect(rear.map((pin) => pin.label)).toEqual(expected);
      expect(front.map((pin) => pin.label)).toEqual([...expected].reverse());
      expect(rear.map((pin) => pin.y)).toEqual(front.map((pin) => pin.y));
    }
    for (const view of [definition.wireSide, definition.latchSide]) {
      const y = (label: string) => view.contacts.find((pin) => pin.label === label)!.y;
      expect(y("1C")).toBeLessThan(y("1B"));
      expect(y("1B")).toBeLessThan(y("1A"));
    }
  });

  it("counts DC SM halves and SB202-L variants as different housings", () => {
    const store = new Store();
    const choices = connectorTypeChoices(store.doc);
    const ids = ["dc-sm-4p-latch", "dc-sm-4p-panel", "sb202-l", "sb202-l-diode"];
    const types = ids.map((id) => choices.find((choice) => choice.id === id)!);
    for (const type of [...types, ...types]) {
      store.edit((doc) => placeTypedConnector(doc, t, type, boardAt, schematicAt));
    }

    const catalog = catalogOf(store.doc, "housings")!;
    const quantity = fieldColumn("housings", "quantity");
    const article = fieldColumn("housings", "partNumber");
    expect(catalog.rows.map((row) => [row[0], row[article], row[quantity]])).toEqual(
      types.map(({ name, partNumber }) => [name, partNumber, "2"]),
    );
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
  });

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
    expect(placed.table.connectorTypeId).toBe(type.id);
    const catalog = catalogOf(store.doc, "housings")!;
    const article = fieldColumn("housings", "partNumber");
    expect(legacyHousingChoices(store.doc)).toContainEqual(
      expect.objectContaining({ name: type.name, partNumber: "different" }),
    );
    expect(catalog.rows).toHaveLength(1);
    expect(catalog.rows[entryRow(catalog, placed.table.housing!)]?.[article]).toBe(type.partNumber);
  });

  it("preserves the type binding when its derived housing entry or report is removed", () => {
    for (const entireCatalogue of [false, true]) {
      const store = new Store();
      store.load(emptyDoc());
      const type = first(store.doc);
      store.edit((doc) => placeTypedConnector(doc, t, type, boardAt, schematicAt));
      const before = store.snapshot();
      expect(
        store.edit((doc) => {
          const catalog = catalogOf(doc, "housings")!;
          if (entireCatalogue) doc.tables = doc.tables.filter((table) => table !== catalog);
          else catalog.rows.splice(0, 1);
        }),
      ).toBe(entireCatalogue);
      const table = store.doc.tables.find((table) => table.kind === "table")!;
      expect(table.housing).toBe(type.name);
      expect(table.connectorTypeId).toBe(type.id);
      expect(connectorTypeForTable(store.doc, table)?.id).toBe(type.id);
      expect(connectorTypeChoices(store.doc).find((choice) => choice.id === type.id)).toEqual(type);
      if (entireCatalogue) {
        expect(catalogOf(store.doc, "housings")).toBeUndefined();
        expect(store.undo()).toBe(true);
      }
      expect(store.snapshot()).toEqual(before);
    }
  });
});
