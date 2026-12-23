import { describe, expect, it, vi } from "vitest";
import { DOMImplementation, XMLSerializer } from "@xmldom/xmldom";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import {
  componentById,
  componentShortName,
  componentSnapshot,
  setLibraryComponents,
} from "@/core/component-library";
import {
  END_BOOT_CATALOGUE,
  END_HEAT_SHRINK_CATALOGUE,
  END_INSULATOR_CATALOGUE,
  END_TERMINAL_CATALOGUE,
  connectorEndProtectionProblems,
} from "@/core/connector-end-protection";
import { emptyDoc } from "@/core/doc";
import { buildSchematic, portOffset } from "@/core/schematic";
import { Store } from "@/core/store";
import { cavityTableFor } from "@/core/factories";
import type { EndHeatShrink, HNode, PhysicalWire } from "@/core/types";
import { getLocale, setLocale, t } from "@/i18n";
import {
  connectorEndProtectionPreview,
  fitTableEndProtection,
  layoutConnectorEndBoot,
  layoutTableEndProtection,
} from "@/render/connector-end-protection";
import { cellAt, cellRect, drawTable, ROW_H, tableRowsBounds } from "@/render/tables";
import { withPaper } from "@/render/palette";
import { SVGNS } from "@/render/svg";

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
  it("keeps explicit ring groups together, counts physical parts and maps every displayed row to its source", () => {
    const doc = emptyDoc();
    const ring = END_TERMINAL_CATALOGUE.find(({ kind }) => kind === "ring")!;
    const shrink = "heat-shrink-adhesive-black-4-1";
    const e28: HNode = { ...connector("E28", 0), style: "ring" };
    const e32: HNode = { ...connector("E32", 100), style: "ring" };
    const table = cavityTableFor(t, e28);
    const peer = cavityTableFor(t, e32);
    table.head = peer.head = ["cavity", "termination", "dest", "pin", "color", "notes"];
    table.rows = [
      ["W01", "", "E32", "W27", "rosso", "W".repeat(60)],
      ["W07", "", "E32", "W27", "nero"],
      ["W21", "", "E32", "W28", "blu"],
    ];
    peer.rows = [
      ["W27", "", "E28", "W01", "rosso"],
      ["W27", "", "E28", "W07", "nero"],
      ["W28", "", "E28", "W21", "blu"],
    ];
    doc.nodes = [e28, e32];
    doc.tables = [table, peer];
    doc.contacts = [
      ...["W01", "W07", "W21"].map((cavity) => ({ id: cavity, owner: e28.name, nodeId: e28.id, cavity })),
      ...["W27", "W28"].map((cavity) => ({ id: cavity, owner: e32.name, nodeId: e32.id, cavity })),
    ];
    doc.wires = [
      {
        ...wire("w01", "W01", "W27"),
        sources: [
          { tableId: table.id, row: 0 },
          { tableId: peer.id, row: 0 },
        ],
      },
      {
        ...wire("w07", "W07", "W27"),
        sources: [
          { tableId: table.id, row: 1 },
          { tableId: peer.id, row: 1 },
        ],
      },
      {
        ...wire("w21", "W21", "W28"),
        sources: [
          { tableId: table.id, row: 2 },
          { tableId: peer.id, row: 2 },
        ],
      },
    ];
    const assignment = (contactId: string) => ({
      contactId,
      terminalId: ring.id,
      heatShrink: { mode: "terminal" as const, productId: shrink },
    });
    e28.endProtection = {
      groups: [{ id: "shared-e28", contactIds: ["W01", "W21"] }],
      contacts: [assignment("shared-e28"), assignment("W07")],
    };
    e32.endProtection = {
      groups: [{ id: "shared-e32", contactIds: ["W27", "W28"] }],
      contacts: [assignment("shared-e32")],
    };

    const before = JSON.stringify(doc);
    const layout = layoutTableEndProtection(doc, table, t)!;
    expect(
      layout.rows?.map(({ row, cavitySpan, terminationSpan }) => [row, cavitySpan, terminationSpan]),
    ).toEqual([
      [0, 1, 2],
      [2, 1, 0],
      [1, 1, 1],
    ]);
    expect(layout.items.map(({ quantity, contacts }) => ({ quantity, contacts }))).toEqual([
      { quantity: 2, contacts: ["W01 + W21, W07"] },
      { quantity: 2, contacts: ["W01 + W21, W07"] },
    ]);
    expect(layoutTableEndProtection(doc, peer, t)?.items.map(({ quantity }) => quantity)).toEqual([1, 1]);
    const first = cellRect(table, 0, 1, undefined, layout)!;
    const member = cellRect(table, 2, 1, undefined, layout)!;
    const separate = cellRect(table, 1, 1, undefined, layout)!;
    expect(cellAt(table, { x: member.x + 1, y: member.y + 1 }, undefined, layout)).toEqual({
      row: 2,
      col: 1,
    });
    expect(cellAt(table, { x: separate.x + 1, y: separate.y + 1 }, undefined, layout)).toEqual({
      row: 1,
      col: 1,
    });
    expect(member.y).toBe(first.y + ROW_H);
    expect(separate.y).toBe(member.y + ROW_H);
    expect(tableRowsBounds(table, [0, 2], undefined, layout)).toMatchObject({ y: first.y, h: 2 * ROW_H });

    const model = buildSchematic(doc);
    const box = model.byName.get("E28")!;
    expect(box.terminationWidth).toBeGreaterThan(0);
    expect(
      box.pins.map(({ row, cavity, wireId, terminationSpan }) => [row, cavity, wireId, terminationSpan]),
    ).toEqual([
      [0, "W01", "w01", 2],
      [2, "W21", "w21", 0],
      [1, "W07", "w07", 1],
    ]);
    expect(model.wires.find(({ id }) => id === "w21")?.from).toEqual({ box: "E28", pin: 1 });
    expect(JSON.stringify(doc)).toBe(before);

    // The first stored group member is W21, and a separate W07 precedes it.
    // The group belongs first by W01, then W21, then W07.
    const reordered = structuredClone(doc);
    const changed = reordered.tables.find(({ id }) => id === table.id)!;
    const order = [1, 2, 0];
    changed.rows = order.map((index) => changed.rows[index]!);
    for (const wire of reordered.wires ?? []) {
      for (const source of wire.sources ?? []) {
        if (source.tableId === changed.id) source.row = order.indexOf(source.row);
      }
    }
    const beforeReordered = JSON.stringify(reordered);
    expect(
      layoutTableEndProtection(reordered, changed, t)?.rows?.map(
        ({ row, cavity, wireId, terminationSpan }) => [row, cavity, wireId, terminationSpan],
      ),
    ).toEqual([
      [2, "W01", "w01", 2],
      [1, "W21", "w21", 0],
      [0, "W07", "w07", 1],
    ]);
    expect(JSON.stringify(reordered)).toBe(beforeReordered);
  });

  it("retains vacant housing pins and individual rows when a physical contact has two wires", () => {
    const doc = emptyDoc();
    const body = connector("C2", 0);
    const remote = connector("C3", 100);
    const table = cavityTableFor(t, body);
    table.head = ["cavity", "termination", "dest", "pin", "color"];
    table.rows = [
      ["1C", "", "C3", "1", "rosso"],
      ["2C", "", "", "", ""],
      ["8C", "", "C3", "1", "blu"],
      ["1C", "", "C3", "1", "nero"],
      ["8C", "", "C3", "1", "verde"],
      ["9C", "", "", "", ""],
    ];
    doc.nodes = [body, remote];
    doc.tables = [table];
    doc.contacts = [
      ...["1C", "2C", "8C", "9C"].map((cavity) => ({
        id: cavity,
        owner: body.name,
        nodeId: body.id,
        cavity,
      })),
      { id: "peer", owner: remote.name, nodeId: remote.id, cavity: "1" },
    ];
    doc.wires = [0, 2, 3, 4].map((row) => ({
      ...wire(`wire-${row}`, table.rows[row]![0]!, "peer"),
      sources: [{ tableId: table.id, row }],
    }));
    const layout = layoutTableEndProtection(doc, table, t)!;
    expect(
      layout.rows?.map(({ row, cavitySpan, terminationSpan }) => [row, cavitySpan, terminationSpan]),
    ).toEqual([
      [0, 2, 2],
      [3, 0, 0],
      [1, 1, 1],
      [2, 2, 2],
      [4, 0, 0],
      [5, 1, 1],
    ]);
    const model = buildSchematic(doc);
    const box = model.byName.get("C2")!;
    expect(box.pins.map(({ row }) => row)).toEqual([0, 3, 1, 2, 4, 5]);
    for (const w of model.wires) {
      const source = doc.wires.find(({ id }) => id === w.id)?.sources?.[0]?.row;
      expect(box.pins[w.from.pin]?.row).toBe(source);
      expect(w.points[0]?.y).toBe(box.y + portOffset(box, w.from.pin));
    }
  });
  it("embeds the available projections for catalogue product IDs", () => {
    const newTerminalProjections = [
      "10726549",
      "10781041",
      "10863984",
      "10863985",
      "10865152",
      "12077411",
      "12077412",
      "12077413",
      "12084201",
      "12124075",
      "12124076",
      "12129493",
      "12161184",
      "12176387",
      "12176388",
      "12176389",
      "12176390",
      "15522621",
      "33231919",
      "929937-1",
      "929937-3",
      "929939-1",
      "929939-3",
    ];
    const picturedTerminals = new Set([
      "1/02497-06",
      "1/02505-02",
      "1/20608",
      "4573738526",
      "4573738527",
      "4573738528",
      "4573738529",
      "4573738535",
      "4573738536",
      "4573738537",
      "4573738538",
      "4573738539",
      "G155",
      "G156",
      "НШВИ 1,0-8",
      "НШВИ 2,5-8",
      ...newTerminalProjections,
    ]);
    expect(END_TERMINAL_CATALOGUE.map(({ id }) => id)).toEqual(
      expect.arrayContaining([...picturedTerminals]),
    );
    for (const id of newTerminalProjections) {
      expect(componentById(id)?.views).toEqual({ side: `${id}_side.svg`, top: `${id}_top.svg` });
      expect(connectorEndProtectionPreview(id)?.map(decodeURIComponent)).toEqual([
        expect.stringMatching(/^data:image\/svg\+xml[^,]*,<svg\b/),
        expect.stringMatching(/^data:image\/svg\+xml[^,]*,<svg\b/),
      ]);
    }
    for (const { id, kind } of END_TERMINAL_CATALOGUE) {
      const views = componentById(id)!.views;
      if (!picturedTerminals.has(id) && Object.keys(views).length === 0) {
        expect(connectorEndProtectionPreview(id)).toBeUndefined();
      } else {
        expect(connectorEndProtectionPreview(id)).toHaveLength(kind === "ferrule" ? 1 : 2);
      }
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

    const boot = layout.items[0]!;
    const exactWidth = 2 * 8 + boot.w + 4 + terminal.w;
    const wide = fitTableEndProtection(layout, exactWidth);
    expect(wide.items.slice(0, 2).map(({ x, y }) => [x, y])).toEqual([
      [8, 8],
      [8 + boot.w + 4, 8],
    ]);
    expect(wide.items[2]).toMatchObject({ x: 8, y: 8 + Math.max(boot.h, terminal.h) + 4 });
    expect(wide.w).toBeCloseTo(exactWidth);
    expect(new Set(wide.items.map(({ y }) => y)).size).toBeGreaterThanOrEqual(3);
    expect(wide.h).toBe(Math.max(...wide.items.map(({ y, h }) => y + h)) + 8);
    expect(wide.h).toBeLessThan(layout.h);
    expect(
      wide.items.map(({ productId, title, quantity, artwork, contacts, w, h }) => ({
        productId,
        title,
        quantity,
        artwork,
        contacts,
        w,
        h,
      })),
    ).toEqual(
      layout.items.map(({ productId, title, quantity, artwork, contacts, w, h }) => ({
        productId,
        title,
        quantity,
        artwork,
        contacts,
        w,
        h,
      })),
    );
    // Reflowing an already arranged block must still respond to a smaller available width.
    const almost = fitTableEndProtection(wide, exactWidth - 0.001);
    expect(almost.items[1]).toMatchObject({ x: 8, y: 8 + boot.h + 4 });
    expect(fitTableEndProtection(wide, 0)).toEqual(layout);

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

  it("groups identical heat shrink by saved product and application while preserving contact labels and views", () => {
    const doc = emptyDoc();
    const body = connector("E12", 0);
    const remote = connector("C2", 100);
    const table = cavityTableFor(t, body);
    doc.nodes = [body, remote];
    doc.tables = [table];
    doc.componentAssignments = true;
    const id = "heat-shrink-adhesive-black-6-1p5";
    const separateId = `${id}~2`;
    const partName = "ТУТсК 6/1,5 чёрная";
    const snapshot = {
      ...componentSnapshot("heat-shrink-adhesive")!,
      id,
      shortName: { en: partName, ru: partName, it: partName },
    };
    doc.components = [
      snapshot,
      { ...snapshot, id: separateId, sourceComponentId: id },
      componentSnapshot("heat-shrink")!,
    ];
    const assignments: [string, EndHeatShrink][] = [
      ["W05", { mode: "terminal", productId: id }],
      ["W07", { mode: "terminal", productId: id }],
      ["W08", { mode: "terminal", productId: separateId }],
      ["W09", { mode: "wires", productId: id, wireIds: ["w09"] }],
      ["W10", { mode: "wires", productId: id, wireIds: ["w10", "w10", "stale"] }],
      ["W11", { mode: "wires", productId: id, wireIds: ["w11a", "w11b"] }],
      ["W12", { mode: "terminal", productId: "heat-shrink" }],
      ["W13", { mode: "terminal" }],
      ["W14", { mode: "wires", wireIds: ["w14"] }],
    ];
    doc.contacts = [
      ...assignments.map(([label]) => ({
        id: label,
        owner: body.name,
        nodeId: body.id,
        tableId: table.id,
        cavity: label,
      })),
      { id: "remote", owner: remote.name, nodeId: remote.id, cavity: "A" },
    ];
    doc.wires = [
      wire("w09", "W09", "remote"),
      wire("w10", "W10", "remote"),
      wire("w11a", "W11", "remote"),
      wire("w11b", "W11", "remote"),
      wire("w14", "W14", "remote"),
    ];
    body.endProtection = {
      contacts: assignments.map(([contactId, heatShrink]) => ({ contactId, heatShrink })),
    };

    const before = JSON.stringify(doc);
    const items = layoutTableEndProtection(doc, table, t)!.items;
    const terminal = t("connectorEndProtection.sheet.heatShrinkTerminal");
    const singleWire = t("connectorEndProtection.sheet.heatShrinkWire");
    const twoWires = t("connectorEndProtection.sheet.heatShrinkWires", { count: 2 });
    expect(
      items.map(({ productId, title, contacts, artwork }) => [productId, title, contacts, artwork?.length]),
    ).toEqual([
      [id, `${partName} · ${terminal}`, ["W05, W07"], 1],
      [separateId, `W08 · ${partName} · ${terminal}`, [], 1],
      [id, `${partName} · ${singleWire}`, ["W09, W10"], 1],
      [id, `W11 · ${partName} · ${twoWires}`, [], 1],
      [undefined, terminal, ["W12, W13"], undefined],
      [undefined, `W14 · ${singleWire}`, [], undefined],
    ]);
    expect(items.map(({ quantity }) => quantity)).toEqual([2, 1, 2, 2, 2, 1]);
    expect(items.every(({ heatShrink }) => heatShrink === true)).toBe(true);
    expect(items.slice(0, 4).every(({ artwork }) => artwork?.[0].includes("<svg"))).toBe(true);
    expect(JSON.stringify(doc)).toBe(before);

    const extraLabels = Array.from({ length: 20 }, (_, i) => `Additional contact ${i + 1}`);
    for (const label of extraLabels) {
      doc.contacts.push({ id: label, owner: body.name, nodeId: body.id, tableId: table.id, cavity: label });
      body.endProtection.contacts.push({ contactId: label, heatShrink: { mode: "terminal", productId: id } });
    }
    const wrapped = layoutTableEndProtection(doc, table, t)!.items[0]!;
    expect(wrapped.contacts.length).toBeGreaterThan(1);
    expect(wrapped.contacts.join(", ")).toBe(["W05", "W07", ...extraLabels].join(", "));
    expect(wrapped.quantity).toBe(2 + extraLabels.length);
    expect(wrapped.artwork).toHaveLength(1);
    expect(wrapped.h).toBeGreaterThan(items[0]!.h);
  });

  it.each([
    {
      description: "specific material without artwork",
      properties: { adhesiveLined: true },
      view: false,
      art: false,
    },
    { description: "declared view with saved artwork", properties: {}, view: true, art: true },
    { description: "saved artwork without a view declaration", properties: {}, view: false, art: true },
    { description: "declared view not yet recovered", properties: {}, view: true, art: false },
    {
      description: "numbered custom material with a diameter",
      properties: { expandedDiameterMm: 6 },
      view: false,
      art: false,
      partNumber: "ABC-6",
      shortName: { ru: "ТУ ABC-6", en: "ABC-6", it: "ABC-6" },
    },
    {
      description: "physical dimension only",
      properties: { expandedDiameterMm: 6 },
      view: false,
      art: false,
    },
    { description: "article number only", properties: {}, view: false, art: false, partNumber: "ABC-6" },
    { description: "manufacturer only", properties: {}, view: false, art: false, manufacturer: "ABC" },
    { description: "series only", properties: {}, view: false, art: false, series: "ABC" },
  ])(
    "retains an explicit generic ID with $description separately from implicit heat shrink",
    ({ properties, view, art, partNumber = "", shortName, manufacturer, series }) => {
      const doc = emptyDoc();
      const body = connector("E12", 0);
      const table = cavityTableFor(t, body);
      doc.nodes = [body];
      doc.tables = [table];
      doc.componentAssignments = true;
      const source = componentSnapshot("heat-shrink-adhesive")!;
      const stock = componentSnapshot("heat-shrink")!;
      doc.components = [
        {
          ...stock,
          partNumber,
          shortName: shortName ?? stock.shortName,
          manufacturer,
          series,
          properties,
          views: view ? source.views : {},
          artwork: art ? source.artwork : {},
        },
      ];
      doc.contacts = ["W05", "W07", "W08"].map((cavity) => ({
        id: cavity,
        cavity,
        owner: body.name,
        nodeId: body.id,
        tableId: table.id,
      }));
      body.endProtection = {
        contacts: [
          { contactId: "W05", heatShrink: { mode: "terminal", productId: "heat-shrink" } },
          { contactId: "W07", heatShrink: { mode: "terminal", productId: "heat-shrink" } },
          { contactId: "W08", heatShrink: { mode: "terminal" } },
        ],
      };

      const items = layoutTableEndProtection(doc, table, t)!.items;
      const terminal = t("connectorEndProtection.sheet.heatShrinkTerminal");
      expect(
        items.map(({ productId, title, contacts, artwork }) => [productId, title, contacts, artwork?.length]),
      ).toEqual([
        [
          "heat-shrink",
          `${shortName?.en ?? componentShortName("heat-shrink")} · ${terminal}`,
          ["W05, W07"],
          art ? 1 : undefined,
        ],
        [undefined, `W08 · ${terminal}`, [], undefined],
      ]);
    },
  );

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

  it("localizes unspecified heat shrink in loaded rows and the exported drawing without a generic snapshot", async () => {
    const { components } = await readLibrarySource(
      fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
    );
    const doc = emptyDoc();
    const body = connector("C1", 0);
    const remote = connector("C2", 100);
    const table = cavityTableFor(t, body);
    table.head = ["cavity", "termination", "dest", "pin"];
    table.rows = [
      ["A", "", "", ""],
      ["B", "", "", ""],
      ["C", "", "C2", "1"],
      ["C", "", "C2", "1"],
      ["D", "", "", ""],
    ];
    doc.nodes = [body, remote];
    doc.tables = [table];
    doc.contacts = [
      ...["A", "B", "C", "D"].map((cavity) => ({
        id: cavity,
        owner: body.name,
        nodeId: body.id,
        tableId: table.id,
        cavity,
      })),
      { id: "remote", owner: remote.name, nodeId: remote.id, cavity: "1" },
    ];
    doc.wires = [
      { ...wire("selected", "C", "remote"), sources: [{ tableId: table.id, row: 2 }] },
      { ...wire("other", "C", "remote"), sources: [{ tableId: table.id, row: 3 }] },
    ];
    body.endProtection = {
      contacts: [
        { contactId: "A", heatShrink: { mode: "terminal" } },
        { contactId: "B", heatShrink: { mode: "terminal" } },
        { contactId: "C", heatShrink: { mode: "wires", wireIds: ["selected"] } },
        { contactId: "D", heatShrink: { mode: "terminal", productId: "unavailable" } },
      ],
    };
    const locale = getLocale();
    const store = new Store();
    try {
      setLibraryComponents([]);
      store.load(doc);
      setLibraryComponents(components);
      const loaded = store.doc;
      expect(loaded.componentAssignments).toBe(true);
      expect(loaded.components?.some(({ id }) => id === "heat-shrink") ?? false).toBe(false);
      const loadedTable = loaded.tables.find(({ id }) => id === table.id)!;
      const before = JSON.stringify(loaded);
      const xml = new DOMImplementation().createDocument(SVGNS, "svg", null);
      vi.stubGlobal("document", {
        documentElement: xml.documentElement,
        createElementNS: xml.createElementNS.bind(xml),
        createElement: () => ({ getContext: () => null }),
      });
      for (const language of ["ru", "en", "it"] as const) {
        setLocale(language);
        const name = t("connectorEnd.heatShrink");
        const layout = layoutTableEndProtection(loaded, loadedTable, t)!;
        expect(layout.terminations).toEqual(
          new Map([
            [0, name],
            [1, name],
            [2, name],
          ]),
        );
        expect(
          layout.items.map(({ title, contacts, productId }) => ({ title, contacts, productId })),
        ).toEqual([
          {
            title: t("connectorEndProtection.sheet.heatShrinkTerminal"),
            contacts: ["A, B"],
            productId: undefined,
          },
          {
            title: `C · ${t("connectorEndProtection.sheet.heatShrinkWire")}`,
            contacts: [],
            productId: undefined,
          },
        ]);
        const svg = xml.createElementNS(SVGNS, "svg");
        withPaper(() =>
          drawTable(
            loadedTable,
            loaded.meta,
            t,
            svg as unknown as Element,
            undefined,
            undefined,
            undefined,
            false,
            undefined,
            layout,
            loaded.components,
            loaded.componentAssignments,
          ),
        );
        const exported = new XMLSerializer().serializeToString(svg);
        expect(exported.match(new RegExp(`>${name}<`, "g"))).toHaveLength(2);
        expect(exported).toContain(`${name} (selected)`);
        expect(exported).not.toContain(">heat-shrink<");
        expect(JSON.stringify(loaded)).toBe(before);
      }
      const snapshot = componentSnapshot("heat-shrink")!;
      snapshot.shortName = { en: "Saved sleeve", it: "Saved sleeve", ru: "Saved sleeve" };
      loaded.components = [snapshot];
      expect(layoutTableEndProtection(loaded, loadedTable, t)?.terminations).toEqual(
        new Map([
          [0, "Saved sleeve"],
          [1, "Saved sleeve"],
          [2, "Saved sleeve"],
        ]),
      );
    } finally {
      vi.unstubAllGlobals();
      setLocale(locale);
      setLibraryComponents(components);
    }
  });

  it("keeps row and grouped card labels from the assigned component versions", () => {
    const doc = emptyDoc();
    const body = connector("C1", 0);
    const table = cavityTableFor(t, body);
    table.head = ["cavity", "termination", "dest"];
    table.rows = [
      ["A", "G155", ""],
      ["B", "G155", ""],
    ];
    doc.nodes = [body];
    doc.tables = [table];
    doc.contacts = ["A", "B"].map((cavity) => ({
      id: cavity,
      owner: body.name,
      nodeId: body.id,
      tableId: table.id,
      cavity,
    }));
    const terminal = componentSnapshot("G155")!;
    const insulator = componentSnapshot("G155-insulator")!;
    const shrink = componentSnapshot("heat-shrink-adhesive-black-4-1")!;
    insulator.shortName = { en: "Saved insulator", it: "Saved insulator", ru: "Saved insulator" };
    shrink.shortName = { en: "Saved sleeve", it: "Saved sleeve", ru: "Saved sleeve" };
    doc.componentAssignments = true;
    doc.components = [terminal, insulator, shrink];
    body.endProtection = {
      contacts: ["A", "B"].map((contactId) => ({
        contactId,
        terminalId: terminal.id,
        insulatorId: insulator.id,
        heatShrink: { mode: "terminal", productId: shrink.id },
      })),
    };
    const before = JSON.stringify(doc);
    const layout = layoutTableEndProtection(doc, table, t)!;
    expect(layout.terminations).toEqual(
      new Map([
        [0, "G155 + Saved insulator + Saved sleeve"],
        [1, "G155 + Saved insulator + Saved sleeve"],
      ]),
    );
    expect(layout.items.find(({ productId }) => productId === insulator.id)).toMatchObject({
      title: "Saved insulator",
      contacts: ["A, B"],
    });
    const grouped = layout.items.filter(({ productId }) => productId === shrink.id);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({
      title: `Saved sleeve · ${t("connectorEndProtection.sheet.heatShrinkTerminal")}`,
      contacts: ["A, B"],
      artwork: [expect.stringContaining("<svg")],
    });
    expect(JSON.stringify(doc)).toBe(before);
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
    expect(layoutTableEndProtection(doc, table, t)?.items[1]?.contacts).toEqual([]);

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

  it("keeps assigned end components and omits incompatible artwork when a formerly bare connector gains a housing", () => {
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
    const assignment = structuredClone(body.endProtection);
    expect(connectorEndProtectionProblems(doc)).toEqual([]);
    table.connectorTypeId = "delphi-15300027";
    expect(titles()).toEqual([complete[0], complete[3]]);
    expect(connectorEndProtectionProblems(doc)).toEqual([
      { code: "checkHousing", nodeId: body.id, params: { contact: "B", part: "G155" } },
    ]);
    expect(body.endProtection.contacts[0]?.terminalId).toBe("G155");
    expect(body.endProtection.contacts[0]?.insulatorId).toBe("G155-insulator");
    expect(body.endProtection).toEqual(assignment);
    delete table.connectorTypeId;
    expect(titles()).toEqual(complete);
    expect(connectorEndProtectionProblems(doc)).toEqual([]);
    expect(body.endProtection).toEqual(assignment);
  });
});
