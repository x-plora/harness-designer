import { describe, expect, it } from "vitest";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { catalogOf, entryRow, fieldColumn } from "@/core/catalog";
import {
  activeConnectorEndProtection,
  canSetConnectorEndProtection,
  connectorEndCanAssignTerminal,
  connectorEndTerminalChoices,
  connectorEndTargets,
  hasConnectorEndMergeConflict,
  setConnectorEndProtection,
} from "@/core/connector-end-protection";
import { builtInConnectorTypes, placeTypedConnector } from "@/core/connector-types";
import { cell, findNode, findTable, mergeNodes, normalizeDoc, tableColumns } from "@/core/doc";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { Store } from "@/core/store";
import type { ConnectorEndProtection, HarnessDoc } from "@/core/types";
import { validateDoc } from "@/core/validate";
import { createPhysicalWire } from "@/core/wire-edit";
import { serializeDoc } from "@/io/file";

function harness() {
  return normalizeDoc({
    version: 2,
    nodes: [
      { id: "pinned", kind: "connector", name: "C1" },
      { id: "remote", kind: "connector", name: "C2" },
      { id: "bare", kind: "connector", name: "C3" },
    ],
    tables: [
      {
        id: "t1",
        node: "pinned",
        title: "C1",
        kind: "table",
        head: ["Cavity", "Dest", "PIN", "Termination"],
        rows: [
          ["1", "", "", "old tab"],
          ["2", "", "", ""],
        ],
      },
      { id: "terminations", kind: "terminations", head: ["Name"], rows: [["old tab"]] },
    ],
    contacts: [
      { id: "one", nodeId: "pinned", tableId: "t1", owner: "C1", cavity: "1" },
      { id: "two", nodeId: "pinned", tableId: "t1", owner: "C1", cavity: "2" },
      { id: "remote-one", nodeId: "remote", owner: "C2", cavity: "1" },
    ],
    wires: [
      { id: "red-out", from: "one", to: "remote-one", label: "W1", color: "Red", section: "0.5" },
      { id: "blue-in", from: "remote-one", to: "one", label: "W1", color: "Blue/White", section: "1.5" },
      { id: "different-pin", from: "two", to: "remote-one", label: "W1", color: "Black", section: "1" },
    ],
  });
}

const bare: ConnectorEndProtection = {
  bootId: "5903-3724242-01",
  contacts: [
    { contactId: "", terminalId: "G155", insulatorId: "G155-insulator", heatShrink: { mode: "terminal" } },
  ],
};

const check = (doc: HarnessDoc) =>
  validateDoc(doc, (key) => key).filter(({ rule }) => rule === "connector-end-protection");

