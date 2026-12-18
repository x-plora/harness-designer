import { describe, expect, it } from "vitest";
import { componentShortName } from "@/core/component-library";
import {
  END_BOOT_CATALOGUE,
  END_HEAT_SHRINK_CATALOGUE,
  END_INSULATOR_CATALOGUE,
  END_TERMINAL_CATALOGUE,
} from "@/core/connector-end-protection";
import { emptyDoc } from "@/core/doc";
import { cavityTableFor } from "@/core/factories";
import { overlaps } from "@/core/overlap";
import type { HNode, PhysicalWire } from "@/core/types";
import { getLocale, setLocale, t } from "@/i18n";
import {
  connectorEndProtectionPreview,
  layoutConnectorEndProtection,
  layoutTableEndProtection,
} from "@/render/connector-end-protection";

const connector = (id: string, x: number): HNode => ({
  id,
  x,
  y: 0,
  name: id,
  kind: "connector",
  style: "pin",
  refs: "",
});
const wire = (id: string, from: string, to: string): PhysicalWire => ({
  id,
  from,
  to,
  label: id,
  color: "",
  section: "",
  func: "",
  type: "",
});

describe("connector end protection artwork", () => {
  it("embeds the available projections for catalogue product IDs", () => {
    for (const { id, kind } of END_TERMINAL_CATALOGUE) {
      expect(connectorEndProtectionPreview(id)?.length).toBe(kind === "ferrule" ? 1 : 2);
    }
    for (const { id } of END_HEAT_SHRINK_CATALOGUE) {
      expect(connectorEndProtectionPreview(id)).toHaveLength(1);
    }
    expect(connectorEndProtectionPreview("heat-shrink")).toBeUndefined();
    for (const { id } of [...END_BOOT_CATALOGUE, ...END_INSULATOR_CATALOGUE]) {
      const previews = connectorEndProtectionPreview(id);
      expect(
        previews?.every(
          (url) => url.startsWith("data:image/svg+xml") && decodeURIComponent(url).includes("<svg"),
        ),
      ).toBe(true);
    }
    expect(connectorEndProtectionPreview("G155")).not.toEqual(
      connectorEndProtectionPreview("G155-insulator"),
    );
    expect(connectorEndProtectionPreview("unknown")).toBeUndefined();
  });

  it("groups active parts above a contact table and preserves contact numbers and available artwork", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    const remote = connector("C2", 100);
    const table = cavityTableFor(t, body);
    doc.nodes = [body, remote];
    doc.tables = [table];
    doc.contacts = [
      { id: "a1", owner: "C1", nodeId: body.id, tableId: table.id, cavity: "A1" },
      { id: "a2", owner: "C1", nodeId: body.id, tableId: table.id, cavity: "A2" },
      { id: "a3", owner: "C1", nodeId: body.id, tableId: table.id, cavity: "A3" },
      { id: "b1", owner: "C2", nodeId: remote.id, cavity: "B1" },
    ];
    doc.wires = [wire("selected", "a2", "b1")];
    const ferrule = END_TERMINAL_CATALOGUE.find(({ kind }) => kind === "ferrule")!;
    body.endProtection = {
      bootId: "RTI-102M",
      contacts: [
        {
          contactId: "a1",
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "terminal" },
        },
        {
          contactId: "a2",
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "wires", wireIds: ["selected", "old-wire"] },
        },
        { contactId: "a3", terminalId: ferrule.id },
        { contactId: "b1", terminalId: "G156" },
      ],
    };

    const layout = layoutTableEndProtection(doc, table, t)!;
    expect(layout.items.map(({ title }) => title)).toEqual([
      componentShortName("RTI-102M"),
      componentShortName("G155"),
      componentShortName("G155-insulator"),
      componentShortName(ferrule.id),
      `A1 · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
      `A2 · ${t("connectorEndProtection.sheet.heatShrinkWire")}`,
    ]);
    const terminal = layout.items[1]!;
    const insulator = layout.items[2]!;
    expect(terminal.contacts).toEqual(["A1, A2"]);
    expect(insulator.contacts).toEqual(terminal.contacts);
    expect(terminal.artwork?.every((source) => source.includes("<svg"))).toBe(true);
    expect(insulator.artwork).not.toEqual(terminal.artwork);
    expect(layout.items[3]?.artwork).toHaveLength(1);
    expect(layout.items[3]?.contacts).toEqual(["A3"]);
    expect(layout.h).toBeGreaterThan(layout.items.reduce((sum, item) => sum + item.h, 0));

    body.endProtection.contacts[0]!.heatShrink = { mode: "terminal", productId: "heat-shrink-adhesive" };
    body.endProtection.contacts[1]!.heatShrink = {
      mode: "wires",
      productId: "heat-shrink-unlined",
      wireIds: ["selected"],
    };
    const typedLayout = layoutTableEndProtection(doc, table, t)!;
    for (const id of ["heat-shrink-adhesive", "heat-shrink-unlined"]) {
      const item = typedLayout.items.find(({ title }) => title.includes(componentShortName(id)));
      expect(item?.artwork).toHaveLength(1);
      expect(item?.artwork?.[0]).toContain("<svg");
    }
    body.endProtection.contacts[0]!.heatShrink = { mode: "terminal" };
    body.endProtection.contacts[1]!.heatShrink = { mode: "wires", wireIds: ["selected", "old-wire"] };

    // A housing can retain the boot and heat shrink, but terminals/insulators are no longer active.
    table.housing = "Housing";
    expect(layoutTableEndProtection(doc, table, t)?.items.map(({ productId }) => productId)).toEqual([
      "RTI-102M",
      undefined,
      undefined,
    ]);
    expect(body.endProtection.contacts[0]?.terminalId).toBe("G155");

    // Legacy title linkage is accepted; notes, orphan tables and ambiguous protection are not rendered.
    delete table.node;
    expect(layoutTableEndProtection(doc, table, t)).toBeDefined();
    expect(layoutTableEndProtection(doc, { ...table, title: "Unknown" }, t)).toBeUndefined();
    expect(layoutTableEndProtection(doc, { ...table, head: ["Notes"] }, t)).toBeUndefined();
    body.endProtection = {
      contacts: [
        { contactId: "a1", terminalId: "G155" },
        { contactId: "a1", terminalId: "G156" },
      ],
    };
    expect(layoutTableEndProtection(doc, table, t)).toBeUndefined();
  });

  it("groups identical heat shrink cards by product and per-contact application scope", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    const remote = connector("C2", 100);
    const table = cavityTableFor(t, body);
    const labels = ["W05", "W07", "W08", "W09", "W10", "W11"];
    table.head = ["cavity", "termination", "dest"];
    table.rows = labels.map((label) => [label, "", ""]);
    doc.nodes = [body, remote];
    doc.tables = [table];
    doc.contacts = [
      ...labels.map((label) => ({
        id: label,
        owner: body.name,
        nodeId: body.id,
        tableId: table.id,
        cavity: label,
      })),
      { id: "remote", owner: remote.name, nodeId: remote.id, cavity: "1" },
    ];
    doc.wires = [
      wire("w9", "W09", "remote"),
      wire("w10", "W10", "remote"),
      wire("w11a", "W11", "remote"),
      wire("w11b", "W11", "remote"),
    ];
    const productId = "heat-shrink-adhesive-black-6-1p5";
    const otherProduct = "heat-shrink-adhesive-black-4-1";
    body.endProtection = {
      contacts: [
        { contactId: "W05", heatShrink: { mode: "terminal", productId } },
        { contactId: "W07", heatShrink: { mode: "terminal", productId } },
        { contactId: "W08", heatShrink: { mode: "terminal", productId: otherProduct } },
        { contactId: "W09", heatShrink: { mode: "wires", productId, wireIds: ["w9"] } },
        { contactId: "W10", heatShrink: { mode: "wires", productId, wireIds: ["w10"] } },
        { contactId: "W11", heatShrink: { mode: "wires", productId, wireIds: ["w11a", "w11b"] } },
      ],
    };
    const before = JSON.stringify(doc);
    const layout = layoutTableEndProtection(doc, table, t)!;
    const shrinkName = componentShortName(productId);
    expect(layout.items.map(({ title, contacts, productId }) => ({ title, contacts, productId }))).toEqual([
      {
        title: `${shrinkName} · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
        contacts: ["W05, W07"],
        productId,
      },
      {
        title: `W08 · ${componentShortName(otherProduct)} · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
        contacts: [],
        productId: otherProduct,
      },
      {
        title: `${shrinkName} · ${t("connectorEndProtection.sheet.heatShrinkWire")}`,
        contacts: ["W09, W10"],
        productId,
      },
      {
        title: `W11 · ${shrinkName} · ${t("connectorEndProtection.sheet.heatShrinkWires", { count: 2 })}`,
        contacts: [],
        productId,
      },
    ]);
    expect(layout.items.every((item) => item.heatShrink && item.artwork?.length === 1)).toBe(true);
    expect(layout.items[0]!.h).toBeGreaterThan(layout.items[1]!.h);
    expect(layout.terminations?.get(0)).toBe(shrinkName);
    expect(layout.terminations?.get(1)).toBe(shrinkName);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("keeps an unnamed contact visible in a heat shrink group with a named contact", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    const table = cavityTableFor(t, body);
    doc.nodes = [body];
    doc.tables = [table];
    doc.contacts = [
      { id: "named", owner: body.name, nodeId: body.id, tableId: table.id, cavity: "W05" },
      { id: "unnamed", owner: body.name, nodeId: body.id, tableId: table.id, cavity: "" },
    ];
    const productId = "heat-shrink-adhesive-black-6-1p5";
    body.endProtection = {
      contacts: [
        { contactId: "named", heatShrink: { mode: "terminal", productId } },
        { contactId: "", heatShrink: { mode: "terminal", productId } },
      ],
    };
    const before = JSON.stringify(doc);
    const group = layoutTableEndProtection(doc, table, t)!.items;
    const title = `${componentShortName(productId)} · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`;
    expect(group).toHaveLength(1);
    expect(group[0]).toMatchObject({ title, contacts: [`W05, ${t("connectorEnd.bare")}`] });
    expect(group[0]?.artwork).toHaveLength(1);
    expect(JSON.stringify(doc)).toBe(before);

    const [named, bare] = body.endProtection.contacts;
    body.endProtection.contacts = [bare!];
    expect(layoutTableEndProtection(doc, table, t)!.items[0]).toMatchObject({ title, contacts: [] });
    body.endProtection.contacts = [named!];
    expect(layoutTableEndProtection(doc, table, t)!.items[0]).toMatchObject({
      title: `W05 · ${title}`,
      contacts: [],
    });
  });

  it("lays out distinct connector labels with contact numbers and heat shrink scope", () => {
    const doc = emptyDoc();
    const left = connector("C1", 0);
    const right = connector("C2", 35);
    left.endProtection = {
      bootId: "RTI-102M",
      contacts: [
        {
          contactId: "c1-a",
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "terminal" },
        },
        { contactId: "c1-b", heatShrink: { mode: "wires", wireIds: ["w1", "w2"] } },
      ],
    };
    right.endProtection = {
      contacts: [
        { contactId: "c2-a", terminalId: "1/02497-06", heatShrink: { mode: "wires", wireIds: ["w3"] } },
      ],
    };
    doc.nodes = [left, right];
    doc.contacts = [
      { id: "c1-a", owner: "C1", nodeId: left.id, cavity: "A" },
      { id: "c1-b", owner: "C1", nodeId: left.id, cavity: "B" },
      { id: "c2-a", owner: "C2", nodeId: right.id, cavity: "1" },
    ];
    doc.wires = [wire("w1", "c1-b", "c2-a"), wire("w2", "c1-b", "c2-a"), wire("w3", "c1-a", "c2-a")];
    const names = [
      { x: -40, y: 25, w: 30, h: 12 },
      { x: 0, y: 25, w: 30, h: 12 },
    ];
    const anchors = doc.nodes.map((node, i) => ({ node, angle: 0, tip: 26, nameBounds: [names[i]!] }));
    const [first, second] = layoutConnectorEndProtection(doc, t, anchors, []);
    expect(first?.rows).toEqual([
      componentShortName("RTI-102M"),
      `A · ${componentShortName("G155")} · ${componentShortName("G155-insulator")} · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
      `B · ${t("connectorEndProtection.sheet.heatShrinkWires", { count: 2 })}`,
    ]);
    expect(second?.rows).toEqual([
      `1 · ${componentShortName("1/02497-06")} · ${t("connectorEndProtection.sheet.heatShrinkWire")}`,
    ]);
    expect(overlaps(first!.box, second!.box)).toBe(false);
    expect(names.every((name) => !overlaps(name, first!.box) && !overlaps(name, second!.box))).toBe(true);
    expect(first?.boot).toBe(true);
    expect(second?.boot).toBe(false);
    expect(Number.isFinite(first?.leader.from.x)).toBe(true);
  });

  it("adds protection to individual termination cells without changing the saved designations", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    const remote = connector("C2", 100);
    const table = cavityTableFor(t, body);
    // Both contacts have multiple rows; B has one chosen wire and one unchosen wire.
    table.head = ["cavity", "termination", "dest", "pin"];
    table.rows = [
      ["A", "G155", "C2", "1"],
      ["A", "", "C2", "2"],
      ["B", "Custom", "C2", "3"],
      ["B", "G155", "C2", "4"],
      ["B", "G155", "C2", "5"],
      ["C", "manual"],
    ];
    doc.nodes = [body, remote];
    doc.tables = [table];
    doc.contacts = [
      { id: "a", owner: "C1", nodeId: body.id, tableId: table.id, cavity: "A" },
      { id: "b", owner: "C1", nodeId: body.id, tableId: table.id, cavity: "B" },
      { id: "c", owner: "C1", nodeId: body.id, tableId: table.id, cavity: "C" },
      { id: "r", owner: "C2", nodeId: remote.id, cavity: "3" },
    ];
    // The last B row is ambiguous and must not show wire-specific heat shrink.
    doc.wires = [
      {
        ...wire("selected", "b", "r"),
        sources: [
          { tableId: table.id, row: 2 },
          { tableId: table.id, row: 4 },
        ],
      },
      {
        ...wire("other", "b", "r"),
        sources: [
          { tableId: table.id, row: 3 },
          { tableId: table.id, row: 4 },
        ],
      },
    ];
    body.endProtection = {
      bootId: "RTI-102M",
      contacts: [
        {
          contactId: "a",
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "terminal", productId: "heat-shrink-adhesive-black-4-1" },
        },
        {
          contactId: "b",
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "wires", productId: "heat-shrink-adhesive-black-4-1", wireIds: ["selected"] },
        },
      ],
    };
    const before = JSON.stringify(doc);
    const locale = getLocale();
    try {
      for (const language of ["ru", "en", "it"] as const) {
        setLocale(language);
        const insulator = componentShortName("G155-insulator");
        const shrink = componentShortName("heat-shrink-adhesive-black-4-1");
        const labels = layoutTableEndProtection(doc, table, t)?.terminations;
        expect(labels).toEqual(
          new Map([
            [0, `G155 + ${insulator} + ${shrink}`],
            [1, `G155 + ${insulator} + ${shrink}`],
            [2, `Custom + ${insulator} + ${shrink}`],
            [3, `G155 + ${insulator}`],
            [4, `G155 + ${insulator}`],
          ]),
        );
        expect(JSON.stringify(doc)).toBe(before);
      }
    } finally {
      setLocale(locale);
    }
  });

  it("only labels currently owned contacts and selected wires still attached to them", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    doc.nodes = [body, connector("C2", 100)];
    doc.contacts = [
      { id: "bare", owner: "C1", nodeId: "C1", cavity: "" },
      { id: "moved", owner: "C2", nodeId: "C2", cavity: "A" },
    ];
    doc.wires = [wire("selected", "bare", "moved"), wire("other", "bare", "moved")];
    body.endProtection = {
      contacts: [
        {
          contactId: "",
          terminalId: "G155",
          heatShrink: { mode: "wires", wireIds: ["selected", "selected"] },
        },
        { contactId: "moved", terminalId: "G156" },
      ],
    };
    const anchors = [{ node: body, angle: 0, tip: 26, nameBounds: [] }];
    expect(layoutConnectorEndProtection(doc, t, anchors, [])[0]?.rows).toEqual([
      `${componentShortName("G155")} · ${t("connectorEndProtection.sheet.heatShrinkWire")}`,
    ]);

    doc.wires.shift();
    expect(layoutConnectorEndProtection(doc, t, anchors, [])[0]?.rows).toEqual([componentShortName("G155")]);
    expect(body.endProtection.contacts[0]?.heatShrink).toEqual({
      mode: "wires",
      wireIds: ["selected", "selected"],
    });
  });

  it("keeps the boot and omits ambiguous assignments loaded for a single contact", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    doc.nodes = [body];
    body.endProtection = {
      bootId: "RTI-102M",
      contacts: [
        { contactId: "", terminalId: "G155" },
        { contactId: "", terminalId: "G156" },
      ],
    };
    const [annotation] = layoutConnectorEndProtection(
      doc,
      t,
      [{ node: body, angle: 0, tip: 26, nameBounds: [] }],
      [],
    );
    expect(annotation?.rows).toEqual([componentShortName("RTI-102M")]);
    expect(body.endProtection.contacts).toHaveLength(2);
  });

  it("keeps the boot and heat shrink when a formerly bare connector gains a housing", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    const table = cavityTableFor(t, body);
    doc.nodes = [body];
    doc.tables = [table];
    doc.contacts = [{ id: "b", owner: body.name, nodeId: body.id, tableId: table.id, cavity: "B" }];
    body.endProtection = {
      bootId: "RTI-102M",
      contacts: [
        {
          contactId: "b",
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "terminal" },
        },
      ],
    };
    const anchors = [{ node: body, angle: 0, tip: 26, nameBounds: [] }];
    const rows = () => layoutConnectorEndProtection(doc, t, anchors, [])[0]?.rows;
    expect(rows()?.[1]).toContain(componentShortName("G155"));
    expect(rows()?.[1]).toContain(componentShortName("G155-insulator"));
    const contactProtection = body.endProtection.contacts[0]!;
    contactProtection.insulatorId = "G156-insulator";
    expect(rows()?.[1]).toBe(
      `B · ${componentShortName("G155")} · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
    );
    contactProtection.insulatorId = "G155-insulator";
    table.connectorTypeId = "delphi-15300027";
    expect(rows()).toEqual([
      componentShortName("RTI-102M"),
      `B · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
    ]);
    expect(body.endProtection.contacts[0]?.terminalId).toBe("G155");
    expect(body.endProtection.contacts[0]?.insulatorId).toBe("G155-insulator");
  });
});
