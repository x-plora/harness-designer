import { describe, expect, it } from "vitest";
import { componentSnapshot } from "@/core/component-library";
import { documentComponentChoices } from "@/core/document-components";
import { emptyDoc, tableColumns } from "@/core/doc";
import {
  assignWireMaterial,
  buildBomReport,
  createProductionComponent,
  wireMaterialMatches,
} from "@/core/production-bom";
import { Store } from "@/core/store";
import type { HarnessDoc, PhysicalWire } from "@/core/types";
import { approveWireCut } from "@/core/wire-cut";
import { updatePhysicalWire } from "@/core/wire-edit";
import { t } from "@/i18n";

const red = "snabcable-pvam-0p5-rd";
const redWhite = "snabcable-pvam-0p5-rd-wh";
const whiteRed = "snabcable-pvam-0p5-wh-rd";

function wire(color: string, section: string, type = "TXL"): PhysicalWire {
  return { id: "w", from: "ca", to: "cb", color, section, label: "W", func: "", type };
}

function fixture(doc: HarnessDoc, color: string, section = 0.5, sectionUnit: "mm2" | "awg" = "mm2") {
  const id = createProductionComponent(doc, {
    type: "wire",
    name: "Fixture wire",
    partNumber: "W",
    manufacturer: "Fixture manufacturer",
    properties: { wireType: "TXL", color, section, sectionUnit },
  });
  return doc.components!.find((part) => part.id === id)!;
}

function harness(): Store {
  const store = new Store();
  const head = ["Cavity", "To", "Function", "Colour", "Section", "Wire Type", "Notes"];
  store.load({
    version: 1,
    nodes: [
      { id: "a", kind: "connector", name: "A", style: "plug", x: 0, y: 0 },
      { id: "b", kind: "connector", name: "B", style: "plug", x: 600, y: 0 },
    ],
    segments: [{ id: "s", a: "a", b: "b", len: "600 mm", lengthSource: "measured" }],
    tables: [
      {
        id: "ta",
        node: "a",
        x: 0,
        y: 100,
        head,
        rows: [
          ["1", "B.1", "first", "RD", "0,5", "TXL", "note A"],
          ["1", "B.1", "second", "RD", "0,5", "TXL", "other A"],
        ],
      },
      {
        id: "tb",
        node: "b",
        x: 600,
        y: 100,
        head,
        rows: [
          ["1", "A.1", "second", "красный", "0.5", "TXL", "other B"],
          ["1", "A.1", "first", "rosso", "0.5", "TXL", "note B"],
        ],
      },
    ],
  });
  return store;
}

describe("production wire material matching", () => {
  it.each(["RD", "RT", "rosso", "red", "красный"])("finds the metric PVAM material for %s", (color) => {
    const doc = emptyDoc();
    const candidate = wire(color, "0,50", "Unrelated type");
    expect(wireMaterialMatches(doc, candidate, componentSnapshot(red)!)).toBe(true);
    expect(
      documentComponentChoices(doc, "wire")
        .filter((part) => part.id.startsWith("snabcable-pvam-") && wireMaterialMatches(doc, candidate, part))
        .map(({ id }) => id),
    ).toEqual([red]);
  });

  it.each(["RD/WH", "RT/WS", "rosso,bianco", "red+white", "красно-белый"])(
    "preserves the base/tracer order for %s",
    (color) => {
      const doc = emptyDoc();
      const candidate = wire(color, "0.5 mm²");
      expect(wireMaterialMatches(doc, candidate, componentSnapshot(redWhite)!)).toBe(true);
      expect(wireMaterialMatches(doc, candidate, componentSnapshot(whiteRed)!)).toBe(false);
      expect(wireMaterialMatches(doc, candidate, componentSnapshot(red)!)).toBe(false);
    },
  );

  it("returns all exact matches regardless of type and none for different sizes or colours", () => {
    const doc = emptyDoc();
    const custom = fixture(doc, "red");
    const choices = documentComponentChoices(doc, "wire");
    const matches = (candidate: PhysicalWire) =>
      choices.filter((part) => wireMaterialMatches(doc, candidate, part));
    expect(matches(wire("RD", "0.5")).map(({ id }) => id)).toEqual(expect.arrayContaining([red, custom.id]));
    expect(matches(wire("RD", "0.51"))).toEqual([]);
    expect(matches(wire("RD", "20 AWG"))).toEqual([]);
    expect(matches(wire("unrecognized", "0.5"))).toEqual([]);
    expect(wireMaterialMatches(doc, wire("RD", "0.5"), componentSnapshot("4P904")!)).toBe(false);
    expect(wireMaterialMatches(doc, wire("RD", "0.5"), { ...custom, properties: {} })).toBe(false);
  });

  it("uses the declared unit, supports aught gauges and does not convert approximate sizes", () => {
    const doc = emptyDoc();
    const awg = fixture(doc, "RD", 20, "awg");
    const aught = fixture(doc, "red", -3, "awg");
    const metric = componentSnapshot(red)!;
    expect(wireMaterialMatches(doc, wire("RD", "20"), awg)).toBe(false);
    expect(wireMaterialMatches(doc, wire("RD", "AWG 20"), awg)).toBe(true);
    expect(wireMaterialMatches(doc, wire("RD", "4/0"), aught)).toBe(true);
    expect(wireMaterialMatches(doc, wire("RD", "20 AWG"), metric)).toBe(false);
    doc.wireUnit = "awg";
    expect(wireMaterialMatches(doc, wire("RD", "20"), awg)).toBe(true);
    expect(wireMaterialMatches(doc, wire("RD", "0.5"), metric)).toBe(false);
    expect(wireMaterialMatches(doc, wire("RD", "0,50 кв. мм"), metric)).toBe(true);
    expect(wireMaterialMatches(doc, wire("RD", "3/0"), aught)).toBe(false);
  });

  it("retains the existing literal comparison for unrecognized custom colour names", () => {
    const doc = emptyDoc();
    const part = fixture(doc, "Custom colour");
    expect(wireMaterialMatches(doc, wire(" custom COLOUR ", "0.5"), part)).toBe(true);
    expect(wireMaterialMatches(doc, wire("another colour", "0.5"), part)).toBe(false);
  });
});