describe("connector end protection", () => {
  it("keeps selected types and scopes through save, distinguishes their quantities and preserves legacy assignments", () => {
    const doc = harness();
    const pinned: ConnectorEndProtection = {
      contacts: [
        {
          contactId: "one",
          heatShrink: { mode: "wires", productId: "heat-shrink-adhesive", wireIds: ["red-out", "blue-in"] },
        },
        { contactId: "two", heatShrink: { mode: "terminal", productId: "heat-shrink-unlined" } },
      ],
    };
    expect(setConnectorEndProtection(doc, "pinned", pinned)).toBe(true);
    expect(setConnectorEndProtection(doc, "bare", bare)).toBe(true);
    const saved = JSON.parse(serializeDoc(doc)) as HarnessDoc;
    expect(saved.components?.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["heat-shrink", "heat-shrink-adhesive", "heat-shrink-unlined"]),
    );
    const reopened = normalizeDoc(saved);
    expect(findNode(reopened, "pinned")?.endProtection).toEqual(pinned);
    expect(findNode(reopened, "bare")?.endProtection).toEqual(bare);
    expect(check(reopened)).toEqual([]);
    const active = activeConnectorEndProtection(reopened, findNode(reopened, "pinned")!);
    expect(active.contacts.map(({ heatShrink }) => heatShrink)).toEqual(
      pinned.contacts.map(({ heatShrink }) => heatShrink),
    );
    const rows = buildProtectionSpecification(reopened).filter(({ kind }) => kind === "heat-shrink");
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          productId: "heat-shrink-adhesive:wire",
          heatShrinkProductId: "heat-shrink-adhesive",
          quantity: 2,
          unit: "piece",
          statuses: [],
        }),
        expect.objectContaining({
          productId: "heat-shrink-unlined:terminal",
          heatShrinkProductId: "heat-shrink-unlined",
          quantity: 1,
          unit: "piece",
          statuses: [],
        }),
        expect.objectContaining({
          productId: "heat-shrink:terminal",
          quantity: 1,
          unit: "piece",
          statuses: [],
        }),
      ]),
    );
    expect(rows).toHaveLength(3);
  });

  it("retains an unknown saved heat-shrink type for repair and rejects newly assigned unknown products", () => {
    const doc = harness();
    const unknown: ConnectorEndProtection = {
      contacts: [{ contactId: "one", heatShrink: { mode: "terminal", productId: "unlisted-shrink" } }],
    };
    expect(canSetConnectorEndProtection(doc, "pinned", unknown)).toBe(false);
    findNode(doc, "pinned")!.endProtection = unknown;
    const reopened = normalizeDoc(JSON.parse(serializeDoc(doc)));
    expect(findNode(reopened, "pinned")?.endProtection).toEqual(unknown);
    expect(check(reopened).map(({ message }) => message)).toContain("connectorEnd.checkPart");
    const row = buildProtectionSpecification(reopened).find(
      ({ heatShrinkProductId }) => heatShrinkProductId === "unlisted-shrink",
    );
    expect(row?.quantity).toBeNull();
    expect(row?.statuses).toContain("unknownPart");
    expect(
      setConnectorEndProtection(reopened, "pinned", {
        contacts: [{ contactId: "one", heatShrink: { mode: "terminal", productId: "heat-shrink-adhesive" } }],
      }),
    ).toBe(true);
    expect(check(reopened)).toEqual([]);
  });

  it("uses an unchanged bare target when a physical wire is added, and stores selected wires by ID", () => {
    const store = new Store();
    store.load(harness());
    expect(connectorEndTargets(store.doc, "bare")).toEqual([{ contactId: "", label: "", wires: [] }]);
    expect(store.edit((doc) => setConnectorEndProtection(doc, "bare", bare))).toBe(true);
    expect(
      store.edit((doc) => {
        doc.contacts!.push({ id: "actual-bare", nodeId: "bare", owner: "C3", cavity: "", unconfirmed: true });
        doc.wires!.push({
          id: "bare-wire",
          from: "remote-one",
          to: "actual-bare",
          label: "W2",
          color: "Green",
          section: "1",
          func: "",
        });
      }),
    ).toBe(true);
    expect(connectorEndTargets(store.doc, "bare")).toEqual([
      {
        contactId: "",
        label: "",
        wires: [{ id: "bare-wire", label: "W2", color: "Green", section: "1", destination: "C2.1" }],
      },
    ]);
    expect(findNode(store.doc, "bare")?.endProtection).toEqual(bare);
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, "bare", {
          ...bare,
          contacts: [{ ...bare.contacts[0]!, heatShrink: { mode: "wires", wireIds: ["bare-wire"] } }],
        }),
      ),
    ).toBe(true);
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(store.doc)));
    expect(findNode(reopened, "bare")?.endProtection).toEqual(findNode(store.doc, "bare")?.endProtection);
    expect(check(reopened)).toEqual([]);
    expect(store.undo()).toBe(true);
    expect(findNode(store.doc, "bare")?.endProtection).toEqual(bare);
  });

  it("distinguishes shared wires by ID and diagnoses a wire moved to a different contact", () => {
    const doc = harness();
    expect(connectorEndTargets(doc, "pinned")).toEqual([
      {
        contactId: "one",
        label: "1",
        wires: [
          { id: "red-out", label: "W1", color: "Red", section: "0.5", destination: "C2.1" },
          { id: "blue-in", label: "W1", color: "Blue/White", section: "1.5", destination: "C2.1" },
        ],
      },
      {
        contactId: "two",
        label: "2",
        wires: [{ id: "different-pin", label: "W1", color: "Black", section: "1", destination: "C2.1" }],
      },
    ]);
    const value: ConnectorEndProtection = {
      contacts: [{ contactId: "one", heatShrink: { mode: "wires", wireIds: ["red-out", "blue-in"] } }],
    };
    expect(setConnectorEndProtection(doc, "pinned", value)).toBe(true);
    doc.wires!.find(({ id }) => id === "blue-in")!.to = "two";
    expect(check(doc).map(({ message }) => message)).toEqual(["connectorEnd.checkWire"]);
    expect(
      canSetConnectorEndProtection(doc, "pinned", {
        contacts: [{ contactId: "one", heatShrink: { mode: "wires", wireIds: ["different-pin"] } }],
      }),
    ).toBe(false);
    expect(setConnectorEndProtection(doc, "pinned", { ...value, bootId: "RTI-102M" })).toBe(true);
    expect(findNode(doc, "pinned")?.endProtection?.contacts).toEqual(value.contacts);
    expect(
      setConnectorEndProtection(doc, "pinned", {
        contacts: [{ contactId: "one", heatShrink: { mode: "wires", wireIds: ["red-out"] } }],
      }),
    ).toBe(true);
    expect(check(doc)).toEqual([]);
  });

  it("writes the selected designation and limits standalone terminals when a housing is assigned", () => {
    const doc = harness();
    const table = findTable(doc, "t1")!;
    const col = tableColumns(table).termination!;
    const terminal: ConnectorEndProtection = {
      contacts: [{ contactId: "one", terminalId: "G156", insulatorId: "G156-insulator" }],
    };
    expect(connectorEndCanAssignTerminal(doc, "pinned")).toBe(true);
    expect(setConnectorEndProtection(doc, "pinned", terminal)).toBe(true);
    expect(table.rows.map((row) => row[col])).toEqual(["G156", ""]);
    const catalog = catalogOf(doc, "terminations")!;
    expect(catalog.rows[entryRow(catalog, "G156")]?.[fieldColumn("terminations", "partNumber")]).toBe(
      "DJ221-4A",
    );
    expect(catalog.rows[entryRow(catalog, "old tab")]).toBeDefined();
    expect(doc.wires!.find(({ id }) => id === "red-out")?.fromTermination).toBe("G156");
    expect(doc.wires!.find(({ id }) => id === "blue-in")?.toTermination).toBe("G156");
    table.housing = "existing housing";
    expect(connectorEndCanAssignTerminal(doc, "pinned")).toBe(false);
    expect(check(doc).map(({ message }) => message)).toEqual(["connectorEnd.checkHousing"]);
    expect(
      setConnectorEndProtection(doc, "pinned", {
        contacts: [{ contactId: "one", terminalId: "G155", insulatorId: "G155-insulator" }],
      }),
    ).toBe(false);
    const shrink: ConnectorEndProtection = {
      contacts: [{ contactId: "one", heatShrink: { mode: "terminal" } }],
    };
    expect(setConnectorEndProtection(doc, "pinned", shrink)).toBe(true);
    expect(check(doc)).toEqual([]);
    expect(table.rows.map((row) => row[col])).toEqual(["", ""]);
    delete table.housing;
    table.connectorTypeId = "typed housing";
    expect(connectorEndCanAssignTerminal(doc, "pinned")).toBe(false);
  });

  it("creates a missing termination catalogue and persists both wire directions through one edit, undo and save", () => {
    const doc = harness();
    doc.tables = doc.tables.filter(({ kind }) => kind !== "terminations");
    const store = new Store();
    store.load(doc);
    const before = JSON.stringify(store.doc);
    const terminal: ConnectorEndProtection = { contacts: [{ contactId: "one", terminalId: "G155" }] };
    expect(store.edit((drawing) => setConnectorEndProtection(drawing, "pinned", terminal))).toBe(true);
    const current = store.doc;
    const table = findTable(current, "t1")!;
    const col = tableColumns(table).termination;
    expect(table.rows.map((row) => cell(row, col))).toEqual(["G155", ""]);
    expect(
      current.wires?.map(({ id, fromTermination, toTermination }) => ({
        id,
        fromTermination,
        toTermination,
      })),
    ).toEqual([
      { id: "red-out", fromTermination: "G155", toTermination: undefined },
      { id: "blue-in", fromTermination: undefined, toTermination: "G155" },
      { id: "different-pin", fromTermination: undefined, toTermination: undefined },
    ]);
    const catalog = catalogOf(current, "terminations")!;
    expect(catalog.rows[entryRow(catalog, "G155")]?.[fieldColumn("terminations", "partNumber")]).toBe(
      "DJ211-4A",
    );
    expect(catalog.rows[entryRow(catalog, "G155")]?.[fieldColumn("terminations", "quantity")]).toBe("1");
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.redo()).toBe(true);
    const reopened = normalizeDoc(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(reopened, "pinned")?.endProtection).toEqual(terminal);
    expect(reopened.wires).toEqual(store.doc.wires);
    expect(check(reopened)).toEqual([]);
  });

  it("reuses a matching catalogue entry, rejects a conflicting article and preserves different manually edited values on removal", () => {
    const doc = harness();
    const catalog = catalogOf(doc, "terminations")!;
    catalog.rows.push(["G155", "a different article"]);
    const terminal: ConnectorEndProtection = { contacts: [{ contactId: "one", terminalId: "G155" }] };
    const before = JSON.stringify(doc);
    expect(canSetConnectorEndProtection(doc, "pinned", terminal)).toBe(false);
    expect(setConnectorEndProtection(doc, "pinned", terminal)).toBe(false);
    expect(JSON.stringify(doc)).toBe(before);
    catalog.rows[entryRow(catalog, "G155")]![1] = "DJ211-4A";
    expect(setConnectorEndProtection(doc, "pinned", terminal)).toBe(true);
    expect(catalog.rows.filter((row) => row[0] === "G155")).toHaveLength(1);
    const table = findTable(doc, "t1")!;
    const column = tableColumns(table).termination!;
    table.rows[0]![column] = "manual";
    doc.wires!.find(({ id }) => id === "red-out")!.fromTermination = "manual";
    expect(setConnectorEndProtection(doc, "pinned", null)).toBe(true);
    expect(table.rows[0]?.[column]).toBe("manual");
    expect(doc.wires!.find(({ id }) => id === "red-out")?.fromTermination).toBe("manual");
    expect(doc.wires!.find(({ id }) => id === "blue-in")?.toTermination).toBeUndefined();
  });

  it("keeps the existing drawing form for an automatically added terminal without an explicit symbol", () => {
    const store = new Store();
    store.load(harness());
    // The sample's first legacy termination has to be cleared before choosing
    // a manually selected connector form.
    expect(
      store.edit((doc) => {
        const table = findTable(doc, "t1")!;
        table.rows[0]![tableColumns(table).termination!] = "";
        findNode(doc, "pinned")!.style = "ring";
      }),
    ).toBe(true);
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, "pinned", {
          contacts: [{ contactId: "one", terminalId: "4573738526" }],
        }),
      ),
    ).toBe(true);
    expect(findNode(store.doc, "pinned")?.style).toBe("ring");
    expect(
      store.edit((doc) => {
        const catalog = catalogOf(doc, "terminations")!;
        (catalog.symbols ??= {})["4573738526"] = "faston";
      }),
    ).toBe(true);
    expect(findNode(store.doc, "pinned")?.style).toBe("faston");
  });

  it("updates source rows for all wires sharing a contact and clears only that wire end", () => {
    const store = new Store();
    store.load({
      nodes: [
        { id: "local", kind: "connector", name: "C1" },
        { id: "far", kind: "connector", name: "C2" },
      ],
      tables: [
        {
          id: "localTable",
          kind: "table",
          node: "local",
          title: "C1",
          head: ["Cavity", "Dest", "Termination"],
          rows: [
            ["1", "C2.A", ""],
            ["1", "C2.B", ""],
            ["2", "", "untouched"],
          ],
        },
        {
          id: "farTable",
          kind: "table",
          node: "far",
          title: "C2",
          head: ["Cavity", "Dest", "Termination"],
          rows: [
            ["A", "C1.1", "far-A"],
            ["B", "C1.1", "far-B"],
          ],
        },
      ],
    });
    const contactId = connectorEndTargets(store.doc, "local").find(({ label }) => label === "1")!.contactId;
    expect(store.doc.wires).toHaveLength(2);
    const selected = (terminalId: string): ConnectorEndProtection => ({
      contacts: [{ contactId, terminalId }],
    });
    expect(store.edit((doc) => setConnectorEndProtection(doc, "local", selected("G155")))).toBe(true);
    expect(store.edit((doc) => setConnectorEndProtection(doc, "local", selected("G156")))).toBe(true);
    const values = (id: string): string[] => {
      const table = findTable(store.doc, id)!;
      return table.rows.map((row) => cell(row, tableColumns(table).termination));
    };
    expect(values("localTable")).toEqual(["G156", "G156", "untouched"]);
    expect(values("farTable")).toEqual(["far-A", "far-B"]);
    expect(
      store.doc.wires?.map((wire) => (wire.from === contactId ? wire.fromTermination : wire.toTermination)),
    ).toEqual(["G156", "G156"]);
    expect(store.edit((doc) => setConnectorEndProtection(doc, "local", null))).toBe(true);
    expect(values("localTable")).toEqual(["", "", "untouched"]);
    expect(values("farTable")).toEqual(["far-A", "far-B"]);
    expect(
      store.doc.wires?.map((wire) => (wire.from === contactId ? wire.fromTermination : wire.toTermination)),
    ).toEqual([undefined, undefined]);
  });

  it("offers explicitly declared legacy W contacts separately while keeping inferred contacts unavailable", () => {
    const store = new Store();
    const head = ["Cavity", "Dest", "Termination"];
    store.load({
      nodes: [
        { id: "local", kind: "connector", name: "E12" },
        { id: "remote1", kind: "connector", name: "E1" },
        { id: "remote2", kind: "connector", name: "E28" },
        { id: "inferred", kind: "connector", name: "E40" },
      ],
      tables: [
        {
          id: "localTable",
          kind: "table",
          node: "local",
          title: "E12",
          head,
          rows: [
            ["W05", "E1.W05", "D5"],
            ["W07", "E28.W07", "D6"],
          ],
        },
        {
          id: "remote1Table",
          kind: "table",
          node: "remote1",
          title: "E1",
          head,
          rows: [["W05", "E12.W05", "D1"]],
        },
        {
          id: "remote2Table",
          kind: "table",
          node: "remote2",
          title: "E28",
          head,
          rows: [["W07", "E12.W07", "D2"]],
        },
        {
          id: "inferredTable",
          kind: "table",
          node: "inferred",
          title: "E40",
          head,
          rows: [["W99", "E12.W99", "D3"]],
        },
      ],
    });

    const localContacts = () => store.doc.contacts?.filter(({ nodeId }) => nodeId === "local") ?? [];
    const before = localContacts().map(({ id, cavity, unconfirmed }) => ({ id, cavity, unconfirmed }));
    expect(before.map(({ cavity }) => cavity)).toEqual(["W05", "W07", "W99"]);
    expect(before.every(({ unconfirmed }) => unconfirmed)).toBe(true);
    const targets = connectorEndTargets(store.doc, "local");
    expect(targets.map(({ label }) => label)).toEqual(["W05", "W07"]);
    expect(targets.map(({ contactId }) => contactId)).toEqual(before.slice(0, 2).map(({ id }) => id));
    expect(
      canSetConnectorEndProtection(store.doc, "local", {
        contacts: [{ contactId: before[2]!.id, terminalId: "G155" }],
      }),
    ).toBe(false);
    const first = targets[0]!;
    const second = targets[1]!;
    expect(first.wires).toHaveLength(1);
    expect(second.wires).toHaveLength(1);
    const wire1 = first.wires[0]!.id;
    const wire2 = second.wires[0]!.id;
    const firstAssignment = { contactId: first.contactId, terminalId: "G155" };
    const secondAssignment = {
      contactId: second.contactId,
      terminalId: "G156",
      heatShrink: { mode: "wires" as const, wireIds: [wire2] },
    };
    expect(
      store.edit((doc) => setConnectorEndProtection(doc, "local", { contacts: [firstAssignment] })),
    ).toBe(true);
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, "local", { contacts: [firstAssignment, secondAssignment] }),
      ),
    ).toBe(true);

    const values = (tableId: string): string[] => {
      const table = findTable(store.doc, tableId)!;
      return table.rows.map((row) => cell(row, tableColumns(table).termination));
    };
    expect(values("localTable")).toEqual(["G155", "G156"]);
    expect(values("remote1Table")).toEqual(["D1"]);
    expect(values("remote2Table")).toEqual(["D2"]);
    const ends = (wireId: string, localId: string): (string | undefined)[] => {
      const wire = store.doc.wires?.find(({ id }) => id === wireId);
      if (!wire) throw new Error("Wire is missing");
      return wire.from === localId
        ? [wire.fromTermination, wire.toTermination]
        : [wire.toTermination, wire.fromTermination];
    };
    expect(ends(wire1, first.contactId)).toEqual(["G155", "D1"]);
    expect(ends(wire2, second.contactId)).toEqual(["G156", "D2"]);
    expect(localContacts().map(({ id, cavity, unconfirmed }) => ({ id, cavity, unconfirmed }))).toEqual(
      before,
    );
    expect(activeConnectorEndProtection(store.doc, findNode(store.doc, "local")!).contacts).toMatchObject([
      { contactId: first.contactId, label: "W05", terminal: { id: "G155" } },
      {
        contactId: second.contactId,
        label: "W07",
        terminal: { id: "G156" },
        heatShrink: secondAssignment.heatShrink,
      },
    ]);
    expect(check(store.doc)).toEqual([]);
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(store.doc)));
    expect(connectorEndTargets(reopened.doc, "local")).toEqual(connectorEndTargets(store.doc, "local"));
    expect(reopened.doc.contacts?.filter(({ nodeId }) => nodeId === "local")).toEqual(localContacts());
    expect(findNode(reopened.doc, "local")?.endProtection).toEqual({
      contacts: [firstAssignment, secondAssignment],
    });
  });

  it("allows matching female 6.3-mm terminals only for the actual bundled relay housing", () => {
    const store = new Store();
    store.load(harness());
    const relay = builtInConnectorTypes.find(({ id }) => id === "f57-830-065")!;
    expect(relay).toBeDefined();
    const placed = (): ReturnType<typeof placeTypedConnector> =>
      placeTypedConnector(store.doc, (key) => key, relay, { x: 0, y: 0 }, { x: 300, y: 300 });
    let nodeId = "";
    let tableId = "";
    expect(
      store.edit(() => {
        const { node, table } = placed();
        nodeId = node.id;
        tableId = table.id;
      }),
    ).toBe(true);
    const doc = store.doc;
    const node = findNode(doc, nodeId)!;
    expect(connectorEndTerminalChoices(doc, node.id).map(({ id }) => id)).toEqual([
      "1/02497-06",
      "1/02505-02",
      "1/20608",
    ]);
    const contact = doc.contacts?.find((contact) => contact.tableId === tableId);
    if (!contact) throw new Error("Relay contact is missing");
    expect(
      canSetConnectorEndProtection(doc, node.id, {
        contacts: [{ contactId: contact.id, terminalId: "G155" }],
      }),
    ).toBe(false);
    expect(
      setConnectorEndProtection(doc, node.id, {
        contacts: [{ contactId: contact.id, terminalId: "1/02505-02" }],
      }),
    ).toBe(true);
    expect(activeConnectorEndProtection(doc, node).contacts[0]?.terminal?.id).toBe("1/02505-02");
    const snapshot = doc.connectorTypes?.find(({ id }) => id === relay.id);
    if (!snapshot) throw new Error("Relay snapshot is missing");
    snapshot.wireSide.contacts[0]!.x += 1;
    expect(connectorEndTerminalChoices(doc, node.id)).toEqual([]);
  });

  it("inherits both previously selected terminal designations when a new physical wire is created", () => {
    const store = new Store();
    store.load({
      nodes: [
        { id: "a", kind: "connector", name: "A" },
        { id: "b", kind: "connector", name: "B" },
      ],
      tables: [
        {
          id: "ta",
          kind: "table",
          node: "a",
          title: "A",
          head: ["Cavity", "Dest", "Termination"],
          rows: [["1", "", ""]],
        },
        {
          id: "tb",
          kind: "table",
          node: "b",
          title: "B",
          head: ["Cavity", "Dest", "Termination"],
          rows: [["2", "", ""]],
        },
      ],
    });
    const a = connectorEndTargets(store.doc, "a")[0]!.contactId;
    const b = connectorEndTargets(store.doc, "b")[0]!.contactId;
    const select = (nodeId: string, contactId: string, terminalId: string) =>
      store.edit((doc) => setConnectorEndProtection(doc, nodeId, { contacts: [{ contactId, terminalId }] }));
    expect(select("a", a, "G155")).toBe(true);
    expect(select("b", b, "G156")).toBe(true);
    const before = JSON.stringify(store.doc);
    const fields = { from: a, to: b, label: "W1", color: "red", section: "1.5", func: "" };
    expect(store.edit((doc) => createPhysicalWire(doc, fields))).toBe(true);
    expect(store.doc.wires?.[0]).toMatchObject({
      from: a,
      to: b,
      fromTermination: "G155",
      toTermination: "G156",
    });
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.redo()).toBe(true);
    expect(select("a", a, "G156")).toBe(true);
    expect(select("b", b, "G155")).toBe(true);
    expect(store.doc.wires?.[0]).toMatchObject({
      from: a,
      to: b,
      fromTermination: "G156",
      toTermination: "G155",
    });
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(store.doc)));
    expect(reopened.doc.wires).toEqual(store.doc.wires);
    expect(
      store.edit((doc) =>
        createPhysicalWire(doc, {
          ...fields,
          label: "W2",
          fromTermination: "manual",
          toTermination: undefined,
        }),
      ),
    ).toBe(true);
    const manual = store.doc.wires?.find(({ label }) => label === "W2");
    expect(manual?.fromTermination).toBe("manual");
    expect(manual?.toTermination).toBeUndefined();
    expect(store.doc.wires?.find(({ label }) => label === "W1")).toMatchObject({
      fromTermination: "G156",
      toTermination: "G155",
    });
  });

  it("inherits preselected relay and bare-end terminals even where no projection row exists", () => {
    const store = new Store();
    store.load({
      nodes: [{ id: "bare", kind: "connector", name: "A" }],
      contacts: [{ id: "bare-contact", owner: "A", cavity: "", nodeId: "bare" }],
      wires: [],
    });
    const relay = builtInConnectorTypes.find(({ id }) => id === "f57-830-065");
    if (!relay) throw new Error("Relay descriptor is missing");
    let nodeId = "";
    expect(
      store.edit((doc) => {
        const { node } = placeTypedConnector(doc, (key) => key, relay, { x: 0, y: 0 }, { x: 300, y: 300 });
        nodeId = node.id;
      }),
    ).toBe(true);
    const relayContact = connectorEndTargets(store.doc, nodeId)[0];
    if (!relayContact) throw new Error("Relay contact is missing");
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, "bare", { contacts: [{ contactId: "", terminalId: "G155" }] }),
      ),
    ).toBe(true);
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, nodeId, {
          contacts: [{ contactId: relayContact.contactId, terminalId: "1/02497-06" }],
        }),
      ),
    ).toBe(true);
    expect(
      store.edit((doc) =>
        createPhysicalWire(doc, {
          from: relayContact.contactId,
          to: "bare-contact",
          label: "W1",
          color: "red",
          section: "1.5",
          func: "",
        }),
      ),
    ).toBe(true);
    const wire = store.doc.wires?.[0];
    expect(wire).toMatchObject({ fromTermination: "1/02497-06", toTermination: "G155" });
    expect(wire?.sources).toHaveLength(1);
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(store.doc)));
    expect(reopened.doc.wires).toEqual(store.doc.wires);
  });

  it("round-trips an unknown part and contact, without allowing new invalid protection", () => {
    const doc = harness();
    findNode(doc, "pinned")!.endProtection = {
      bootId: "unlisted-boot",
      contacts: [{ contactId: "old-pin", terminalId: "unlisted-terminal" }],
    };
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(findNode(reopened, "pinned")?.endProtection).toEqual(findNode(doc, "pinned")?.endProtection);
    expect(check(reopened).map(({ message }) => message)).toEqual([
      "connectorEnd.checkPart",
      "connectorEnd.checkContact",
    ]);
    expect(setConnectorEndProtection(reopened, "pinned", { ...bare, contacts: [] })).toBe(true);
    expect(
      setConnectorEndProtection(reopened, "pinned", {
        contacts: [{ contactId: "one", terminalId: "G155", insulatorId: "G156-insulator" }],
      }),
    ).toBe(false);
    expect(
      setConnectorEndProtection(reopened, "pinned", {
        contacts: [{ contactId: "one", heatShrink: { mode: "wires", wireIds: [] } }],
      }),
    ).toBe(false);
    expect(setConnectorEndProtection(reopened, "pinned", null)).toBe(true);
    expect(check(reopened)).toEqual([]);
  });

  it("copies boots and bare parts independently without carrying contacts or wires from the original end", () => {
    const doc = harness();
    setConnectorEndProtection(doc, "bare", bare);
    setConnectorEndProtection(doc, "pinned", {
      bootId: "RTI-102M",
      contacts: [
        { contactId: "one", terminalId: "G156", heatShrink: { mode: "wires", wireIds: ["red-out"] } },
      ],
    });
    const selection = [
      { type: "node", id: "bare" },
      { type: "node", id: "pinned" },
    ] as const;
    const clip = copySelection(doc, [...selection]);
    const pasted = pasteClipping(doc, clip, { x: 400, y: 200 }, false);
    const protectedCopies = pasted.map(({ id }) => findNode(doc, id)?.endProtection);
    expect(protectedCopies).toContainEqual(bare);
    expect(protectedCopies).toContainEqual({ bootId: "RTI-102M", contacts: [] });
    const copiedBare = protectedCopies.find((entry) => entry?.bootId === bare.bootId)!;
    expect(copiedBare.contacts).not.toBe(findNode(doc, "bare")?.endProtection?.contacts);
    copiedBare.contacts[0]!.terminalId = "G156";
    expect(findNode(doc, "bare")?.endProtection).toEqual(bare);
    expect(clip.nodes.find(({ id }) => id === "bare")?.endProtection).toEqual(bare);
  });

  it("blocks merging two equipped ends and retains the single remaining assignment for repair", () => {
    const doc = harness();
    setConnectorEndProtection(doc, "bare", bare);
    setConnectorEndProtection(doc, "pinned", { bootId: "RTI-102M", contacts: [] });
    const ids = ["pinned", "bare"];
    const before = JSON.stringify(doc);
    expect(hasConnectorEndMergeConflict(doc, ids, "pinned")).toBe(true);
    expect(mergeNodes(doc, ids, "pinned")).toBe(0);
    expect(JSON.stringify(doc)).toBe(before);
    setConnectorEndProtection(doc, "pinned", null);
    expect(mergeNodes(doc, ids, "pinned")).toBe(1);
    expect(findNode(doc, "pinned")?.endProtection).toEqual(bare);
    expect(check(doc).map(({ message }) => message)).toEqual(["connectorEnd.checkContact"]);
  });
});
