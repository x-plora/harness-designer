import { describe, expect, it } from "vitest";
import { emptyDoc, normalizeDoc } from "@/core/doc";
import { buildContinuityReport } from "@/core/production-continuity";
import type { ProductionReport } from "@/core/production-types";
import type { HarnessDoc, HNode, PhysicalWire, WireContact } from "@/core/types";
import { syncWiringFromTables } from "@/core/wiring";
import type { Translate } from "@/i18n";
import { completeProductionHarness, sharedTerminationHarness } from "./fixtures/production-harness";
import {
  mergeConnectorEndGroups,
  setConnectorEndProtection,
  splitConnectorEndGroup,
} from "@/core/connector-end-protection";

const t: Translate = (key) => key.split(".").at(-1)!;
const rows = (report: ProductionReport, id: string) => report.tables.find((table) => table.id === id)!.rows;

function fixture(): HarnessDoc {
  const node = (name: string, style = "plug"): HNode => ({
    id: name,
    name,
    style,
    kind: "connector",
    x: 0,
    y: 0,
    refs: "",
  });
  const contact = (id: string, owner: string, cavity: string): WireContact => ({
    id,
    owner,
    cavity,
    nodeId: owner,
  });
  const wire = (id: string, from: string, to: string): PhysicalWire => ({
    id,
    from,
    to,
    label: id,
    color: "red",
    section: "0.5",
    func: "Same colour does not join circuits",
  });
  return {
    ...emptyDoc(),
    nodes: [
      ...["A", "B", "C", "D", "E"].map((name) => node(name)),
      { ...node("F"), endProtection: { contacts: [{ contactId: "f1", terminalId: "terminal" }] } },
      node("S", "splice"),
      { ...node("M1"), mate: "M2" },
      { ...node("M2"), mate: "M1" },
      { ...node("J"), kind: "junction", name: "" },
    ],
    segments: ["A", "B", "C", "D", "E", "F", "S", "M1", "M2"].map((name) => ({
      id: name,
      a: name,
      b: "J",
      len: "100 mm",
      refs: "",
    })),
    contacts: [
      contact("a1", "A", "1"),
      contact("a2", "A", "2"),
      contact("b1", "B", "1"),
      contact("b2", "B", "2"),
      contact("c1", "C", "1"),
      contact("s", "S", ""),
      contact("m11", "M1", "1"),
      contact("m12", "M1", "2"),
      contact("m21", "M2", "1"),
      contact("m22", "M2", "2"),
      contact("d1", "D", "1"),
      contact("e1", "E", "1"),
      contact("f1", "F", "1"),
    ],
    wires: [
      wire("w1", "a1", "m11"),
      wire("w2", "m21", "s"),
      wire("w3", "s", "b1"),
      wire("w4", "s", "c1"),
      wire("w5", "a1", "m21"), // Parallel to w1 through the mated contact.
      wire("w6", "a2", "m12"),
      wire("w7", "m22", "b2"),
      wire("w8", "d1", "e1"),
    ],
  };
}