describe("production material assignment", () => {
  it("changes the selected physical wire and both of its projections in one undoable edit", () => {
    const store = harness();
    const first = store.doc.wires!.find(({ func }) => func === "first")!;
    const second = store.doc.wires!.find(({ func }) => func === "second")!;
    expect(first.sources).toHaveLength(2);
    expect(
      store.edit((doc) => {
        expect(approveWireCut(doc, first.id)).toBe(true);
      }),
    ).toBe(true);
    const before = store.snapshot();
    expect(
      store.edit((doc) => {
        expect(assignWireMaterial(doc, [first.id], red)).toBe(true);
      }),
    ).toBe(true);
    const after = store.snapshot();
    expect(after.production?.wireMaterials).toEqual({ [first.id]: red });
    expect(after.wires!.find(({ id }) => id === first.id)).toMatchObject({ type: "ПВАМ", color: "RD" });
    expect(after.wires!.find(({ id }) => id === second.id)).toEqual(
      before.wires!.find(({ id }) => id === second.id),
    );
    for (const table of after.tables) {
      const { func, type } = tableColumns(table);
      expect(table.rows.find((row) => row[func!] === "first")?.[type!]).toBe("ПВАМ");
      expect(table.rows.find((row) => row[func!] === "second")?.[type!]).toBe("TXL");
    }
    const report = buildBomReport(after, t);
    expect(report.issues.some(({ code }) => code === "bomWireMismatch")).toBe(false);
    const table = report.tables[0]!;
    const row = table.rows.find((cells) => cells[0] === red)!;
    expect(row[table.columns.findIndex(({ id }) => id === "consumption")]).toBe(0.6);
    expect(row[table.columns.findIndex(({ id }) => id === "purchaseQuantity")]).toBe(0.6);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    expect(store.doc).toEqual(after);
    expect(
      store.edit((doc) => {
        expect(assignWireMaterial(doc, [first.id], red)).toBe(false);
      }),
    ).toBe(false);
    expect(store.doc).toEqual(after);
  });

  it("retains the BOM type check, repairs a changed type on reassignment and preserves it when unassigning", () => {
    const { doc } = harness();
    const id = doc.wires![0]!.id;
    expect(assignWireMaterial(doc, [id], red)).toBe(true);
    expect(updatePhysicalWire(doc, id, { type: "TXL" })).toBe(true);
    expect(wireMaterialMatches(doc, doc.wires![0]!, componentSnapshot(red)!)).toBe(true);
    expect(buildBomReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "bomWireMismatch", blocking: true }),
    );
    expect(assignWireMaterial(doc, [id], red)).toBe(true);
    expect(doc.wires![0]!.type).toBe("ПВАМ");
    expect(assignWireMaterial(doc, [id], null)).toBe(true);
    expect(doc.production?.wireMaterials).toEqual({});
    expect(doc.wires![0]!.type).toBe("ПВАМ");
  });

  it("leaves assignments, snapshots, wire types and projections intact on rejection", () => {
    const { doc } = harness();
    const [first, second] = doc.wires!;
    const before = structuredClone(doc);
    expect(assignWireMaterial(doc, [], red)).toBe(false);
    expect(assignWireMaterial(doc, [first!.id, "missing"], red)).toBe(false);
    expect(assignWireMaterial(doc, [first!.id], "missing")).toBe(false);
    expect(assignWireMaterial(doc, [first!.id], "4P904")).toBe(false);
    expect(doc).toEqual(before);
    second!.to = "missing-contact";
    const invalid = structuredClone(doc);
    expect(assignWireMaterial(doc, [first!.id, second!.id], red)).toBe(false);
    expect(doc).toEqual(invalid);
  });
});
