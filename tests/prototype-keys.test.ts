import { describe, expect, it } from "vitest";
import { normalizeDoc } from "@/core/doc";
import { normalizeEquipment } from "@/core/equipment";
import { normalizeProductionSettings } from "@/core/production-settings";

const parsed = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

describe("prototype-safe JSON normalization", () => {
  it("drops dangerous symbol and layout keys without touching Object.prototype", () => {
    const symbols = parsed('{"__proto__":"hack","constructor":"hack","prototype":"hack","Multi-pin":"plug"}');
    const schematic = parsed('{"__proto__":{"x":1,"y":2},"constructor":{"x":3,"y":4},"C1":{"x":10,"y":20}}');
    const doc = normalizeDoc(
      {
        nodes: [
          { id: "c1", x: 0, y: 0, kind: "connector", name: "C1" },
          { id: "danger", x: 0, y: 0, kind: "connector", name: "__proto__" },
        ],
        tables: [{ id: "housings", x: 0, y: 0, kind: "housings", rows: [], symbols }],
        schematic,
      },
      true,
    );

    expect(doc.tables[0]?.symbols).toEqual({ "Multi-pin": "plug" });
    expect(Object.hasOwn(doc.tables[0]?.symbols ?? {}, "__proto__")).toBe(false);
    expect(doc.schematic).toEqual({ C1: { x: 10, y: 20 } });
    expect(Object.hasOwn(doc.schematic ?? {}, "__proto__")).toBe(false);
    expect(Object.hasOwn(doc.schematic ?? {}, "constructor")).toBe(false);
    expect(Object.getPrototypeOf(doc.schematic)).toBe(Object.prototype);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("filters dangerous maps in production settings and equipment records", () => {
    const wireMaterials = parsed('{"__proto__":"m0","constructor":"m0","w1":"m1"}');
    const cavities = parsed('{"__proto__":{"vacant":{"mode":"open"}},"A1":{"vacant":{"mode":"open"}}}');
    const production = normalizeProductionSettings({
      wireMaterials,
      assemblies: { "C1.1": { cavities } },
    });
    expect(production?.wireMaterials).toEqual({ w1: "m1" });
    expect(production?.assemblies?.["C1.1"]?.cavities).toEqual({ A1: { vacant: { mode: "open" } } });
    expect(Object.hasOwn(production?.wireMaterials ?? {}, "__proto__")).toBe(false);

    const fuseSlots = parsed('{"__proto__":"f0","F1":"f1"}');
    const wireIds = parsed('{"__proto__":"w0","1":"w1"}');
    const direct = {
      id: "e1",
      componentId: "c1",
      equipmentNodeId: "n1",
      connection: "direct",
      fuseSlots,
    };
    const cable = {
      id: "e2",
      componentId: "c2",
      equipmentNodeId: "n2",
      cableEndNodeId: "n3",
      cableSegmentId: "s1",
      wireIds,
    };
    const [directInstance, cableInstance] = normalizeEquipment([direct, cable]);
    expect(directInstance).toMatchObject({ connection: "direct", fuseSlots: { F1: "f1" } });
    expect(cableInstance).toMatchObject({ wireIds: { "1": "w1" } });
    const fuseSlotsOut = (directInstance as { fuseSlots?: Record<string, string> }).fuseSlots ?? {};
    const wireIdsOut = (cableInstance as { wireIds?: Record<string, string> }).wireIds ?? {};
    expect(Object.hasOwn(fuseSlotsOut, "__proto__")).toBe(false);
    expect(Object.hasOwn(wireIdsOut, "__proto__")).toBe(false);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });
});