describe("production continuity report", () => {
  it("joins W-labelled members of an explicit ring group and preserves the shared pins of C2", () => {
    const doc = sharedTerminationHarness();
    const node = doc.nodes.find(({ id }) => id === "E28")!;
    const netOf = (id: string) =>
      rows(buildContinuityReport(doc, t), "continuityNets").find((row) => row[2] === id)?.[0];
    expect(netOf("E28.W01")).toBe(netOf("E32.W27"));
    expect(netOf("E28.W21")).toBe(netOf("E32.W28"));
    expect(netOf("E28.W01")).not.toBe(netOf("E28.W21"));
    expect(netOf("E28.W07")).not.toBe(netOf("E28.W01"));
    const merged = mergeConnectorEndGroups(doc, node.id, node.endProtection!, "E28.W01", "E28.W21")!;
    // The draft's intended shared contact exists before a terminal article is assigned.
    delete merged.contacts.find(({ contactId }) => contactId === merged.groups![0]!.id)!.terminalId;
    expect(setConnectorEndProtection(doc, node.id, merged)).toBe(true);
    expect(netOf("E28.W01")).toBe(netOf("E28.W21"));
    expect(netOf("C2.1C")).toBe(netOf("C2.8C"));
    expect(netOf("E28.W07")).not.toBe(netOf("E28.W01"));
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(buildContinuityReport(reopened, t)).toEqual(buildContinuityReport(doc, t));
    const malformed = structuredClone(doc);
    malformed.nodes.find(({ id }) => id === node.id)!.endProtection!.groups![0]!.contactIds.push("missing");
    const invalid = buildContinuityReport(malformed, t);
    expect(invalid.issues).toContainEqual(
      expect.objectContaining({ code: "contactTargetInvalid", blocking: true }),
    );
    const invalidNets = rows(invalid, "continuityNets");
    expect(invalidNets.find((row) => row[2] === "E28.W01")?.[0]).not.toBe(
      invalidNets.find((row) => row[2] === "E28.W21")?.[0],
    );
    const split = splitConnectorEndGroup(doc, node.id, node.endProtection!, merged.groups![0]!.id, "W21")!;
    expect(setConnectorEndProtection(doc, node.id, split)).toBe(true);
    expect(netOf("E28.W01")).not.toBe(netOf("E28.W21"));
  });

  it("joins contact IDs through physical wires, an actual splice and matching mated cavities without joining shared routes", () => {
    const doc = fixture();
    const report = buildContinuityReport(doc, t);
    expect(report.issues).toEqual([]);
    const members = rows(report, "continuityNets");
    const netOf = (id: string) => members.find((row) => row[2] === id)?.[0];
    expect(["a1", "b1", "c1", "s", "m11", "m21"].every((id) => netOf(id) === netOf("a1"))).toBe(true);
    expect(["a2", "b2", "m12", "m22"].every((id) => netOf(id) === netOf("a2"))).toBe(true);
    expect(netOf("d1")).toBe(netOf("e1"));
    expect(new Set(["a1", "a2", "d1", "f1"].map(netOf)).size).toBe(4);
    expect(rows(report, "continuityChecks")).toHaveLength(9);
    expect(rows(report, "continuityChecks")).toContainEqual([netOf("a1"), "A.1", "S", "continuity", "", ""]);
    expect(rows(report, "isolationChecks")).toHaveLength(6);
    expect(rows(report, "isolationChecks")).toContainEqual([
      netOf("a1"),
      "A.1",
      netOf("a2"),
      "A.2",
      "isolation",
      "",
      "",
    ]);
    expect(rows(report, "isolatedContacts")).toEqual([[netOf("f1"), "F.1", "f1"]]);
    expect(rows(report, "parallelWires")).toEqual([
      [netOf("a1"), "A.1", "M1.1", "w1, w5", "parallelIndistinguishable"],
    ]);
    expect(buildContinuityReport(doc, t)).toEqual(report);
  });

  it("blocks unconfirmed contacts, missing endpoint IDs, ambiguous wires, and invalid one-sided mating", () => {
    const doc = fixture();
    doc.contacts!.find((contact) => contact.id === "c1")!.unconfirmed = true;
    doc.contacts!.find((contact) => contact.id === "d1")!.nodeId = "missing";
    doc.wires![1]!.ambiguous = true;
    doc.wires![3]!.to = "missing";
    doc.wires = doc.wires!.filter(({ id }) => id !== "w5");
    delete doc.nodes.find(({ id }) => id === "M2")!.mate;
    const report = buildContinuityReport(doc, t);
    expect(report.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "contactUnconfirmed",
        "contactTargetInvalid",
        "wireAmbiguous",
        "wireEndpointInvalid",
        "mateInvalid",
      ]),
    );
    expect(report.issues.every(({ blocking }) => blocking)).toBe(true);
    const members = rows(report, "continuityNets");
    expect(members.find((row) => row[2] === "m11")?.[0]).not.toBe(
      members.find((row) => row[2] === "m21")?.[0],
    );
  });

  it("diagnoses duplicated identities and does not guess which contact a mated cavity points to", () => {
    const doc = fixture();
    doc.contacts!.push({ ...doc.contacts!.find(({ id }) => id === "m11")!, id: "another-m11" });
    doc.contacts!.push({ ...doc.contacts!.find(({ id }) => id === "d1")! });
    doc.wires!.push({ ...doc.wires![3]! });
    const report = buildContinuityReport(doc, t);
    expect(report.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "duplicateContactId",
        "duplicateContactPosition",
        "mateCavityAmbiguous",
        "duplicateWireId",
        "wireEndpointInvalid",
      ]),
    );
    expect(rows(report, "continuityNets").filter((row) => row[2] === "d1")).toHaveLength(0);
    const members = rows(report, "continuityNets");
    expect(members.find((row) => row[2] === "m11")?.[0]).not.toBe(
      members.find((row) => row[2] === "another-m11")?.[0],
    );
  });

  it("does not infer a cavity correspondence for bare mated terminations", () => {
    const doc = fixture();
    doc.contacts!.find(({ id }) => id === "m11")!.cavity = "";
    doc.wires = doc.wires!.filter(({ id }) => id !== "w5");
    const report = buildContinuityReport(doc, t);
    expect(report.issues).toContainEqual(
      expect.objectContaining({ code: "mateCavityAmbiguous", blocking: true }),
    );
    const members = rows(report, "continuityNets");
    expect(members.find((row) => row[2] === "m11")?.[0]).not.toBe(
      members.find((row) => row[2] === "m21")?.[0],
    );
  });

  it("uses stable physical identities after legacy-table migration and omits the unused cavity", () => {
    const doc = normalizeDoc({
      version: 1,
      nodes: [
        { id: "A", name: "A", kind: "connector" },
        { id: "B", name: "B", kind: "connector" },
      ],
      tables: [
        {
          id: "ta",
          title: "A",
          node: "A",
          kind: "table",
          head: ["Cavity", "Dest"],
          rows: [
            ["1", "B.7"],
            ["2", ""],
          ],
        },
        { id: "tb", title: "B", node: "B", kind: "table", head: ["Cavity", "Dest"], rows: [["7", "A.1"]] },
      ],
    });
    syncWiringFromTables(doc);
    expect(doc.wires).toHaveLength(1);
    expect(doc.contacts).toHaveLength(3);
    const report = buildContinuityReport(doc, t);
    expect(report.issues).toEqual([]);
    expect(rows(report, "continuityChecks")).toHaveLength(1);
    expect(rows(report, "isolationChecks")).toHaveLength(0);
    expect(rows(report, "isolatedContacts")).toEqual([]);
    expect(rows(report, "continuityNets")).toHaveLength(2);
  });

  it("omits plugged and open vacant cavities even across mated halves; tests a terminal without a wire", () => {
    const doc = completeProductionHarness();
    const c1 = doc.nodes.find(({ id }) => id === "c1")!;
    const c2 = doc.nodes.find(({ id }) => id === "c2")!;
    c1.mate = c2.id;
    c2.mate = c1.id;
    doc.production!.assemblies!.c2!.cavities!["2"] = { vacant: { mode: "open" } };
    const report = buildContinuityReport(doc, t);
    expect(report.issues).toEqual([]);
    expect(rows(report, "continuityNets").map((row) => row[2])).toEqual(["c1.1", "c2.1"]);
    expect(rows(report, "continuityChecks")).toHaveLength(1);
    expect(rows(report, "isolationChecks")).toEqual([]);
    expect(rows(report, "isolatedContacts")).toEqual([]);

    delete doc.production!.assemblies!.c2!.cavities!["2"];
    c2.endProtection!.contacts.push({ contactId: "c2.2", terminalId: "test-terminal" });
    const installed = buildContinuityReport(doc, t);
    expect(rows(installed, "continuityNets").map((row) => row[2])).toEqual(["c1.1", "c2.1", "c2.2"]);
    expect(rows(installed, "isolationChecks")).toHaveLength(1);
    expect(rows(installed, "isolatedContacts")).toEqual([["N2", "C2.2", "c2.2"]]);

    delete doc.production!.assemblies!.c1!.cavities!["2"];
    c1.endProtection!.contacts.push({ contactId: "c1.2", terminalId: "test-terminal" });
    const both = buildContinuityReport(doc, t);
    expect(rows(both, "continuityChecks")).toContainEqual(["N2", "C1.2", "C2.2", "continuity", "", ""]);
    expect(rows(both, "isolatedContacts")).toEqual([]);
    expect(rows(both, "isolationChecks")).toHaveLength(1);
  });
});
