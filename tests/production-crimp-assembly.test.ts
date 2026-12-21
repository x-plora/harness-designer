import { describe, expect, it } from "vitest";
import dcSmLatch from "../libs/x-components/connectors/dc-sm-4p-latch.json";
import { buildAssemblyReport, assemblyTargets, confirmAssembly } from "@/core/production-assembly";
import { buildCrimpReport, confirmCrimp, crimpTargets } from "@/core/production-crimp";
import { emptyDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { documentConnectorTypes } from "@/core/document-components";
import type { HarnessDoc, DocumentComponent } from "@/core/types";
import type { CrimpSetting } from "@/core/production-types";
import type { Translate } from "@/i18n";
import {
  connectorEndTargets,
  mergeConnectorEndGroups,
  reconcileRemovedConnectorEndGroupMembers,
  setConnectorEndProtection,
  splitConnectorEndGroup,
  useConnectorPinAssignments,
} from "@/core/connector-end-protection";
import { sharedTerminationHarness } from "./fixtures/production-harness";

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
  it("describes shared terminal cells for E28, E32 and C2 without merging independent assignments or wire fields", () => {
    const doc = sharedTerminationHarness();
    const legacy = buildCrimpReport(doc, t).tables[0]!;
    expect(legacy.sharedTerminalGroups?.map(({ label }) => label)).toEqual(["C2 · 1C", "C2 · 8C"]);
    for (const [nodeId, a, b] of [
      ["E28", "W01", "W21"],
      ["E32", "W27", "W28"],
    ] as const) {
      const node = doc.nodes.find(({ id }) => id === nodeId)!;
      const merged = mergeConnectorEndGroups(
        doc,
        nodeId,
        node.endProtection!,
        `${nodeId}.${a}`,
        `${nodeId}.${b}`,
      )!;
      expect(setConnectorEndProtection(doc, nodeId, merged)).toBe(true);
      (doc.production ??= {}).crimps ??= {};
      doc.production.crimps[merged.groups![0]!.id] = {
        ...crimp,
        description: "Shared procedure",
        stripMm: { [a]: 3, [b]: 4 },
      };
      expect(confirmCrimp(doc, merged.groups![0]!.id)).toBe(true);
    }
    const table = buildCrimpReport(doc, t).tables[0]!;
    expect(table.sharedTerminalColumnLabel).toBe("production.column.sharedTerminal");
    expect(table.rows).toHaveLength(10);
    expect(
      table.sharedTerminalGroups?.map(({ startRow, rowCount, label }) => [startRow, rowCount, label]),
    ).toEqual([
      [0, 2, "E28 · W01 + W21"],
      [3, 2, "E32 · W27 + W28"],
      [5, 2, "C2 · 1C"],
      [7, 2, "C2 · 8C"],
    ]);
    for (const group of table.sharedTerminalGroups!) {
      expect(group.columns.map((index) => table.columns[index]!.id)).toEqual([
        "contact",
        "contactId",
        "terminal",
        "method",
        "description",
        "tool",
        "die",
        "heightMm",
        "widthMm",
        "maxWires",
        "source",
        "status",
      ]);
      const members = table.rows.slice(group.startRow, group.startRow + group.rowCount);
      expect(members.every((row) => group.columns.every((index) => row[index] === members[0]![index]))).toBe(
        true,
      );
    }
    expect(table.rows.slice(0, 3).map((row) => [row[2], row[3], row[10]])).toEqual([
      ["4573738526", "W01", 3],
      ["4573738526", "W21", 4],
      ["4573738526", "W07", null],
    ]);
    expect(table.rows.slice(0, 2).map((row) => row[17])).toEqual([
      "production.status.approved",
      "production.status.approved",
    ]);
  });

  it("retains the CSV group heading but no group metadata when every termination has a single wire", () => {
    const doc = fixture();
    doc.wires = doc.wires!.filter(({ id }) => id === "a");
    const crimpTable = buildCrimpReport(doc, t).tables[0]!;
    const assemblyTable = buildAssemblyReport(doc, t).tables[0]!;
    expect(crimpTable.sharedTerminalColumnLabel).toBe("production.column.sharedTerminal");
    expect(assemblyTable.sharedTerminalColumnLabel).toBe("production.column.sharedTerminal");
    expect(crimpTable.sharedTerminalGroups).toBeUndefined();
    expect(assemblyTable.sharedTerminalGroups).toBeUndefined();
  });

  it("uses one stable group target, moves the active parameters and requires approval again after merge and split", () => {
    const doc = sharedTerminationHarness();
    const node = doc.nodes.find(({ id }) => id === "E28")!;
    doc.production = {
      crimps: {
        "E28.W01": { ...crimp, stripMm: { W01: 3 } },
        "E28.W21": { ...crimp, tool: "Different tool", stripMm: { W21: 4 } },
        "E28.W07": { ...crimp, stripMm: { W07: 5 } },
      },
    };
    expect(confirmCrimp(doc, "E28.W01")).toBe(true);
    expect(confirmCrimp(doc, "E28.W21")).toBe(true);
    expect(confirmCrimp(doc, "E28.W07")).toBe(true);
    const unchanged = structuredClone(doc.production.crimps!["E28.W07"]);
    const merged = mergeConnectorEndGroups(doc, node.id, node.endProtection!, "E28.W01", "E28.W21")!;
    expect(setConnectorEndProtection(doc, node.id, merged)).toBe(true);
    const groupId = merged.groups![0]!.id;
    const target = () => crimpTargets(doc).find(({ contactId }) => contactId === groupId)!;
    expect(target().wires.map(({ id }) => id)).toEqual(["W01", "W21"]);
    expect(target().confirmed).toBe(false);
    expect(doc.production.crimps).toEqual({
      [groupId]: { ...crimp, stripMm: { W01: 3 } },
      "E28.W07": unchanged,
    });
    expect(buildCrimpReport(doc, t).issues.some(({ code }) => code === "crimpMissingContact")).toBe(false);
    expect(confirmCrimp(doc, groupId)).toBe(false);
    doc.production.crimps![groupId]!.stripMm!.W21 = 4;
    expect(confirmCrimp(doc, groupId)).toBe(true);
    expect(target().confirmed).toBe(true);
    expect(buildCrimpReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "crimpSharedRange", ref: target().label, blocking: false }),
    );
    const reopened = JSON.parse(JSON.stringify(doc)) as HarnessDoc;
    expect(crimpTargets(reopened).find(({ contactId }) => contactId === groupId)?.confirmed).toBe(true);
    const split = splitConnectorEndGroup(doc, node.id, node.endProtection!, groupId, "W21")!;
    expect(setConnectorEndProtection(doc, node.id, split)).toBe(true);
    expect(target().wires.map(({ id }) => id)).toEqual(["W01"]);
    expect(target().confirmed).toBe(false);
    expect(doc.production.crimps).toEqual({
      [groupId]: { ...crimp, stripMm: { W01: 3 } },
      "E28.W21": { ...crimp, stripMm: { W21: 4 } },
      "E28.W07": unchanged,
    });
    expect(crimpTargets(doc).find(({ contactId }) => contactId === "E28.W07")?.confirmed).toBe(true);
    expect(buildCrimpReport(doc, t).issues.some(({ code }) => code === "crimpMissingContact")).toBe(false);
  });

  it("keeps the active technology through successive draft operations even when the first member is detached", () => {
    const doc = sharedTerminationHarness();
    const node = doc.nodes.find(({ id }) => id === "E28")!;
    doc.production = {
      crimps: {
        "E28.W01": { ...crimp, tool: "Active tool", stripMm: { W01: 3 } },
        "E28.W21": { ...crimp, tool: "Other tool", stripMm: { W21: 4 } },
      },
    };
    const before = connectorEndTargets(doc, node.id);
    const merged = mergeConnectorEndGroups(doc, node.id, node.endProtection!, "E28.W01", "E28.W21")!;
    const afterMerge = connectorEndTargets(doc, node.id, merged);
    const groupId = merged.groups![0]!.id;
    const split = splitConnectorEndGroup(doc, node.id, merged, groupId, "W01")!;
    const afterSplit = connectorEndTargets(doc, node.id, split);
    expect(
      setConnectorEndProtection(doc, node.id, split, [
        { before, after: afterMerge, activeId: "E28.W01" },
        { before: afterMerge, after: afterSplit, activeId: groupId },
      ]),
    ).toBe(true);
    expect(doc.production.crimps![groupId]).toEqual({ ...crimp, tool: "Active tool", stripMm: undefined });
    expect(doc.production.crimps!["E28.W01"]).toEqual({ ...crimp, tool: "Active tool", stripMm: { W01: 3 } });
    expect(doc.production.crimps!["E28.W21"]).toBeUndefined();
  });

  it("cleans production keys when group members disappear and transfers a remaining singleton to the pin key", () => {
    const doc = sharedTerminationHarness();
    const node = doc.nodes.find(({ id }) => id === "E28")!;
    const merged = mergeConnectorEndGroups(doc, node.id, node.endProtection!, "E28.W01", "E28.W21")!;
    expect(setConnectorEndProtection(doc, node.id, merged)).toBe(true);
    const groupId = merged.groups![0]!.id;
    const lengthKey = JSON.stringify([node.id, groupId]);
    doc.production = {
      crimps: { [groupId]: { ...crimp, stripMm: { W01: 3, W21: 4 } } },
      heatShrinkLengths: { [lengthKey]: { terminalMm: 15 } },
    };
    expect(confirmCrimp(doc, groupId)).toBe(true);
    function removeMember(wireId: string): void {
      const previous = structuredClone(doc);
      doc.wires = doc.wires!.filter(({ id }) => id !== wireId);
      doc.contacts = doc.contacts!.filter(({ id }) => id !== `E28.${wireId}`);
      reconcileRemovedConnectorEndGroupMembers(doc, previous);
    }
    removeMember("W21");
    expect(doc.production.crimps).toEqual({ [groupId]: { ...crimp, stripMm: { W01: 3 } } });
    expect(doc.production.heatShrinkLengths).toEqual({ [lengthKey]: { terminalMm: 15 } });

    const converted = structuredClone(doc);
    useConnectorPinAssignments(
      converted,
      converted.nodes.find(({ id }) => id === node.id)!,
    );
    expect(converted.production?.crimps).toEqual({ "E28.W01": { ...crimp, stripMm: { W01: 3 } } });
    expect(converted.production?.heatShrinkLengths).toEqual({
      [JSON.stringify([node.id, "E28.W01"])]: { terminalMm: 15 },
    });
    expect(crimpTargets(converted).find(({ contactId }) => contactId === "E28.W01")?.confirmed).toBe(false);

    removeMember("W01");
    expect(doc.production.crimps).toEqual({});
    expect(doc.production.heatShrinkLengths).toEqual({});
    expect(buildCrimpReport(doc, t).issues.some(({ code }) => code === "crimpMissingContact")).toBe(false);
  });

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
    expect(confirmCrimp(doc, "c1.1")).toBe(true);
    expect(buildCrimpReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "crimpSharedRange", ref: "C1.1", blocking: false }),
    );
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

  it.each([
    { wireSectionMinMm2: 5, wireSectionMaxMm2: 1 },
    { wireSectionMinMm2: 0.5, wireSectionMaxMm2: 1.5, wireSectionMm2: 2 },
    { wireSectionMinMm2: 0 },
    { wireSectionMaxMm2: "1.5" },
    { wireSectionMm2: -1 },
  ])("rejects malformed or contradictory multi-wire terminal bounds: %j", (range) => {
    const doc = sharedTerminationHarness();
    const terminal = doc.components!.find(({ id }) => id === "c2-terminal")!;
    terminal.properties = { kind: "female", ...range };
    doc.production = { crimps: { "C2.1C": { ...crimp, stripMm: { W01: 3, W27: 4 } } } };
    const store = new Store();
    store.load(doc);
    expect(store.doc.components!.find(({ id }) => id === terminal.id)?.properties).toEqual(
      terminal.properties,
    );
    expect(confirmCrimp(store.doc, "C2.1C")).toBe(false);
    const issues = buildCrimpReport(store.doc, t).issues.filter(({ ref }) => ref === "C2.1C");
    expect(issues).toContainEqual(expect.objectContaining({ code: "crimpRange", blocking: true }));
    expect(issues.some(({ code }) => code === "crimpSharedRange")).toBe(false);
  });

  it("still blocks a single wire outside the saved terminal range", () => {
    const doc = sharedTerminationHarness();
    doc.wires!.find(({ id }) => id === "W07")!.section = "2";
    doc.production = { crimps: { "E28.W07": { ...crimp, stripMm: { W07: 3 } } } };
    expect(confirmCrimp(doc, "E28.W07")).toBe(false);
    expect(buildCrimpReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "crimpRange", ref: "E28.W07", blocking: true }),
    );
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
  it("describes independent shared housing pins with the same terminal part", () => {
    const doc = sharedTerminationHarness();
    const table = buildAssemblyReport(doc, t).tables.find(({ id }) => id === "C2")!;
    expect(table.sharedTerminalColumnLabel).toBe("production.column.sharedTerminal");
    expect(
      table.sharedTerminalGroups?.map(({ startRow, rowCount, label }) => [startRow, rowCount, label]),
    ).toEqual([
      [0, 2, "C2 · 1C"],
      [2, 2, "C2 · 8C"],
    ]);
    for (const group of table.sharedTerminalGroups!) {
      expect(group.columns.map((index) => table.columns[index]!.id)).toEqual([
        "connector",
        "housing",
        "cavity",
        "terminal",
        "seal",
        "vacant",
        "secondaryLock",
        "boot",
        "instructions",
        "source",
        "status",
      ]);
    }
    expect(table.rows.map((row) => [row[2], row[3], row[6]])).toEqual([
      ["1C", "W01", "QA-TERMINAL"],
      ["1C", "W27", "QA-TERMINAL"],
      ["8C", "W21", "QA-TERMINAL"],
      ["8C", "W28", "QA-TERMINAL"],
    ]);
  });

  it("keeps genuinely differing contact IDs and their row values separate even within one cavity", () => {
    const doc = fixture();
    doc.contacts!.push({ ...doc.contacts![0]!, id: "c1.1-other" });
    doc.wires![1]!.to = "c1.1-other";
    const report = buildAssemblyReport(doc, t);
    const table = report.tables[0]!;
    const group = table.sharedTerminalGroups![0]!;
    expect(group).toMatchObject({ startRow: 0, rowCount: 2, label: "C1 · 1" });
    expect(table.columns.map(({ id }) => id)).not.toContain("contactId");
    expect(table.rows.map((row) => [row[2], row[3], row[4]])).toEqual([
      ["1", "W1", "RD"],
      ["1", "W2", "BK"],
      ["2", null, null],
    ]);
    expect(assemblyTargets(doc)[0]?.cavities[0]?.contactIds).toEqual(["c1.1", "c1.1-other"]);
    expect(report.issues.some(({ code }) => code === "assemblyCavity")).toBe(true);
  });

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
    const approval = doc.production!.assemblies!.c1!.approvalBasis;
    const report = buildAssemblyReport(doc, t);
    expect(report.issues).toEqual([]);
    expect(report.tables[0]?.connectorNodeId).toBe("c1");
    expect(report.tables[0]?.rows).toHaveLength(3);
    const table = report.tables[0]!;
    expect(table.columns.map(({ id }) => id)).toEqual([
      "connector",
      "housing",
      "cavity",
      "wireLabel",
      "color",
      "section",
      "terminal",
      "seal",
      "vacant",
      "secondaryLock",
      "boot",
      "instructions",
      "source",
      "status",
    ]);
    expect(table.title).toBe("C1 · Housing · PN-housing");
    expect(table.rows.map((row) => row[1])).toEqual([
      "Housing · PN-housing",
      "Housing · PN-housing",
      "Housing · PN-housing",
    ]);
    expect(table.colorSwatches).toEqual([["#c62828"], ["#111111"], null]);
    expect(table.sharedTerminalGroups).toEqual([
      { startRow: 0, rowCount: 2, columns: [0, 1, 2, 6, 7, 8, 9, 10, 11, 12, 13], label: "C1 · 1" },
    ]);
    expect(table.rows.map((row) => row.slice(7, 11))).toEqual([
      ["PN-seal", null, "PN-lock", "PN-boot"],
      ["PN-seal", null, "PN-lock", "PN-boot"],
      [null, "PN-plug", "PN-lock", "PN-boot"],
    ]);
    expect(doc.production!.assemblies!.c1!.approvalBasis).toBe(approval);
    expect(assemblyTargets(doc)[0]?.confirmed).toBe(true);
  });

  it("uses the saved DC SM housing name without inventing an article or permitting approval", () => {
    const doc = fullyPrepared();
    const housing: DocumentComponent = structuredClone(dcSmLatch);
    doc.components![0] = housing;
    doc.connectorTypes = documentConnectorTypes([housing], undefined);
    doc.tables[0]!.connectorTypeId = housing.id;
    doc.tables[0]!.rows.push(["3", "", "", ""], ["4", "", "", ""]);
    const report = buildAssemblyReport(doc, t);
    const table = report.tables[0]!;
    expect(table.title).toBe("C1 · DC SM 4P (latch)");
    expect(table.rows.map((row) => row[1])).toEqual(Array(5).fill("DC SM 4P (latch)"));
    expect(table.connectorNodeId).toBe("c1");
    expect(report.issues).toContainEqual(
      expect.objectContaining({ code: "bomMissingPartNumber", ref: "C1", blocking: true }),
    );
    expect(report.issues.some(({ code }) => code === "assemblyGeometry")).toBe(false);
    expect(confirmAssembly(doc, "c1")).toBe(false);
  });

  it.each([
    ["Delphi 15300027", "15300027", "Delphi 15300027"],
    ["Delphi (15300027)", "15300027", "Delphi (15300027)"],
    ["Delphi [15300027]", "15300027", "Delphi [15300027]"],
    ["15300027", "15300027", "15300027"],
    ["Delphi", "15300027", "Delphi · 15300027"],
    ["Delphi 153000270", "15300027", "Delphi 153000270 · 15300027"],
    ["Delphi X15300027", "15300027", "Delphi X15300027 · 15300027"],
    ["Delphi 15300027-A", "15300027", "Delphi 15300027-A · 15300027"],
    ["Housing SYM-001T-P0.6(N)", "SYM-001T-P0.6(N)", "Housing SYM-001T-P0.6(N)"],
    ["Housing SYM-001T-P0.6(N)", "SYM-001T-P0.6", "Housing SYM-001T-P0.6(N) · SYM-001T-P0.6"],
    ["Housing (SYM-001T-P0.6)", "SYM-001T-P0.6", "Housing (SYM-001T-P0.6)"],
    ["A[01]", "A", "A[01] · A"],
    ["(PN)A", "PN", "(PN)A · PN"],
  ])("formats the housing name %s with article %s", (catalogName, article, label) => {
    const doc = fullyPrepared();
    const housing = doc.components![0]!;
    (housing.properties as Record<string, unknown>).catalogName = catalogName;
    housing.partNumber = article;
    doc.connectorTypes = documentConnectorTypes([housing], undefined);
    expect(confirmAssembly(doc, "c1")).toBe(true);
    const table = buildAssemblyReport(doc, t).tables[0]!;
    expect(table.title).toBe(`C1 · ${label}`);
    expect(table.rows.map((row) => row[1])).toEqual([label, label, label]);
    expect(assemblyTargets(doc)[0]?.confirmed).toBe(true);
  });

  it("keeps raw colour text while resolving single, compound and unknown colours by source row", () => {
    const doc = fixture();
    doc.wires![0]!.color = "WS/GE/BU/#AbC";
    doc.wires![1]!.color = "unrecognized";
    const table = buildAssemblyReport(doc, t).tables[0]!;
    expect(table.rows.map((row) => row[4])).toEqual(["WS/GE/BU/#AbC", "unrecognized", null]);
    expect(table.colorSwatches).toEqual([["#ffffff", "#e6c700", "#1d4fd7", "#aabbcc"], null, null]);
    expect(buildCrimpReport(doc, t).tables[0]?.colorSwatches).toBeUndefined();
    doc.wires![0]!.color = "";
    expect(buildAssemblyReport(doc, t).tables[0]).not.toHaveProperty("colorSwatches");
  });

  it("sorts the displayed assembly pins without altering the approved housing order or source assignments", () => {
    const doc = fullyPrepared();
    const housing = doc.components!.find(({ id }) => id === "housing")!;
    const properties = housing.properties as Record<string, unknown>;
    properties.pins = ["2", "1"];
    doc.connectorTypes = documentConnectorTypes([housing], undefined);
    expect(doc.connectorTypes[0]?.pins).toEqual(["2", "1"]);
    expect(confirmAssembly(doc, "c1")).toBe(true);
    const before = JSON.stringify(doc);
    expect(assemblyTargets(doc)[0]?.cavities.map(({ pin }) => pin)).toEqual(["1", "2"]);
    expect(assemblyTargets(doc)[0]?.confirmed).toBe(true);
    const table = buildAssemblyReport(doc, t).tables[0]!;
    expect(table.rows.map((row) => [row[2], row[3]])).toEqual([
      ["1", "W1"],
      ["1", "W2"],
      ["2", null],
    ]);
    expect(table.sharedTerminalGroups?.[0]).toMatchObject({ startRow: 0, rowCount: 2 });
    expect(JSON.stringify(doc)).toBe(before);

    doc.contacts!.push(
      { ...doc.contacts![0]!, id: "c1.10-unknown", cavity: "10" },
      { ...doc.contacts![0]!, id: "c1.empty-unknown", cavity: "" },
    );
    const invalid = buildAssemblyReport(doc, t);
    expect(invalid.tables[0]?.rows.map((row) => row[2])).toEqual(["1", "1", "2", "10", ""]);
    expect(invalid.issues.map(({ code }) => code)).toContain("assemblyCavity");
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
