import { describe, expect, it } from "vitest";
import { verifyGeometry } from "../shared/component-library.mjs";
import { equipmentPropertiesProblem, validEquipmentProperties } from "../shared/component-rules.mjs";
import { isLibraryComponent } from "@/core/component-library";

const baseDescriptor = {
  schemaVersion: 1,
  id: "equipment-fixture",
  type: "equipment",
  partNumber: "EQ-FIXTURE",
  name: { ru: "Испытание", en: "Fixture", it: "Prova" },
  shortName: { ru: "Испытание", en: "Fixture", it: "Prova" },
  unit: "piece",
  views: { body: "fixture.svg" },
};

const descriptor = (properties: unknown) => ({ ...baseDescriptor, properties });

const directProperties = (): Record<string, unknown> => ({
  connection: "direct",
  designationPrefix: "FB",
  fuseStyle: "ato",
  nodes: ["A1", "B1"],
  pins: [{ id: "A1.1", x: 10, y: 20, node: "A1" }],
  fuseSlots: [{ id: "F1", x: 30, y: 40, from: "A1", to: "B1" }],
});

const cableProperties = (): Record<string, unknown> => ({
  nominalLengthMm: 1000,
  outerDiameterMm: 4,
  conductors: [
    { id: "1", color: "BN", section: 0.25, sectionUnit: "mm2", func: "+V" },
    { id: "2", color: "BU", section: 0.5, sectionUnit: "mm2", func: "0 V" },
  ],
});

function expectAccepted(properties: unknown) {
  const candidate = descriptor(properties);
  expect(equipmentPropertiesProblem(properties)).toBeNull();
  expect(validEquipmentProperties(properties)).toBe(true);
  expect(() => verifyGeometry(candidate)).not.toThrow();
  expect(isLibraryComponent(candidate)).toBe(true);
}

function expectRejected(properties: unknown, message: RegExp) {
  const candidate = descriptor(properties);
  expect(equipmentPropertiesProblem(properties)).not.toBeNull();
  expect(validEquipmentProperties(properties)).toBe(false);
  expect(() => verifyGeometry(candidate)).toThrow(message);
  expect(() => verifyGeometry(candidate)).toThrow(/equipment-fixture/);
  expect(isLibraryComponent(candidate)).toBe(false);
}

