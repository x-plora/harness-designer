import { describe, expect, it } from "vitest";
import { findNode, normalizeDoc, normalizeProtectionSpecificationSettings } from "@/core/doc";
import { buildProtectionSpecification } from "@/core/protection-specification";
import type { ProtectionSpecificationRow } from "@/core/protection-specification";
import { Store } from "@/core/store";
import type { HarnessDoc, Segment } from "@/core/types";

function route(segments: Partial<Segment>[]): HarnessDoc {
  return normalizeDoc({
    nodes: Array.from({ length: segments.length + 1 }, (_, index) => ({
      id: `n${index}`,
      kind: index === 0 || index === segments.length ? "connector" : "junction",
      x: 120 * index,
      y: 0,
    })),
    segments: segments.map((segment, i) => ({
      id: `s${i}`,
      a: `n${i}`,
      b: `n${i + 1}`,
      len: "100 mm",
      lengthSource: "measured",
      ...segment,
    })),
  });
}

const row = (rows: readonly ProtectionSpecificationRow[], id: string): ProtectionSpecificationRow =>
  rows.find(({ productId }) => productId === id)!;

describe("protection specification", () => {
  it("counts allowance for each continuous conduit occurrence, ignoring overlay changes", () => {
    const doc = route([
      { len: "100 mm", protection: ["4P904", "tape", "4P904"] },
      { len: "20 cm", protection: ["4P904", "4P904"] },
      { len: "0,3 m", protection: ["4P904", "tape"] },
    ]);
    const rows = buildProtectionSpecification(doc, { conduitAllowanceMm: 50, tapeMetresPerMetre: 2.5 });
    // One 600 mm conduit, another 300 mm conduit, two allowances.
    expect(row(rows, "4P904")).toMatchObject({
      quantity: 1,
      knownQuantity: 1,
      unit: "m",
      partNumber: "4P904",
      statuses: [],
    });
    expect(row(rows, "tape")).toMatchObject({ quantity: 1, unit: "m", statuses: [] });
  });

  it("adds allowance at gaps, actual branch points and explicit protection boundaries", () => {
    const doc = route([{ protection: ["4P904"] }, { protection: ["4P904"] }, {}, { protection: ["4P904"] }]);
    findNode(doc, "n1")!.protectionBoundary = true;
    const settings = { conduitAllowanceMm: 50 };
    expect(row(buildProtectionSpecification(doc, settings), "4P904").quantity).toBeCloseTo(0.45);
    delete findNode(doc, "n1")!.protectionBoundary;
    doc.nodes.push({ id: "spare", kind: "connector", name: "", style: "plug", refs: "", x: 120, y: 120 });
    doc.segments.push({ id: "leg", a: "n1", b: "spare", len: "800 mm", refs: "" });
    expect(row(buildProtectionSpecification(doc, settings), "4P904").quantity).toBeCloseTo(0.45);
  });

  it("wraps a seamless ring without fictitious allowance at the chosen traversal start", () => {
    const doc = normalizeDoc({
      nodes: [{ id: "j0" }, { id: "j1" }, { id: "j2" }],
      segments: [
        { id: "s1", a: "j0", b: "j1", len: "100 mm", lengthSource: "measured", protection: ["4P907"] },
        { id: "s2", a: "j1", b: "j2", len: "200 mm", lengthSource: "measured", protection: ["4P907"] },
        { id: "s3", a: "j2", b: "j0", len: "300 mm", lengthSource: "measured" },
      ],
    });
    const settings = { conduitAllowanceMm: 50 };
    expect(row(buildProtectionSpecification(doc, settings), "4P907").quantity).toBeCloseTo(0.35);
    findNode(doc, "j1")!.protectionBoundary = true;
    expect(row(buildProtectionSpecification(doc, settings), "4P907").quantity).toBeCloseTo(0.4);
  });

  it("reports missing quantities without using drawing geometry and keeps complete pieces as subtotal", () => {
    const doc = route([
      { len: "to measure", lengthSource: undefined, protection: ["4P910"] },
      { len: "1 m", protection: ["4P910"] },
      {},
      { len: "0.5 m", lengthSource: "estimated", protection: ["4P910", "tape"] },
      { len: "250 mm", lengthSource: undefined, protection: ["tape"] },
    ]);
    const rows = buildProtectionSpecification(doc, { conduitAllowanceMm: 50, tapeMetresPerMetre: 2 });
    expect(row(rows, "4P910")).toMatchObject({
      quantity: null,
      knownQuantity: 0.55,
      missingSegmentIds: ["s0"],
    });
    expect(row(rows, "4P910").statuses).toEqual(["missingLength", "estimated"]);
    expect(row(rows, "tape")).toMatchObject({
      quantity: 1.5,
    });
    expect(row(rows, "tape").statuses).toEqual(["estimated", "unconfirmedLength"]);
  });

  it("does not assume missing allowances or tape rates and persists explicit settings with one undo", () => {
    const store = new Store();
    store.load(route([{ len: "1 m", protection: ["4P904", "tape"] }]));
    const before = store.snapshot();
    const missing = buildProtectionSpecification(store.doc);
    expect(row(missing, "4P904")).toMatchObject({
      quantity: null,
      knownQuantity: 0,
      statuses: ["missingAllowance"],
    });
    expect(row(missing, "tape")).toMatchObject({
      quantity: null,
      knownQuantity: 0,
      statuses: ["missingTapeRate"],
    });
    expect(
      normalizeProtectionSpecificationSettings({ conduitAllowanceMm: -1, tapeMetresPerMetre: 0 }),
    ).toBeUndefined();
    expect(
      normalizeProtectionSpecificationSettings({ conduitAllowanceMm: "", tapeMetresPerMetre: Infinity }),
    ).toBeUndefined();
    expect(
      store.edit((doc) => {
        doc.protectionSpecification = { conduitAllowanceMm: 0, tapeMetresPerMetre: 1.5 };
      }),
    ).toBe(true);
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(store.doc)));
    expect(reopened.protectionSpecification).toEqual({ conduitAllowanceMm: 0, tapeMetresPerMetre: 1.5 });
    const computed = buildProtectionSpecification(reopened);
    expect(row(computed, "4P904").quantity).toBe(1);
    expect(row(computed, "tape").quantity).toBe(1.5);
    expect(row(buildProtectionSpecification(reopened, {}), "4P904").quantity).toBeNull();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("counts physical parts and individual wire ends, withholding stale or conflicting assignments", () => {
    const doc = normalizeDoc({
      version: 2,
      nodes: [
        {
          id: "a",
          name: "A",
          kind: "connector",
          endProtection: {
            bootId: "RTI-102M",
            contacts: [
              {
                contactId: "",
                terminalId: "G155",
                insulatorId: "G155-insulator",
                heatShrink: { mode: "wires", wireIds: ["w1", "w2", "stale"] },
              },
            ],
          },
        },
        {
          id: "b",
          name: "B",
          kind: "connector",
          endProtection: {
            contacts: [
              {
                contactId: "b1",
                terminalId: "G155",
                insulatorId: "G155-insulator",
                heatShrink: { mode: "terminal" },
              },
            ],
          },
        },
        {
          id: "c",
          name: "C",
          kind: "connector",
          endProtection: {
            contacts: [
              { contactId: "c1", heatShrink: { mode: "wires", wireIds: ["w1"] } },
              { contactId: "c2", terminalId: "G156" },
              { contactId: "c2", terminalId: "4573738526" },
            ],
          },
        },
        { id: "j", junctionProtection: { productId: "9806105", outletSegments: {} } },
        { id: "stale-fit", junctionProtection: { productId: "9806105", outletSegments: {} } },
      ],
      segments: [
        { id: "s1", a: "a", b: "j" },
        { id: "s2", a: "b", b: "j" },
        { id: "s3", a: "c", b: "j" },
      ],
      contacts: [
        { id: "bare", owner: "A", nodeId: "a", cavity: "" },
        { id: "b1", owner: "B", nodeId: "b", cavity: "1" },
        { id: "c1", owner: "C", nodeId: "c", cavity: "1" },
        { id: "c2", owner: "C", nodeId: "c", cavity: "2" },
      ],
      wires: [
        { id: "w1", from: "bare", to: "c1" },
        { id: "w2", from: "b1", to: "bare" },
      ],
    });
    // A subsequently assigned housing makes the standalone terminal inactive.
    doc.tables.push({
      id: "housed",
      title: "B",
      node: "b",
      x: 0,
      y: 0,
      kind: "table",
      rows: [],
      housing: "Old housing",
    });
    const before = JSON.stringify(doc);
    const rows = buildProtectionSpecification(doc);
    expect(row(rows, "RTI-102M")).toMatchObject({ quantity: 1, unit: "piece", partNumber: "РТИ-102М" });
    expect(row(rows, "G155")).toMatchObject({ quantity: 1, knownQuantity: 1, statuses: ["staleAssignment"] });
    expect(row(rows, "G155-insulator")).toMatchObject({ quantity: 1, statuses: ["staleAssignment"] });
    expect(row(rows, "heat-shrink:terminal")).toMatchObject({ quantity: 1, unit: "piece", statuses: [] });
    expect(row(rows, "heat-shrink:wire")).toMatchObject({
      quantity: 3,
      unit: "piece",
      statuses: ["staleAssignment"],
    });
    expect(row(rows, "G156")).toMatchObject({
      quantity: null,
      knownQuantity: 0,
      statuses: ["conflictingAssignment"],
    });
    expect(row(rows, "4573738526")).toMatchObject({
      quantity: null,
      knownQuantity: 0,
      statuses: ["conflictingAssignment"],
    });
    expect(row(rows, "9806105")).toMatchObject({ quantity: 1, statuses: ["staleAssignment"] });
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("keeps unsupported saved products visible and does not invent a quantity or merge incompatible units", () => {
    const doc = route([{ protection: ["future"] }]);
    findNode(doc, "n0")!.endProtection = { bootId: "future", contacts: [] };
    const rows = buildProtectionSpecification(doc, { conduitAllowanceMm: 0 });
    expect(rows).toHaveLength(2);
    expect(
      rows.every(
        ({ kind, quantity, statuses }) =>
          kind === "unknown" && quantity === null && statuses.includes("unknownPart"),
      ),
    ).toBe(true);
    expect(rows.map(({ unit }) => unit).sort()).toEqual(["m", "piece"]);
  });

  it("counts a selected fitting on a real branch even when its assignments still need review", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "j", junctionProtection: { productId: "9806105", outletSegments: { A: "a", B: "b" } } },
        { id: "ea" },
        { id: "eb" },
        { id: "ec" },
      ],
      segments: [
        { id: "a", a: "j", b: "ea", protection: ["4P904"] },
        { id: "b", a: "j", b: "eb" },
        { id: "c", a: "j", b: "ec" },
      ],
    });
    const fitting = row(buildProtectionSpecification(doc), "9806105");
    expect(fitting).toMatchObject({ quantity: 1, statuses: ["staleAssignment"] });
  });
});
