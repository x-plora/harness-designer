import { emptyDoc } from "@/core/doc";
import { cavityHeadings } from "@/core/cavity-table";
import { Store } from "@/core/store";
import { approveWireCut } from "@/core/wire-cut";
import { confirmCrimp } from "@/core/production-crimp";
import { confirmAssembly } from "@/core/production-assembly";
import type { HarnessDoc, DocumentComponent } from "@/core/types";
import { createProductionComponent, assignWireMaterial } from "@/core/production-bom";
import { componentSnapshot } from "@/core/component-library";
import { documentConnectorTypes } from "@/core/document-components";

/** Synthetic, deliberately simple QA fixture. No technical values are manufacturer specifications. */
export function completeProductionHarness(): HarnessDoc {
  const doc = emptyDoc();
  doc.meta = {
    ...doc.meta,
    title: "Synthetic production fixture",
    partNumber: "QA-001",
    revision: "A",
    drawnBy: "QA",
  };
  doc.componentAssignments = true;
  doc.wireUnit = "mm2";
  const face = {
    outlines: [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
        { x: 0, y: 0 },
      ],
    ],
    contacts: [
      { label: "1", x: 30, y: 50 },
      { label: "2", x: 70, y: 50 },
    ],
  };
  function part(id: string, type: string, properties: Record<string, unknown>): DocumentComponent {
    return {
      id,
      type,
      schemaVersion: 1,
      partNumber: `TEST-${id}`,
      manufacturer: "Synthetic fixture",
      name: { en: id, it: id, ru: id },
      shortName: { en: id, it: id, ru: id },
      unit: "piece",
      properties,
      views: {},
    };
  }
  doc.components = [
    part("test-housing", "connector", {
      catalogName: "Test housing",
      pins: ["1", "2"],
      wireSide: face,
      latchSide: face,
    }),
    part("test-terminal", "terminal", { kind: "female", wireSectionMinMm2: 0.25, wireSectionMaxMm2: 1.5 }),
    part("test-seal", "accessory", { role: "seal" }),
    part("test-plug", "accessory", { role: "plug" }),
  ];
  doc.nodes = [
    {
      id: "c1",
      x: 0,
      y: 0,
      kind: "connector",
      name: "C1",
      style: "plug",
      refs: "",
      endProtection: { contacts: [{ contactId: "c1.1", terminalId: "test-terminal" }] },
    },
    {
      id: "c2",
      x: 400,
      y: 0,
      kind: "connector",
      name: "C2",
      style: "plug",
      refs: "",
      endProtection: { contacts: [{ contactId: "c2.1", terminalId: "test-terminal" }] },
    },
  ];
  doc.segments = [{ id: "s1", a: "c1", b: "c2", len: "400 mm", lengthSource: "measured", refs: "" }];
  doc.tables = [
    {
      id: "t1",
      kind: "table",
      title: "C1",
      node: "c1",
      x: 0,
      y: 90,
      connectorTypeId: "test-housing",
      head: cavityHeadings("mm2"),
      rows: [
        ["1", "RD", "0.5", "TXL", "", "C2", "1", "Power", ""],
        ["2", "", "", "", "", "", "", "", ""],
      ],
    },
    {
      id: "t2",
      kind: "table",
      title: "C2",
      node: "c2",
      x: 400,
      y: 90,
      connectorTypeId: "test-housing",
      head: cavityHeadings("mm2"),
      rows: [
        ["1", "RD", "0.5", "TXL", "", "C1", "1", "Power", ""],
        ["2", "", "", "", "", "", "", "", ""],
      ],
    },
  ];
  doc.contacts = [
    { id: "c1.1", owner: "C1", nodeId: "c1", tableId: "t1", cavity: "1" },
    { id: "c1.2", owner: "C1", nodeId: "c1", tableId: "t1", cavity: "2" },
    { id: "c2.1", owner: "C2", nodeId: "c2", tableId: "t2", cavity: "1" },
    { id: "c2.2", owner: "C2", nodeId: "c2", tableId: "t2", cavity: "2" },
  ];
  doc.wires = [
    {
      id: "w1",
      from: "c1.1",
      to: "c2.1",
      label: "W1",
      color: "RD",
      section: "0.5",
      type: "TXL",
      func: "Power",
      cutSettings: { startMm: 5, endMm: 5, extraMm: 0 },
      sources: [
        { tableId: "t1", row: 0 },
        { tableId: "t2", row: 0 },
      ],
    },
  ];
  const store = new Store();
  store.load(doc);
  store.edit((working) => {
    const material = createProductionComponent(working, {
      type: "wire",
      name: "Synthetic wire",
      partNumber: "TEST-WIRE",
      manufacturer: "Synthetic fixture",
      orderMultiple: 1,
      properties: { wireType: "TXL", color: "red", section: 0.5, sectionUnit: "mm2" },
    });
    if (!material || !assignWireMaterial(working, ["w1"], material)) throw new Error("fixture material");
    if (!approveWireCut(working, "w1")) throw new Error("fixture cut");
    working.production = {
      ...working.production,
      crimps: Object.fromEntries(
        ["c1.1", "c2.1"].map((id) => [
          id,
          {
            method: "crimp",
            source: "Synthetic QA instruction",
            tool: "TEST-TOOL",
            die: "TEST-DIE",
            heightMm: 0.8,
            widthMm: 1.2,
            maxWires: 1,
            stripMm: { w1: 3 },
          },
        ]),
      ),
      assemblies: Object.fromEntries(
        ["c1", "c2"].map((id) => [
          id,
          {
            cavities: {
              "1": { seal: { mode: "part", componentId: "test-seal" } },
              "2": { vacant: { mode: "plug", componentId: "test-plug" } },
            },
            secondaryLock: { mode: "included" },
            instructions: "Synthetic QA assembly",
            source: "Synthetic QA instruction",
          },
        ]),
      ),
    };
    for (const id of ["c1.1", "c2.1"]) if (!confirmCrimp(working, id)) throw new Error(`fixture crimp ${id}`);
    for (const id of ["c1", "c2"])
      if (!confirmAssembly(working, id)) throw new Error(`fixture assembly ${id}`);
  });
  return store.snapshot();
}

