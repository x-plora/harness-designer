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
import type { HNode, PhysicalWire } from "@/core/types";
import { t } from "@/i18n";
import {
  connectorEndProtectionPreview,
  layoutConnectorEndBoot,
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

    // Components on the contacts remain active when a housing is assigned.
    table.housing = "Housing";
    expect(layoutTableEndProtection(doc, table, t)?.items.map(({ productId }) => productId)).toEqual([
      "RTI-102M",
      "G155",
      "G155-insulator",
      ferrule.id,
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

  it("keeps connector end details in contact tables and lays out only known boots beside symbols", () => {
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
    const leftTable = cavityTableFor(t, left);
    const rightTable = cavityTableFor(t, right);
    doc.tables = [leftTable, rightTable];
    doc.contacts = [
      { id: "c1-a", owner: "C1", nodeId: left.id, cavity: "A" },
      { id: "c1-b", owner: "C1", nodeId: left.id, cavity: "B" },
      { id: "c2-a", owner: "C2", nodeId: right.id, cavity: "1" },
    ];
    doc.wires = [wire("w1", "c1-b", "c2-a"), wire("w2", "c1-b", "c2-a"), wire("w3", "c1-a", "c2-a")];
    expect(layoutTableEndProtection(doc, leftTable, t)?.items.map(({ title }) => title)).toEqual([
      componentShortName("RTI-102M"),
      componentShortName("G155"),
      componentShortName("G155-insulator"),
      `A · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
      `B · ${t("connectorEndProtection.sheet.heatShrinkWires", { count: 2 })}`,
    ]);
    expect(layoutTableEndProtection(doc, rightTable, t)?.items.map(({ title }) => title)).toEqual([
      componentShortName("1/02497-06"),
      `1 · ${t("connectorEndProtection.sheet.heatShrinkWire")}`,
    ]);
    const anchor = { node: left, angle: 0, tip: 26 };
    const boot = layoutConnectorEndBoot(doc, anchor)!;
    expect(boot.bootId).toBe("RTI-102M");
    expect(boot.rect).toEqual({ x: -31, y: -13, w: 36, h: 26 });
    expect(boot.bounds).toEqual({ x: -31.6, y: -13.6, w: 37.2, h: 27.2 });
    const rotated = layoutConnectorEndBoot(doc, { ...anchor, angle: Math.PI / 2 })!;
    expect(rotated.bounds.x).toBeCloseTo(-13.6);
    expect(rotated.bounds.y).toBeCloseTo(-31.6);
    expect(rotated.bounds.w).toBeCloseTo(27.2);
    expect(rotated.bounds.h).toBeCloseTo(37.2);
    expect(layoutConnectorEndBoot(doc, { ...anchor, node: right })).toBeUndefined();
    right.endProtection.bootId = "unknown";
    expect(layoutConnectorEndBoot(doc, { ...anchor, node: right })).toBeUndefined();
  });

  it("only shows currently owned contacts and selected wires still attached to them in the contact table", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    doc.nodes = [body, connector("C2", 100)];
    const table = cavityTableFor(t, body);
    doc.tables = [table];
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
    const titles = () => layoutTableEndProtection(doc, table, t)?.items.map(({ title }) => title);
    expect(titles()).toEqual([componentShortName("G155"), t("connectorEndProtection.sheet.heatShrinkWire")]);

    doc.wires.shift();
    expect(titles()).toEqual([componentShortName("G155")]);
    expect(body.endProtection.contacts[0]?.heatShrink).toEqual({
      mode: "wires",
      wireIds: ["selected", "selected"],
    });
  });

  it("keeps the boot and omits ambiguous assignments loaded for a single contact", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    doc.nodes = [body];
    const table = cavityTableFor(t, body);
    doc.tables = [table];
    body.endProtection = {
      bootId: "RTI-102M",
      contacts: [
        { contactId: "", terminalId: "G155" },
        { contactId: "", terminalId: "G156" },
      ],
    };
    expect(layoutConnectorEndBoot(doc, { node: body, angle: 0, tip: 26 })?.bootId).toBe("RTI-102M");
    expect(layoutTableEndProtection(doc, table, t)?.items.map(({ title }) => title)).toEqual([
      componentShortName("RTI-102M"),
    ]);
    expect(body.endProtection.contacts).toHaveLength(2);
  });

  it("keeps assigned end components when a formerly bare connector gains a housing", () => {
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
    const titles = () => layoutTableEndProtection(doc, table, t)?.items.map(({ title }) => title);
    const complete = [
      componentShortName("RTI-102M"),
      componentShortName("G155"),
      componentShortName("G155-insulator"),
      `B · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
    ];
    expect(titles()).toEqual(complete);
    const contactProtection = body.endProtection.contacts[0]!;
    contactProtection.insulatorId = "G156-insulator";
    expect(titles()).toEqual([complete[0], complete[1], complete[3]]);
    contactProtection.insulatorId = "G155-insulator";
    table.connectorTypeId = "delphi-15300027";
    expect(titles()).toEqual(complete);
    expect(body.endProtection.contacts[0]?.terminalId).toBe("G155");
    expect(body.endProtection.contacts[0]?.insulatorId).toBe("G155-insulator");
  });
});
