import { describe, expect, it } from "vitest";
import { buildAssemblyReport, assemblyTargets, confirmAssembly } from "@/core/production-assembly";
import { buildCrimpReport, confirmCrimp, crimpTargets } from "@/core/production-crimp";
import { emptyDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { documentConnectorTypes } from "@/core/document-components";
import type { HarnessDoc, DocumentComponent } from "@/core/types";
import type { CrimpSetting } from "@/core/production-types";
import type { Translate } from "@/i18n";

const t: Translate = (key) => key;
const face = {
  outlines: [
    [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ],
  ],
  contacts: [
    { label: "1", x: 20, y: 20 },
    { label: "2", x: 80, y: 80 },
  ],
};

function part(id: string, type: string, properties: Record<string, unknown> = {}): DocumentComponent {
  const name = { en: id, ru: id, it: id };
  return {
    id,
    type,
    partNumber: `PN-${id}`,
    name,
    shortName: name,
    schemaVersion: 1,
    unit: "piece",
    properties,
    views: {},
  };
}

function fixture(): HarnessDoc {
  const housing = part("housing", "connector", {
    catalogName: "Housing",
    pins: ["1", "2"],
    wireSide: face,
    latchSide: face,
  });
  const doc = emptyDoc();
  doc.componentAssignments = true;
  doc.components = [
    housing,
    part("terminal", "terminal", { kind: "female", wireSectionMinMm2: 0.5, wireSectionMaxMm2: 1.5 }),
    part("ring", "terminal", { kind: "ring" }),
    part("seal", "accessory", { role: "seal" }),
    part("plug", "accessory", { role: "plug" }),
    part("lock", "accessory", { role: "secondary-lock" }),
    part("boot", "boot"),
  ];
  doc.connectorTypes = documentConnectorTypes([housing], undefined);
  doc.nodes = [
    {
      id: "c1",
      x: 0,
      y: 0,
      kind: "connector",
      name: "C1",
      style: "plug",
      refs: "",
      endProtection: { bootId: "boot", contacts: [{ contactId: "c1.1", terminalId: "terminal" }] },
    },
    {
      id: "r1",
      x: 100,
      y: 0,
      kind: "connector",
      name: "R1",
      style: "ring",
      refs: "",
      endProtection: { contacts: [{ contactId: "", terminalId: "ring" }] },
    },
    { id: "s1", x: 100, y: 100, kind: "connector", name: "S1", style: "splice", refs: "" },
  ];
  doc.tables = [
    {
      id: "c1-table",
      title: "C1",
      x: 0,
      y: 30,
      kind: "table",
      node: "c1",
      connectorTypeId: "housing",
      head: ["Cavity", "Dest", "Color", "Section"],
      rows: [
        ["1", "R1", "RD", "0.5"],
        ["1", "S1", "BK", "0.5"],
        ["2", "", "", ""],
      ],
    },
  ];
  doc.contacts = [
    { id: "c1.1", nodeId: "c1", tableId: "c1-table", owner: "C1", cavity: "1" },
    { id: "c1.2", nodeId: "c1", tableId: "c1-table", owner: "C1", cavity: "2" },
    { id: "r1.end", nodeId: "r1", owner: "R1", cavity: "" },
    { id: "s1.end", nodeId: "s1", owner: "S1", cavity: "" },
  ];
  doc.wires = [
    { id: "a", from: "c1.1", to: "r1.end", label: "W1", color: "RD", section: "0.5", func: "Power" },
    { id: "b", from: "s1.end", to: "c1.1", label: "W2", color: "BK", section: "0.5", func: "Power" },
  ];
  doc.production = { crimps: {}, assemblies: {} };
  return doc;
}

const crimp: CrimpSetting = {
  method: "crimp",
  source: "Specification C",
  tool: "Tool A",
  die: "Die B",
  widthMm: 1.2,
  heightMm: 0.8,
  maxWires: 2,
  stripMm: { a: 3, b: 4 },
};

function fullyPrepared(): HarnessDoc {
  const doc = fixture();
  doc.production!.crimps = {
    "c1.1": structuredClone(crimp),
    "r1.end": { ...crimp, maxWires: 1, stripMm: { a: 3 } },
    "s1.end": { method: "other", description: "Soldered splice", source: "Specification S" },
  };
  doc.production!.assemblies = {
    c1: {
      cavities: {
        "1": { seal: { mode: "part", componentId: "seal" } },
        "2": { vacant: { mode: "plug", componentId: "plug" } },
      },
      secondaryLock: { mode: "part", componentId: "lock" },
      instructions: "Insert assembly and close lock",
      source: "Specification H",
    },
  };
  return doc;
}

describe("crimp production report", () => {
  it("groups physical wire ends from either direction and includes a bare terminal and a splice", () => {
    const doc = fixture();
    const targets = crimpTargets(doc);
    expect(targets.map(({ contactId, wires }) => [contactId, wires.map(({ id }) => id)])).toEqual([
      ["c1.1", ["a", "b"]],
      ["r1.end", ["a"]],
      ["s1.end", ["b"]],
    ]);
    const report = buildCrimpReport(doc, t);
    expect(report.tables[0]?.rows).toHaveLength(4);
    expect(report.issues).toContainEqual(
      expect.objectContaining({ code: "crimpMultiWire", ref: "C1.1", blocking: true }),
    );
    expect(confirmCrimp(doc, "c1.1")).toBe(false);
  });

  it("requires complete parameters, validates saved conductor range and wire count, and rejects stale stripping data", () => {
    const doc = fullyPrepared();
    const setting = doc.production!.crimps!["c1.1"]!;
    setting.maxWires = 1;
    expect(confirmCrimp(doc, "c1.1")).toBe(false);
    expect(buildCrimpReport(doc, t).issues.map(({ code }) => code)).toContain("crimpCapacity");
    setting.maxWires = 2;
    doc.wires![1]!.section = "1.5";
    expect(confirmCrimp(doc, "c1.1")).toBe(false);
    expect(buildCrimpReport(doc, t).issues.map(({ code }) => code)).toContain("crimpRange");
    doc.wires![1]!.section = "0.5";
    setting.stripMm!.obsolete = 3;
    expect(confirmCrimp(doc, "c1.1")).toBe(false);
    expect(buildCrimpReport(doc, t).issues.map(({ code }) => code)).toContain("crimpStaleStrip");
    delete setting.stripMm!.obsolete;
    expect(confirmCrimp(doc, "c1.1")).toBe(true);
    expect(confirmCrimp(doc, "r1.end")).toBe(true);
    expect(confirmCrimp(doc, "s1.end")).toBe(true);
    expect(buildCrimpReport(doc, t).issues).toEqual([]);
  });

  it("invalidates a saved approval after rerouting to a different peer or changing the exact terminal", () => {
    const doc = fullyPrepared();
    expect(confirmCrimp(doc, "c1.1")).toBe(true);
    const reopened = JSON.parse(JSON.stringify(doc)) as HarnessDoc;
    expect(crimpTargets(reopened)[0]?.confirmed).toBe(true);
    reopened.wires![0]!.to = "s1.end";
    expect(crimpTargets(reopened)[0]?.confirmed).toBe(false);
    expect(buildCrimpReport(reopened, t).issues.map(({ code }) => code)).toContain("crimpStale");
    reopened.wires![0]!.to = "r1.end";
    reopened.components!.find(({ id }) => id === "terminal")!.partNumber = "PN-2";
    expect(crimpTargets(reopened)[0]?.confirmed).toBe(false);
  });
});

describe("connector assembly report", () => {
  it("provides the exact geometry and every occupied wire; distinguishes a vacant cavity and bare endpoints", () => {
    const doc = fullyPrepared();
    const targets = assemblyTargets(doc);
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ nodeId: "c1", partNumber: "PN-housing", confirmed: false });
    expect(
      targets[0]?.cavities.map(({ pin, occupied, contactIds, wires }) => [
        pin,
        occupied,
        contactIds,
        wires.map(({ id }) => id),
      ]),
    ).toEqual([
      ["1", true, ["c1.1"], ["a", "b"]],
      ["2", false, ["c1.2"], []],
    ]);
    expect(confirmAssembly(doc, "c1")).toBe(true);
    const report = buildAssemblyReport(doc, t);
    expect(report.issues).toEqual([]);
    expect(report.tables[0]?.connectorNodeId).toBe("c1");
    expect(report.tables[0]?.rows).toHaveLength(3);
    expect(report.tables[0]?.rows.map((row) => row.slice(11, 15))).toEqual([
      ["PN-seal", null, "PN-lock", "PN-boot"],
      ["PN-seal", null, "PN-lock", "PN-boot"],
      [null, "PN-plug", "PN-lock", "PN-boot"],
    ]);
  });

  it("requires role-compatible document snapshots, explicit vacancy, and a fresh approval after changes", () => {
    const doc = fullyPrepared();
    const setting = doc.production!.assemblies!.c1!;
    setting.cavities!["1"]!.seal = { mode: "part", componentId: "plug" };
    expect(confirmAssembly(doc, "c1")).toBe(false);
    expect(buildAssemblyReport(doc, t).issues.map(({ code }) => code)).toContain("assemblySeal");
    setting.cavities!["1"]!.seal = { mode: "part", componentId: "seal" };
    expect(confirmAssembly(doc, "c1")).toBe(true);
    doc.wires![0]!.to = "s1.end";
    expect(assemblyTargets(doc)[0]?.confirmed).toBe(false);
    doc.wires![0]!.to = "r1.end";
    doc.components!.find(({ id }) => id === "seal")!.partNumber = "PN-new-seal";
    expect(assemblyTargets(doc)[0]?.confirmed).toBe(false);
    doc.wires![1]!.to = "c1.2";
    const codes = buildAssemblyReport(doc, t).issues.map(({ code }) => code);
    expect(codes).toContain("assemblyStaleCavity");
    expect(codes).toContain("assemblyTerminal");
    expect(confirmAssembly(doc, "c1")).toBe(false);
  });

  it("blocks inferred pins and missing saved geometry without borrowing an installed component", () => {
    const doc = fullyPrepared();
    doc.contacts![0]!.unconfirmed = true;
    expect(confirmAssembly(doc, "c1")).toBe(false);
    expect(buildAssemblyReport(doc, t).issues.map(({ code }) => code)).toContain("assemblyCavity");
    delete doc.contacts![0]!.unconfirmed;
    doc.components = doc.components!.filter(({ id }) => id !== "housing");
    expect(confirmAssembly(doc, "c1")).toBe(false);
    const report = buildAssemblyReport(doc, t);
    expect(report.issues.map(({ code }) => code)).toContain("assemblyGeometry");
    expect(report.tables[0]?.connectorNodeId).toBeUndefined();
  });

  it("loads an old drawing without silently approving production and keeps approval undoable through the store", () => {
    const store = new Store();
    const doc = fullyPrepared();
    delete doc.production;
    store.load(doc);
    expect(crimpTargets(store.doc).every(({ confirmed }) => !confirmed)).toBe(true);
    expect(assemblyTargets(store.doc).every(({ confirmed }) => !confirmed)).toBe(true);
    store.edit((next) => {
      next.production = fullyPrepared().production;
    });
    expect(
      store.edit((next) => {
        expect(confirmCrimp(next, "c1.1")).toBe(true);
      }),
    ).toBe(true);
    expect(
      store.edit((next) => {
        expect(confirmAssembly(next, "c1")).toBe(true);
      }),
    ).toBe(true);
    expect(assemblyTargets(store.doc)[0]?.confirmed).toBe(true);
    expect(store.undo()).toBe(true);
    expect(assemblyTargets(store.doc)[0]?.confirmed).toBe(false);
    expect(store.redo()).toBe(true);
    expect(assemblyTargets(store.doc)[0]?.confirmed).toBe(true);
  });
});