/** W-labelled ring ends and two independently occupied housing pins. */
export function sharedTerminationHarness(): HarnessDoc {
  const doc = emptyDoc();
  doc.componentAssignments = true;
  doc.wireUnit = "mm2";
  const face = {
    outlines: [
      [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
    ],
    contacts: [
      { label: "1C", x: 20, y: 20 },
      { label: "8C", x: 80, y: 80 },
    ],
  };
  const name = { en: "Synthetic housing", ru: "Synthetic housing", it: "Synthetic housing" };
  const housing: DocumentComponent = {
    schemaVersion: 1,
    id: "housing",
    type: "connector",
    name,
    shortName: name,
    partNumber: "QA-HOUSING",
    manufacturer: "Fixture maker",
    unit: "piece",
    views: {},
    properties: { catalogName: "Synthetic housing", pins: ["1C", "8C"], wireSide: face, latchSide: face },
  };
  const terminal: DocumentComponent = {
    ...housing,
    id: "c2-terminal",
    type: "terminal",
    partNumber: "QA-TERMINAL",
    properties: { kind: "female", wireSectionMinMm2: 0.5, wireSectionMaxMm2: 1.5 },
  };
  const ring28 = "4573738526";
  const ring32 = "4573738527";
  const shrink28 = "heat-shrink-adhesive-black-4-1";
  const shrink32 = "heat-shrink-adhesive-black-6-1p5";
  doc.components = [
    housing,
    terminal,
    ...[ring28, ring32, shrink28, shrink32].map((id) => ({
      ...componentSnapshot(id)!,
      partNumber: id,
      manufacturer: "Fixture maker",
    })),
  ];
  doc.connectorTypes = documentConnectorTypes([housing], undefined);
  const e28 = ["W01", "W21", "W07"];
  const e32 = ["W27", "W28"];
  const assignment = (owner: string, wireIds: string[], terminalId: string, productId: string) => ({
    contacts: wireIds.map((id) => ({
      contactId: `${owner}.${id}`,
      terminalId,
      heatShrink: { mode: "terminal" as const, productId },
    })),
  });
  doc.nodes = [
    {
      id: "E28",
      name: "E28",
      kind: "connector",
      style: "ring",
      refs: "",
      x: 0,
      y: 0,
      endProtection: assignment("E28", e28, ring28, shrink28),
    },
    {
      id: "E32",
      name: "E32",
      kind: "connector",
      style: "ring",
      refs: "",
      x: 0,
      y: 100,
      endProtection: assignment("E32", e32, ring32, shrink32),
    },
    {
      id: "C2",
      name: "C2",
      kind: "connector",
      style: "plug",
      refs: "",
      x: 200,
      y: 0,
      endProtection: {
        contacts: ["1C", "8C"].map((pin) => ({ contactId: `C2.${pin}`, terminalId: terminal.id })),
      },
    },
    { id: "R", name: "R", kind: "connector", style: "ring", refs: "", x: 200, y: 100 },
  ];
  const mappings = [
    ["E28", "W01", "C2", "1C"],
    ["E28", "W21", "C2", "8C"],
    ["E28", "W07", "R", ""],
    ["E32", "W27", "C2", "1C"],
    ["E32", "W28", "C2", "8C"],
  ];
  doc.tables = [
    ...["E28", "E32", "C2"].map((owner) => ({
      id: `${owner}-table`,
      title: owner,
      node: owner,
      x: 0,
      y: 0,
      kind: "table" as const,
      ...(owner === "C2" ? { connectorTypeId: housing.id } : {}),
      head: ["Cavity", "Dest", "Color", "Section"],
      rows: mappings
        .filter(([from, , to]) => from === owner || to === owner)
        .map(([from, wire, to, pin]) => [
          from === owner ? wire! : pin!,
          from === owner ? [to, pin].filter(Boolean).join(".") : `${from}.${wire}`,
          "RD",
          "1",
        ]),
    })),
  ];
  doc.contacts = [
    ...e28.map((cavity) => ({
      id: `E28.${cavity}`,
      nodeId: "E28",
      owner: "E28",
      cavity,
      tableId: "E28-table",
    })),
    ...e32.map((cavity) => ({
      id: `E32.${cavity}`,
      nodeId: "E32",
      owner: "E32",
      cavity,
      tableId: "E32-table",
    })),
    ...["1C", "8C"].map((cavity) => ({
      id: `C2.${cavity}`,
      nodeId: "C2",
      owner: "C2",
      cavity,
      tableId: "C2-table",
    })),
    { id: "R.", nodeId: "R", owner: "R", cavity: "" },
  ];
  doc.wires = mappings.map(([from, wire, to, pin]) => ({
    id: wire!,
    label: wire!,
    from: `${from}.${wire}`,
    to: `${to}.${pin}`,
    color: "RD",
    section: "1",
    func: "",
  }));
  return doc;
}