describe("shared equipment properties rule", () => {
  it("accepts valid direct and cable properties", () => {
    expectAccepted(directProperties());
    expectAccepted({ ...directProperties(), designationPrefix: undefined, fuseStyle: undefined });
    expectAccepted({ ...directProperties(), fuseSlots: [] });
    expectAccepted({
      ...directProperties(),
      pins: [
        { id: "A1.1", x: 0, y: 0, node: "A1" },
        { id: "B1.1", x: 0, y: 0, node: "B1" },
      ],
    });
    expectAccepted(cableProperties());
    expectAccepted({
      ...cableProperties(),
      connector: { componentId: "connector-1", pins: { "1": "A", "2": "B" } },
    });
    expectAccepted({
      ...cableProperties(),
      conductors: [
        { id: "A1", color: "BN", section: -3, sectionUnit: "awg", func: "" },
        { id: "B2", color: "BU", section: 40, sectionUnit: "awg", func: "0" },
      ],
    });
  });

  it("rejects mixed direct and cable forms", () => {
    for (const field of ["nominalLengthMm", "outerDiameterMm", "conductors", "connector"]) {
      expectRejected(
        { ...directProperties(), [field]: cableProperties()[field] },
        /Mixed equipment properties/i,
      );
    }
    expectRejected({ ...cableProperties(), connection: "direct" }, /Mixed equipment properties/i);
    expectRejected({ ...cableProperties(), fuseSlots: [] }, /Mixed equipment properties/i);
  });

  it("rejects invalid direct designations, nodes, pins and fuse slots", () => {
    for (const patch of [
      { designationPrefix: " " },
      { fuseStyle: "" },
      { fuseStyle: " " },
      { nodes: "A1" },
      { nodes: [] },
      { nodes: ["A1", "A1"] },
      { nodes: ["A1", " "] },
      { pins: "A1.1" },
      { pins: [] },
      {
        pins: [
          { id: "A1.1", x: 0, y: 0, node: "A1" },
          { id: "A1.1", x: 1, y: 1, node: "A1" },
        ],
      },
      { pins: [{ id: "A1.1", x: 0, y: 0, node: "missing" }] },
      { pins: [{ id: "A1.1", x: 0, y: 0, node: "A1", extra: true }] },
      { pins: [{ id: "A1.1", x: -1, y: 0, node: "A1" }] },
      { pins: [{ id: "A1.1", x: 0, y: -1, node: "A1" }] },
      { pins: [{ id: "A1.1", x: Number.NaN, y: 0, node: "A1" }] },
      { pins: [{ id: "A1.1", x: 0, y: Number.POSITIVE_INFINITY, node: "A1" }] },
      { pins: [{ id: "", x: 0, y: 0, node: "A1" }] },
      { fuseSlots: "F1" },
      { fuseSlots: [{ id: "F1", x: 0, y: 0, from: "A1", to: "A1" }] },
      {
        fuseSlots: [
          { id: "F1", x: 0, y: 0, from: "A1", to: "B1" },
          { id: "F1", x: 1, y: 1, from: "A1", to: "B1" },
        ],
      },
      { fuseSlots: [{ id: "F1", x: 0, y: 0, from: "A1", to: "B1", extra: true }] },
      { fuseSlots: [{ id: "F1", x: -1, y: 0, from: "A1", to: "B1" }] },
      { fuseSlots: [{ id: "F1", x: 0, y: -1, from: "A1", to: "B1" }] },
      { fuseSlots: [{ id: "F1", x: Number.NaN, y: 0, from: "A1", to: "B1" }] },
      { fuseSlots: [{ id: "F1", x: 0, y: Number.POSITIVE_INFINITY, from: "A1", to: "B1" }] },
      { fuseSlots: [{ id: "F1", x: 0, y: 0, from: "missing", to: "B1" }] },
      { fuseSlots: [{ id: "F1", x: 0, y: 0, from: "A1", to: "missing" }] },
      { fuseSlots: [{ id: "", x: 0, y: 0, from: "A1", to: "B1" }] },
    ]) {
      const properties = { ...directProperties(), ...patch };
      const message =
        "nodes" in patch || "pins" in patch || "fuseSlots" in patch
          ? /equipment (?:nodes|node|pins|pin|fuse slots|fuse slot)/i
          : /equipment designation or fuse style/i;
      expectRejected(properties, message);
    }
  });

  it("reports specific readable errors for representative direct problems", () => {
    expectRejected({ ...directProperties(), nominalLengthMm: 1 }, /Mixed equipment properties/i);
    expectRejected(
      { ...directProperties(), pins: [{ id: "A1.1", x: 0, y: 0, node: "A1", extra: true }] },
      /equipment pin/i,
    );
    expectRejected(
      { ...directProperties(), fuseSlots: [{ id: "F1", x: 0, y: 0, from: "A1", to: "A1" }] },
      /equipment fuse slot/i,
    );
  });

  it("rejects invalid cable dimensions and conductor definitions", () => {
    for (const patch of [
      { nominalLengthMm: 0 },
      { nominalLengthMm: -1 },
      { nominalLengthMm: Number.NaN },
      { nominalLengthMm: Number.POSITIVE_INFINITY },
      { outerDiameterMm: 0 },
      { outerDiameterMm: -1 },
      { outerDiameterMm: Number.NaN },
      { outerDiameterMm: Number.POSITIVE_INFINITY },
    ]) {
      expectRejected({ ...cableProperties(), ...patch }, /equipment cable dimensions/i);
    }
    for (const conductors of ["1", null, []]) {
      expectRejected({ ...cableProperties(), conductors }, /equipment conductors/i);
    }
    const conductor = (patch: Record<string, unknown>, index = 0) => {
      const properties = cableProperties();
      const conductors = [...(properties.conductors as Record<string, unknown>[])];
      conductors[index] = { ...conductors[index], ...patch };
      return { ...properties, conductors };
    };
    for (const properties of [
      { ...cableProperties(), conductors: [null] },
      conductor({ id: "a-b" }),
      conductor({ id: "" }),
      conductor({ id: " " }),
      conductor({ color: "" }),
      conductor({ color: " " }),
      conductor({ section: 0 }),
      conductor({ section: -1 }),
      conductor({ section: Number.NaN }),
      conductor({ section: Number.POSITIVE_INFINITY }),
      conductor({ section: 1.5, sectionUnit: "awg" }),
      conductor({ section: -4, sectionUnit: "awg" }),
      conductor({ section: 41, sectionUnit: "awg" }),
      conductor({ section: "1" }),
      conductor({ sectionUnit: "mm" }),
      conductor({ func: 5 }),
    ]) {
      expectRejected(properties, /equipment conductor:/i);
    }
    const duplicate = cableProperties();
    const conductors = [...(duplicate.conductors as Record<string, unknown>[])];
    conductors[1] = { ...conductors[1], id: "1" };
    expectRejected({ ...duplicate, conductors }, /Duplicate equipment conductor ID/i);
  });

  it("rejects malformed cable connector mappings", () => {
    const cases: { patch: Record<string, unknown>; message: RegExp }[] = [
      { patch: { connector: null }, message: /equipment connector/i },
      {
        patch: { connector: { componentId: "", pins: { "1": "A", "2": "B" } } },
        message: /equipment connector/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: [] } },
        message: /equipment connector/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: { "1": "A" } } },
        message: /equipment connector mapping/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: { "1": "A", "2": "B", "3": "C" } } },
        message: /equipment connector mapping/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: { "1": "A", "3": "B" } } },
        message: /equipment connector mapping/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: { "1": "A", "2": "" } } },
        message: /equipment connector mapping/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: { "1": " A", "2": "B" } } },
        message: /equipment connector mapping/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: { "1": "A ", "2": "B" } } },
        message: /equipment connector mapping/i,
      },
      {
        patch: { connector: { componentId: "connector-1", pins: { "1": "A", "2": "A" } } },
        message: /equipment connector mapping/i,
      },
    ];
    for (const { patch, message } of cases) {
      expectRejected({ ...cableProperties(), ...patch }, message);
    }
  });

  it("preserves id-specific errors for connector mapping and duplicate conductors", () => {
    expectRejected(
      {
        ...cableProperties(),
        connector: { componentId: "connector-1", pins: { "1": "A", "2": "A" } },
      },
      /Invalid equipment connector mapping: equipment-fixture/i,
    );
    const duplicate = cableProperties();
    const conductors = [...(duplicate.conductors as Record<string, unknown>[])];
    conductors.push({ ...conductors[0] });
    expectRejected({ ...duplicate, conductors }, /Duplicate equipment conductor ID: equipment-fixture/i);
  });
});
