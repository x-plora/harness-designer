import { describe, expect, it } from "vitest";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { catalogOf, componentTerminalName, fieldColumn, legacyHousingChoices } from "@/core/catalog";
import {
  activeConnectorEndProtection,
  canSetConnectorEndProtection,
  connectorEndCanAssignTerminal,
  connectorEndCanCreateTerminal,
  connectorEndHasSharedGroup,
  connectorEndTerminalChoices,
  connectorEndProtectionProblems,
  connectorEndRangeWarning,
  connectorEndTargets,
  hasConnectorEndMergeConflict,
  mergeConnectorEndGroups,
  removeMissingConnectorEndGroupMember,
  setConnectorEndProtection,
  splitEmptyConnectorEndGroupMember,
  splitConnectorEndGroup,
} from "@/core/connector-end-protection";
import {
  assignCatalogueConnector,
  assignTypedConnector,
  connectorTypeChoices,
  placeTypedConnector,
  stripConnectorComponents,
} from "@/core/connector-types";
import { findNode, findTable, mergeNodes, normalizeDoc, tableColumns } from "@/core/doc";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { Store } from "@/core/store";
import type { ConnectorEndProtection, HarnessDoc } from "@/core/types";
import { validateDoc } from "@/core/validate";
import { serializeDoc } from "@/io/file";
import { t } from "@/i18n";
import { createPhysicalWire, removePhysicalWire } from "@/core/wire-edit";
import { linkCavityTable } from "@/core/rewire";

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
  it("keeps legacy W-labelled contacts available for their assigned terminals through save and edit", () => {
    const store = new Store();
    store.load({
      version: 1,
      nodes: [
        { id: "e12", kind: "connector", name: "E12" },
        { id: "e1", kind: "connector", name: "E1" },
        { id: "e28", kind: "connector", name: "E28" },
      ],
      tables: [
        {
          id: "t12",
          kind: "table",
          node: "e12",
          title: "E12",
          head: ["Cavity", "Color", "Section:mm2", "Termination", "Dest", "PIN"],
          rows: [
            ["W05", "Red/Blue", "1.5", "4573738536", "E1", "W05"],
            ["W07", "Red", "4", "4573738529", "E28", "W07"],
          ],
        },
      ],
    });
    const w05 = store.doc.contacts!.find(({ nodeId, cavity }) => nodeId === "e12" && cavity === "W05")!;
    const w07 = store.doc.contacts!.find(({ nodeId, cavity }) => nodeId === "e12" && cavity === "W07")!;
    const foreign = store.doc.contacts!.find(({ nodeId }) => nodeId === "e1")!;
    expect([w05.unconfirmed, w07.unconfirmed, foreign.unconfirmed]).toEqual([true, true, true]);
    const original: ConnectorEndProtection = {
      contacts: [
        { contactId: w05.id, terminalId: "4573738536" },
        { contactId: w07.id, terminalId: "4573738529" },
      ],
    };
    expect(findNode(store.doc, "e12")?.endProtection).toEqual(original);
    expect(connectorEndTargets(store.doc, "e12")).toMatchObject([
      {
        contactId: w05.id,
        label: "W05",
        wires: [expect.objectContaining({ label: "W05", destination: "E1.W05" })],
      },
      {
        contactId: w07.id,
        label: "W07",
        wires: [expect.objectContaining({ label: "W07", destination: "E28.W07" })],
      },
    ]);
    expect(
      canSetConnectorEndProtection(store.doc, "e12", {
        contacts: [...original.contacts, { contactId: foreign.id, terminalId: "G155" }],
      }),
    ).toBe(false);
    // The remote W05 was inferred from E12's row. It has no declaration of its own.
    expect(connectorEndTargets(store.doc, "e1").map(({ contactId }) => contactId)).not.toContain(foreign.id);
    expect(
      canSetConnectorEndProtection(store.doc, "e1", {
        contacts: [{ contactId: foreign.id, terminalId: "G155" }],
      }),
    ).toBe(false);
    expect(check(store.doc)).toEqual([]);
    expect(
      activeConnectorEndProtection(store.doc, findNode(store.doc, "e12")!).contacts.map(
        ({ contactId, label, terminal }) => ({ contactId, label, terminalId: terminal?.id }),
      ),
    ).toEqual([
      { contactId: w05.id, label: "W05", terminalId: "4573738536" },
      { contactId: w07.id, label: "W07", terminalId: "4573738529" },
    ]);
    expect(buildProtectionSpecification(store.doc).filter(({ kind }) => kind === "terminal")).toEqual([
      expect.objectContaining({ productId: "4573738529", quantity: 1, statuses: [] }),
      expect.objectContaining({ productId: "4573738536", quantity: 1, statuses: [] }),
    ]);

    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(store.doc, "e12")?.endProtection).toEqual(original);
    const edited: ConnectorEndProtection = {
      contacts: [{ contactId: w05.id, terminalId: "G155" }, original.contacts[1]!],
    };
    expect(store.edit((doc) => setConnectorEndProtection(doc, "e12", edited))).toBe(true);
    expect(findNode(store.doc, "e12")?.endProtection).toEqual(edited);
    expect(store.undo()).toBe(true);
    expect(findNode(store.doc, "e12")?.endProtection).toEqual(original);
    expect(store.redo()).toBe(true);

    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(store.doc.contacts!.filter(({ nodeId }) => nodeId === "e12")).toEqual([w05, w07]);
    expect(findNode(store.doc, "e12")?.endProtection).toEqual(edited);
    expect(check(store.doc)).toEqual([]);
    expect(buildProtectionSpecification(store.doc).filter(({ kind }) => kind === "terminal")).toEqual([
      expect.objectContaining({ productId: "4573738529", quantity: 1, statuses: [] }),
      expect.objectContaining({ productId: "G155", quantity: 1, statuses: [] }),
    ]);

    // A previous editor may already have saved protection on the inferred contact.
    const historical = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    const assignment = { contacts: [{ contactId: foreign.id, terminalId: "G155" }] };
    findNode(historical, "e1")!.endProtection = assignment;
    store.load(historical);
    expect(connectorEndTargets(store.doc, "e1").map(({ contactId }) => contactId)).toContain(foreign.id);
    expect(activeConnectorEndProtection(store.doc, findNode(store.doc, "e1")!).contacts).toMatchObject([
      { contactId: foreign.id, label: "W05", terminal: { id: "G155" } },
    ]);
    expect(check(store.doc)).toEqual([]);
    expect(
      buildProtectionSpecification(store.doc).find(({ productId }) => productId === "G155")?.quantity,
    ).toBe(2);
    expect(store.edit((doc) => setConnectorEndProtection(doc, "e1", null))).toBe(true);
    expect(connectorEndTargets(store.doc, "e1").map(({ contactId }) => contactId)).not.toContain(foreign.id);
    expect(store.undo()).toBe(true);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(store.doc, "e1")?.endProtection).toEqual(assignment);
    expect(store.doc.contacts!.find(({ id }) => id === foreign.id)?.unconfirmed).toBe(true);

    const clip = copySelection(store.doc, [
      { type: "node", id: "e12" },
      { type: "table", id: "t12" },
      { type: "node", id: "e1" },
    ]);
    expect(clip.contacts?.map(({ id }) => id).sort()).toEqual([w05.id, w07.id].sort());
    expect(clip.components?.map(({ id }) => id)).toEqual(expect.arrayContaining(["G155", "4573738529"]));
    const copied = new Store();
    expect(copied.edit((doc) => pasteClipping(doc, clip, { x: 100, y: 100 }, false))).toBe(true);
    const copiedNode = copied.doc.nodes.find((node) => node.endProtection?.contacts.length === 2)!;
    expect(
      activeConnectorEndProtection(copied.doc, copiedNode).contacts.map(({ label, terminal }) => [
        label,
        terminal?.id,
      ]),
    ).toEqual([
      ["W05", "G155"],
      ["W07", "4573738529"],
    ]);
    const copiedContacts = copied.doc.contacts!.filter(({ nodeId }) => nodeId === copiedNode.id);
    expect(copiedContacts).toHaveLength(2);
    for (const original of [w05, w07]) {
      const contact = copiedContacts.find(({ cavity }) => cavity === original.cavity);
      expect(contact?.id).toBeDefined();
      expect(contact?.id).not.toBe(original.id);
      expect(contact?.unconfirmed).toBe(true);
    }
    expect(copied.doc.nodes.filter((node) => node.endProtection)).toHaveLength(1);
  });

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
    expect(connectorEndTargets(store.doc, "bare")).toMatchObject([{ contactId: "", label: "", wires: [] }]);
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
    expect(connectorEndTargets(store.doc, "bare")).toMatchObject([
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
    expect(connectorEndTargets(doc, "pinned")).toMatchObject([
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

  it("uses the same terminal assignment for bare and housed contacts and derives their report", () => {
    const store = new Store();
    store.load(harness());
    const old = store.doc.components?.find(
      (part) => part.type === "terminal" && componentTerminalName(store.doc, part.id) === "old tab",
    );
    expect(old).toBeDefined();
    expect(findNode(store.doc, "pinned")?.endProtection?.contacts).toContainEqual({
      contactId: "one",
      terminalId: old?.id,
    });
    const terminal: ConnectorEndProtection = {
      contacts: [{ contactId: "one", terminalId: "G156", insulatorId: "G156-insulator" }],
    };
    expect(connectorEndCanAssignTerminal(store.doc, "pinned")).toBe(true);
    expect(store.edit((doc) => setConnectorEndProtection(doc, "pinned", terminal))).toBe(true);
    const type = connectorTypeChoices(store.doc).find((part) => part.id === "iso1724-7p-plug")!;
    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            "C1",
            type,
            new Map([
              ["1", "1"],
              ["2", "2"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(findTable(store.doc, "t1")?.connectorTypeId).toBe(type.id);
    expect(connectorEndCanAssignTerminal(store.doc, "pinned")).toBe(true);
    expect(check(store.doc)).toEqual([]);
    expect(findNode(store.doc, "pinned")?.endProtection).toEqual(terminal);
    const replacement: ConnectorEndProtection = {
      contacts: [
        {
          contactId: "one",
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "terminal" },
        },
      ],
    };
    expect(store.edit((doc) => setConnectorEndProtection(doc, "pinned", replacement))).toBe(true);
    const doc = store.doc;
    expect(check(doc)).toEqual([]);
    const name = componentTerminalName(doc, "G155");
    const termination = catalogOf(doc, "terminations");
    expect(termination?.rows).toHaveLength(1);
    expect(termination?.rows[0]?.[0]).toBe(name);
    expect(termination?.rows[0]?.slice(4)).toEqual(["1", "C1"]);
    const table = findTable(doc, "t1")!;
    expect(table.rows.find((row) => row[0] === "1")?.[tableColumns(table).termination!]).toBe(name);
    expect(doc.components?.some((part) => part.id === old?.id)).toBe(true);
    expect(buildProtectionSpecification(doc).find((row) => row.productId === "G155")?.quantity).toBe(1);
    expect(store.undo()).toBe(true);
    expect(findNode(store.doc, "pinned")?.endProtection).toEqual(terminal);
    expect(store.redo()).toBe(true);
    expect(findNode(store.doc, "pinned")?.endProtection).toEqual(replacement);
    const reportId = catalogOf(store.doc, "terminations")!.id;
    expect(
      store.edit((doc) => {
        doc.tables = doc.tables.filter((table) => table.id !== reportId);
      }),
    ).toBe(true);
    expect(catalogOf(store.doc, "terminations")).toBeUndefined();
    expect(findNode(store.doc, "pinned")?.endProtection).toEqual(replacement);
    expect(buildProtectionSpecification(store.doc).find((row) => row.productId === "G155")?.quantity).toBe(1);
    expect(store.undo()).toBe(true);
    expect(catalogOf(store.doc, "terminations")?.rows[0]?.slice(4)).toEqual(["1", "C1"]);
  });

  it.each([
    ["dc-sm-4p-latch", "SYM-001T-P0.6(N)", "SHF-001T-0.8BS"],
    ["dc-sm-4p-panel", "SHF-001T-0.8BS", "SYM-001T-P0.6(N)"],
  ])("restricts all four cavities of %s to its confirmed JST terminal", (typeId, terminalId, otherId) => {
    const store = new Store();
    expect(
      store.edit((doc) =>
        placeTypedConnector(
          doc,
          t,
          connectorTypeChoices(doc).find(({ id }) => id === typeId)!,
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ),
      ),
    ).toBe(true);
    const nodeId = store.doc.nodes[0]!.id;
    const targets = connectorEndTargets(store.doc, nodeId);
    expect(targets.map(({ label }) => label)).toEqual(["1", "2", "3", "4"]);
    for (const { contactId } of targets) {
      expect(connectorEndTerminalChoices(store.doc, nodeId, contactId).map(({ id }) => id)).toEqual([
        terminalId,
      ]);
      expect(connectorEndCanCreateTerminal(store.doc, nodeId, contactId)).toBe(false);
      expect(
        canSetConnectorEndProtection(store.doc, nodeId, {
          contacts: [{ contactId, terminalId: otherId }],
        }),
      ).toBe(false);
    }
    const assignment = { contacts: targets.map(({ contactId }) => ({ contactId, terminalId })) };
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, assignment))).toBe(true);
    expect(findNode(store.doc, nodeId)?.endProtection).toEqual(assignment);
    expect(check(store.doc)).toEqual([]);
  });

  it("restricts both Bosch sockets to the confirmed terminal and synchronizes their wire ends", () => {
    const store = new Store();
    const place = (id: string, x: number) =>
      store.edit((doc) =>
        placeTypedConnector(
          doc,
          t,
          connectorTypeChoices(doc).find((type) => type.id === id)!,
          { x, y: 0 },
          { x, y: 0 },
        ),
      );
    expect(place("bosch-3334485008", 0)).toBe(true);
    expect(place("bosch-3334485008-diode", 100)).toBe(true);
    const [relay, peer] = store.doc.nodes;
    const nodeId = relay!.id;
    const contactId = connectorEndTargets(store.doc, nodeId).find(({ label }) => label === "30")!.contactId;
    expect(
      connectorEndTerminalChoices(store.doc, nodeId)
        .map(({ id }) => id)
        .sort(),
    ).toEqual(["1/02505-02"]);
    expect(connectorEndCanCreateTerminal(store.doc, nodeId)).toBe(false);
    expect(connectorEndCanCreateTerminal(store.doc, peer!.id)).toBe(false);
    expect(connectorEndTerminalChoices(store.doc, peer!.id).map(({ id }) => id)).toEqual(["1/02505-02"]);
    const assignment = (terminalId: string): ConnectorEndProtection => ({
      contacts: [
        {
          contactId,
          terminalId,
          heatShrink: { mode: "terminal", productId: "heat-shrink-adhesive-black-4-1" },
        },
      ],
    });
    const before = store.snapshot();
    for (const id of ["G155", "G156", "4573738526", "1/02497-06", "1/20608"]) {
      expect(setConnectorEndProtection(store.doc, nodeId, assignment(id))).toBe(false);
      expect(store.snapshot()).toEqual(before);
    }

    const compatible = "1/02505-02";
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, assignment(compatible)))).toBe(true);
    const peerContact = connectorEndTargets(store.doc, peer!.id)[0]!.contactId;
    expect(
      store.edit((doc) =>
        createPhysicalWire(doc, {
          from: contactId,
          to: peerContact,
          label: "W1",
          color: "Red",
          section: "1",
          func: "",
        }),
      ),
    ).toBe(true);
    const terminalName = componentTerminalName(store.doc, compatible);
    expect(store.doc.wires?.[0]?.fromTermination).toBe(terminalName);
    const table = store.doc.tables.find(({ node }) => node === nodeId)!;
    expect(table.rows.find((row) => row[0] === "30")?.[tableColumns(table).termination!]).toBe(terminalName);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, null))).toBe(true);
    expect(store.doc.wires?.[0]?.fromTermination ?? "").toBe("");
    expect(store.undo()).toBe(true);
    expect(store.doc.wires?.[0]?.fromTermination).toBe(terminalName);
    expect(store.redo()).toBe(true);
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, assignment(compatible)))).toBe(true);

    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(store.doc, nodeId)?.endProtection).toEqual(assignment(compatible));
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(buildProtectionSpecification(store.doc)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: compatible, quantity: 1, statuses: [] }),
        expect.objectContaining({
          heatShrinkProductId: "heat-shrink-adhesive-black-4-1",
          quantity: 1,
          statuses: [],
        }),
      ]),
    );
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, null))).toBe(true);
    expect(store.doc.wires?.[0]?.fromTermination ?? "").toBe("");
  });

  it("uses a cavity override, a housing-wide rule and free selection for unconfirmed positions", () => {
    const store = new Store();
    const typeId = "bosch-3334485008";
    expect(
      store.edit((doc) =>
        placeTypedConnector(
          doc,
          t,
          connectorTypeChoices(doc).find(({ id }) => id === typeId)!,
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ),
      ),
    ).toBe(true);
    const nodeId = store.doc.nodes[0]!.id;
    const id = (pin: string) =>
      connectorEndTargets(store.doc, nodeId).find(({ label }) => label === pin)!.contactId;
    const choices = (pin?: string) =>
      connectorEndTerminalChoices(store.doc, nodeId, pin === undefined ? undefined : id(pin)).map(
        ({ id }) => id,
      );
    const assignment: ConnectorEndProtection = {
      contacts: [
        { contactId: id("30"), terminalId: "G155" },
        { contactId: id("85"), terminalId: "1/02505-02" },
      ],
    };

    // Fixture for a mixed housing. The declared cavity rule overrides the general one.
    const input = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    const component = input.components!.find(({ id }) => id === typeId)!;
    const properties = component.properties as Record<string, unknown>;
    properties.compatibleTerminalIdsByPin = { "30": ["G155"] };
    properties.terminalSelection = { kind: "female", widthMm: 6.3 };
    store.load(input);
    expect(choices("30")).toEqual(["G155"]);
    expect(choices("85")).toEqual(["1/02505-02"]);
    expect(choices()).toEqual(["1/02505-02"]);
    expect(connectorEndCanCreateTerminal(store.doc, nodeId, id("30"))).toBe(false);
    expect(connectorEndCanCreateTerminal(store.doc, nodeId, id("85"))).toBe(false);
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, assignment))).toBe(true);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(
      setConnectorEndProtection(store.doc, nodeId, {
        contacts: [{ contactId: id("30"), terminalId: "1/02505-02" }],
      }),
    ).toBe(false);

    // A changed housing keeps assignments with diagnostic and excludes the incompatible one from derived counts.
    const targetType = connectorTypeChoices(store.doc).find(({ id }) => id === "bosch-3334485008-diode")!;
    expect(
      store.edit((doc) =>
        assignTypedConnector(
          doc,
          t,
          doc.nodes[0]!.name,
          targetType,
          new Map(targetType.pins.map((pin) => [pin, pin])),
        ),
      ),
    ).toBe(true);
    expect(findNode(store.doc, nodeId)?.endProtection).toEqual(assignment);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([
      { code: "checkHousing", nodeId, params: { contact: "30", part: "G155" } },
    ]);
    expect(canSetConnectorEndProtection(store.doc, nodeId, assignment)).toBe(true);
    expect(
      activeConnectorEndProtection(store.doc, findNode(store.doc, nodeId)!).contacts.map(
        ({ contactId, label, terminal }) => ({ contactId, label, terminalId: terminal?.id }),
      ),
    ).toEqual([
      { contactId: id("30"), label: "30", terminalId: undefined },
      { contactId: id("85"), label: "85", terminalId: "1/02505-02" },
    ]);
    expect(buildProtectionSpecification(store.doc)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: "G155", quantity: 0, statuses: ["staleAssignment"] }),
        expect.objectContaining({ productId: "1/02505-02", quantity: 1, statuses: [] }),
      ]),
    );
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(store.doc, nodeId)?.endProtection).toEqual(assignment);
    expect(connectorEndProtectionProblems(store.doc)).toHaveLength(1);

    // An explicitly known position can coexist with positions without a confirmed rule.
    const partial = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    const partialProperties = partial.components!.find(({ id }) => id === targetType.id)!
      .properties as Record<string, unknown>;
    delete partialProperties.compatibleTerminalIds;
    partialProperties.compatibleTerminalIdsByPin = { "30": ["G155"], "85": ["not-installed"] };
    store.load(partial);
    expect(choices("30")).toEqual(["G155"]);
    expect(choices("85")).toEqual([]);
    expect(connectorEndCanCreateTerminal(store.doc, nodeId, id("85"))).toBe(false);
    expect(choices("86")).toEqual(choices());
    expect(choices("86")).toContain("G155");
    expect(connectorEndCanCreateTerminal(store.doc, nodeId, id("86"))).toBe(true);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([
      { code: "checkHousing", nodeId, params: { contact: "85", part: "1/02505-02" } },
    ]);
  });

  it("uses the Aptiv 33504115 cavity-specific terminal families", () => {
    const store = new Store();
    const typeId = "aptiv-33504115-black";
    expect(
      store.edit((doc) =>
        placeTypedConnector(
          doc,
          t,
          connectorTypeChoices(doc).find(({ id }) => id === typeId)!,
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ),
      ),
    ).toBe(true);
    const nodeId = store.doc.nodes[0]!.id;
    const id = (pin: string) =>
      connectorEndTargets(store.doc, nodeId).find(({ label }) => label === pin)!.contactId;
    for (const [pin, terminalIds] of [
      ["1C", ["10781041", "15522621", "10726549"]],
      ["8C", ["10781041", "15522621", "10726549"]],
      ["2C", ["10863984", "10865152", "10863985"]],
    ] as const) {
      expect(
        connectorEndTerminalChoices(store.doc, nodeId, id(pin))
          .map(({ id }) => id)
          .sort(),
      ).toEqual([...terminalIds].sort());
      expect(connectorEndCanCreateTerminal(store.doc, nodeId, id(pin))).toBe(false);
    }
    const assignment: ConnectorEndProtection = {
      contacts: [
        { contactId: id("1C"), terminalId: "10781041" },
        { contactId: id("8C"), terminalId: "15522621" },
        { contactId: id("2C"), terminalId: "10863984" },
      ],
    };
    const incompatible: ConnectorEndProtection = {
      contacts: [{ contactId: id("2C"), terminalId: "10781041" }],
    };
    expect(setConnectorEndProtection(store.doc, nodeId, incompatible)).toBe(false);
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, assignment))).toBe(true);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(store.doc, nodeId)?.endProtection).toEqual(assignment);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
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

describe("shared physical terminations", () => {
  const ringPart = "4573738529";
  const otherRing = "4573738536";
  const shrinkPart = "heat-shrink-adhesive-black-4-1";

  function ringStore(): Store {
    const store = new Store();
    store.load({
      nodes: ["E28", "E32", "C2", "Spare"].map((name) => ({ id: name, name, kind: "connector" })),
      tables: [
        { id: "terminations", kind: "terminations", head: ["Name", "Part number"], rows: [] },
        {
          id: "t28",
          kind: "table",
          node: "E28",
          title: "E28",
          head: ["Cavity", "Wire", "Color", "Section:mm2", "Termination", "Dest", "PIN"],
          rows: [
            ["W01", "W01", "Red", "1", ringPart, "C2", "1C"],
            ["W07", "W07", "Black", "1", ringPart, "C2", "2C"],
            ["W21", "W21", "Blue", "1", ringPart, "C2", "1C"],
          ],
        },
        {
          id: "t32",
          kind: "table",
          node: "E32",
          title: "E32",
          head: ["Cavity", "Wire", "Color", "Section:mm2", "Termination", "Dest", "PIN"],
          rows: [
            ["W27", "W27", "Red", "1.5", otherRing, "C2", "8C"],
            ["W28", "W28", "Black", "1.5", ringPart, "C2", "8C"],
          ],
        },
        {
          id: "t2",
          kind: "table",
          node: "C2",
          title: "C2",
          connectorTypeId: "aptiv-33504115-black",
          head: ["Cavity", "Wire", "Color", "Section:mm2", "Termination", "Dest", "PIN"],
          rows: [
            ["1C", "W01", "Red", "1", "", "E28", "W01"],
            ["1C", "W21", "Blue", "1", "", "E28", "W21"],
            ["2C", "W07", "Black", "1", "", "E28", "W07"],
            ["8C", "W27", "Red", "1.5", "", "E32", "W27"],
            ["8C", "W28", "Black", "1.5", "", "E32", "W28"],
          ],
        },
      ],
    });
    return store;
  }

  it("keeps independent legacy W labels, persists a shared ring and warns about its combined section", () => {
    const store = ringStore();
    const e28 = () => findNode(store.doc, "E28")!;
    const targets = connectorEndTargets(store.doc, "E28");
    expect(targets.map(({ label, explicit }) => [label, explicit])).toEqual([
      ["W01", false],
      ["W07", false],
      ["W21", false],
    ]);
    const [active, independent, other] = targets;
    const contactIds = store.doc.contacts!.map(({ id }) => id);
    const wires = structuredClone(store.doc.wires);
    const before = structuredClone(e28().endProtection!);
    before.contacts[0]!.heatShrink = { mode: "terminal", productId: shrinkPart };
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", before))).toBe(true);
    const draft = mergeConnectorEndGroups(store.doc, "E28", before, active!.contactId, other!.contactId)!;
    const groupId = draft.groups![0]!.id;
    expect(draft.groups).toEqual([{ id: groupId, contactIds: [active!.contactId, other!.contactId] }]);
    expect(e28().endProtection).toEqual(before); // Editing or cancelling a draft leaves the document intact.
    expect(canSetConnectorEndProtection(store.doc, "E28", draft)).toBe(true);
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", draft))).toBe(true);
    const shared = connectorEndTargets(store.doc, "E28").find(({ contactId }) => contactId === groupId)!;
    expect(shared.wires.map(({ label }) => label)).toEqual(["W01", "W21"]);
    expect(shared.assignment).toMatchObject({
      terminalId: ringPart,
      heatShrink: { mode: "terminal", productId: shrinkPart },
    });
    expect(connectorEndRangeWarning(store.doc, shared)).toMatchObject({ area: 2, max: 1.5 });
    expect(connectorEndProtectionProblems(store.doc)).toContainEqual(
      expect.objectContaining({ code: "checkSection", nodeId: "E28" }),
    );
    expect(store.doc.contacts!.map(({ id }) => id)).toEqual(contactIds);
    expect(store.doc.wires).toEqual(wires);
    expect(activeConnectorEndProtection(store.doc, e28()).contacts.map(({ contactId }) => contactId)).toEqual(
      [independent!.contactId, groupId],
    );
    expect(
      catalogOf(store.doc, "terminations")!.rows.find((row) => row.includes(ringPart))?.[
        fieldColumn("terminations", "quantity")
      ],
    ).toBe("3");
    expect(store.undo()).toBe(true);
    expect(e28().endProtection).toEqual(before);
    expect(store.redo()).toBe(true);
    expect(e28().endProtection).toEqual(draft);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(e28().endProtection).toEqual(draft);
    const split = splitConnectorEndGroup(store.doc, "E28", draft, groupId, shared.wires[0]!.id)!;
    expect(split.groups).toEqual([{ id: groupId, contactIds: [other!.contactId] }]);
    expect(split.contacts).toEqual(
      expect.arrayContaining([
        { contactId: groupId, terminalId: ringPart, heatShrink: { mode: "terminal", productId: shrinkPart } },
        {
          contactId: active!.contactId,
          terminalId: ringPart,
          heatShrink: { mode: "terminal", productId: shrinkPart },
        },
      ]),
    );
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", split))).toBe(true);
    expect(check(store.doc)).toEqual([]);
  });

  it("retains the active assignment and per-wire shrink selection through grouping and splitting", () => {
    const store = ringStore();
    const [active, other] = connectorEndTargets(store.doc, "E32");
    const protection: ConnectorEndProtection = {
      contacts: [
        {
          contactId: active!.contactId,
          terminalId: otherRing,
          heatShrink: { mode: "wires", productId: shrinkPart, wireIds: [active!.wires[0]!.id] },
        },
        {
          contactId: other!.contactId,
          terminalId: ringPart,
          heatShrink: { mode: "wires", productId: shrinkPart, wireIds: [other!.wires[0]!.id] },
        },
      ],
    };
    const merged = mergeConnectorEndGroups(
      store.doc,
      "E32",
      protection,
      active!.contactId,
      other!.contactId,
    )!;
    const groupId = merged.groups![0]!.id;
    expect(merged.contacts).toEqual([
      {
        contactId: groupId,
        terminalId: otherRing,
        heatShrink: {
          mode: "wires",
          productId: shrinkPart,
          wireIds: [active!.wires[0]!.id, other!.wires[0]!.id],
        },
      },
    ]);
    const split = splitConnectorEndGroup(store.doc, "E32", merged, groupId, other!.wires[0]!.id)!;
    expect(split.contacts).toEqual([
      { ...protection.contacts[0], contactId: groupId },
      { ...protection.contacts[1], terminalId: otherRing },
    ]);
    const c2 = connectorEndTargets(store.doc, "C2");
    const first = c2.find(({ label }) => label === "1C")!;
    const last = c2.find(({ label }) => label === "8C")!;
    expect(first.wires).toHaveLength(2);
    expect(first.contactIds).toHaveLength(1);
    expect(last.wires).toHaveLength(2);
    expect(mergeConnectorEndGroups(store.doc, "C2", null, first.contactId, last.contactId)).toBeNull();
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E32", merged))).toBe(true);
    expect(store.edit((doc) => stripConnectorComponents(doc, "E32"))).toBe(true);
    expect(findNode(store.doc, "E32")!.endProtection).toEqual({
      contacts: protection.contacts.map(({ contactId, heatShrink }) => ({ contactId, heatShrink })),
    });
  });

  it("remaps copied numbered groups and transfers a whole contact table with its original group identity", () => {
    const store = ringStore();
    const node = findNode(store.doc, "E28")!;
    const [active, , other] = connectorEndTargets(store.doc, "E28");
    const draft = mergeConnectorEndGroups(
      store.doc,
      "E28",
      node.endProtection!,
      active!.contactId,
      other!.contactId,
    )!;
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", draft))).toBe(true);
    const clip = copySelection(store.doc, [
      { type: "node", id: "E28" },
      { type: "table", id: "t28" },
    ]);
    const destination = new Store();
    expect(destination.edit((doc) => pasteClipping(doc, clip, { x: 0, y: 0 }, false))).toBe(true);
    const copy = destination.doc.nodes.find(({ endProtection }) => !!endProtection?.groups?.length)!;
    const copied = copy.endProtection!.groups![0]!;
    expect(copied.id).not.toBe(draft.groups![0]!.id);
    expect(copied.contactIds).toHaveLength(2);
    expect(copied.contactIds.every((id) => !draft.groups![0]!.contactIds.includes(id))).toBe(true);
    expect(
      activeConnectorEndProtection(destination.doc, copy).contacts.find(
        ({ contactId }) => contactId === copied.id,
      )?.terminal?.id,
    ).toBe(ringPart);
    expect(store.edit((doc) => linkCavityTable(doc, "t28", "Spare"))).toBe(true);
    expect(findNode(store.doc, "Spare")!.endProtection).toEqual(draft);
    expect(findNode(store.doc, "E28")!.endProtection).toBeUndefined();
    expect(check(store.doc).filter(({ message }) => message !== "connectorEnd.checkSection")).toEqual([]);
  });

  it("keeps the original canonical group when the connector takes the place of an unnamed junction", () => {
    const store = ringStore();
    const node = findNode(store.doc, "E28")!;
    const [active, , other] = connectorEndTargets(store.doc, "E28");
    const draft = mergeConnectorEndGroups(
      store.doc,
      "E28",
      node.endProtection!,
      active!.contactId,
      other!.contactId,
    )!;
    store.edit((doc) => {
      setConnectorEndProtection(doc, "E28", draft);
      doc.nodes.push({ id: "junction", name: "", kind: "junction", style: "none", x: 0, y: 0, refs: "" });
    });
    const wires = structuredClone(store.doc.wires);
    expect(store.edit((doc) => mergeNodes(doc, ["E28", "junction"], "junction"))).toBe(true);
    expect(findNode(store.doc, "junction")!.endProtection).toEqual(draft);
    expect(store.doc.wires).toEqual(wires);
    expect(
      connectorEndTargets(store.doc, "junction").find(({ contactId }) => contactId === draft.groups![0]!.id)
        ?.contactIds,
    ).toEqual(draft.groups![0]!.contactIds);
  });

  it("reconciles membership only when an ordinary edit truly deletes a canonical contact", () => {
    const store = ringStore();
    const node = () => findNode(store.doc, "E28")!;
    const [active, , other] = connectorEndTargets(store.doc, "E28");
    const assignment = structuredClone(node().endProtection!);
    assignment.contacts[0]!.heatShrink = { mode: "terminal", productId: shrinkPart };
    const draft = mergeConnectorEndGroups(store.doc, "E28", assignment, active!.contactId, other!.contactId)!;
    const groupId = draft.groups![0]!.id;
    const lengthKey = JSON.stringify(["E28", groupId]);
    const activeWire = active!.wires[0]!.id;
    const otherWire = other!.wires[0]!.id;
    store.edit((doc) => {
      setConnectorEndProtection(doc, "E28", draft);
      doc.production = {
        crimps: {
          [groupId]: {
            method: "crimp",
            source: "spec",
            stripMm: { [activeWire]: 4, [otherWire]: 6 },
            approvalBasis: "previous",
          },
        },
        heatShrinkLengths: { [lengthKey]: { terminalMm: 25 } },
      };
    });
    expect(store.edit((doc) => removePhysicalWire(doc, otherWire))).toBe(true);
    expect(node().endProtection?.groups).toEqual(draft.groups);
    const previous = store.snapshot();
    expect(
      store.edit((doc) => {
        const table = findTable(doc, "t28")!;
        table.rows = table.rows.filter((row) => row[0] !== "W21");
      }),
    ).toBe(true);
    expect(store.doc.contacts!.some(({ id }) => id === other!.contactId)).toBe(false);
    expect(node().endProtection?.groups).toEqual([{ id: groupId, contactIds: [active!.contactId] }]);
    expect(node().endProtection?.contacts.find(({ contactId }) => contactId === groupId)).toEqual(
      draft.contacts.find(({ contactId }) => contactId === groupId),
    );
    expect(store.doc.production?.crimps?.[groupId]).toEqual({
      method: "crimp",
      source: "spec",
      stripMm: { [activeWire]: 4 },
    });
    expect(store.doc.production?.heatShrinkLengths?.[lengthKey]).toEqual({ terminalMm: 25 });
    expect(check(store.doc)).toEqual([]);
    const after = store.snapshot();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(previous);
    expect(store.redo()).toBe(true);
    expect(store.doc).toEqual(after);
    expect(store.edit((doc) => removePhysicalWire(doc, activeWire))).toBe(true);
    expect(
      store.edit((doc) => {
        const table = findTable(doc, "t28")!;
        table.rows = table.rows.filter((row) => row[0] !== "W01");
      }),
    ).toBe(true);
    expect(node().endProtection?.groups).toBeUndefined();
    expect(node().endProtection?.contacts.some(({ contactId }) => contactId === groupId)).toBe(false);
    expect(store.doc.production?.crimps?.[groupId]).toBeUndefined();
    expect(store.doc.production?.heatShrinkLengths?.[lengthKey]).toBeUndefined();
  });

  it("retains missing saved group members for deliberate repair, including an entirely orphaned group", () => {
    const store = ringStore();
    const active = connectorEndTargets(store.doc, "E28")[0]!;
    const groupId = "old-group";
    const orphanId = "old-orphan";
    const doc = store.snapshot();
    findNode(doc, "E28")!.endProtection = {
      groups: [
        { id: groupId, contactIds: [active.contactId, "missing-a", "missing-b"] },
        { id: orphanId, contactIds: ["missing-c"] },
      ],
      contacts: [
        { contactId: groupId, terminalId: ringPart },
        { contactId: orphanId, terminalId: ringPart },
      ],
    };
    doc.production = { crimps: { [orphanId]: { method: "crimp", source: "spec" } } };
    store.load(doc);
    const saved = () => findNode(store.doc, "E28")!.endProtection!;
    expect(saved().groups).toEqual(findNode(doc, "E28")!.endProtection!.groups);
    expect(check(store.doc)).toHaveLength(4);
    store.edit((doc) => {
      doc.meta.title = "Unrelated";
    });
    expect(saved().groups).toEqual(findNode(doc, "E28")!.endProtection!.groups);
    expect(
      removeMissingConnectorEndGroupMember(store.doc, "E28", saved(), groupId, active.contactId),
    ).toBeNull();
    const first = removeMissingConnectorEndGroupMember(store.doc, "E28", saved(), groupId, "missing-a")!;
    expect(canSetConnectorEndProtection(store.doc, "E28", first)).toBe(true);
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", first))).toBe(true);
    const second = removeMissingConnectorEndGroupMember(store.doc, "E28", saved(), groupId, "missing-b")!;
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", second))).toBe(true);
    const final = removeMissingConnectorEndGroupMember(store.doc, "E28", saved(), orphanId, "missing-c")!;
    expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", final))).toBe(true);
    expect(saved()).toEqual({
      groups: [{ id: groupId, contactIds: [active.contactId] }],
      contacts: [{ contactId: groupId, terminalId: ringPart }],
    });
    expect(store.doc.production?.crimps?.[orphanId]).toBeUndefined();
    expect(check(store.doc)).toEqual([]);
  });

  it("requires manual ring separation before either housing assignment and converts a remaining singleton", () => {
    for (const useLegacy of [false, true]) {
      const store = ringStore();
      const node = () => findNode(store.doc, "E28")!;
      const [active, , other] = connectorEndTargets(store.doc, "E28");
      const value = structuredClone(node().endProtection!);
      value.contacts[0]!.heatShrink = { mode: "terminal", productId: shrinkPart };
      const draft = mergeConnectorEndGroups(store.doc, "E28", value, active!.contactId, other!.contactId)!;
      const groupId = draft.groups![0]!.id;
      const key = JSON.stringify(["E28", groupId]);
      store.edit((doc) => {
        setConnectorEndProtection(doc, "E28", draft);
        doc.production = {
          crimps: { [groupId]: { method: "crimp", source: "spec" } },
          heatShrinkLengths: { [key]: { terminalMm: 25 } },
        };
        (doc.components ??= []).push({
          id: "legacy-test-housing",
          type: "connector",
          properties: { legacyCatalogRow: ["Legacy", "3", "H"] },
        });
      });
      const choice = connectorTypeChoices(store.doc).find(({ id }) => id === "aptiv-33504115-black")!;
      const legacy = legacyHousingChoices(store.doc).find(({ id }) => id === "legacy-test-housing")!;
      const map = new Map([
        ["W01", "1A"],
        ["W07", "2A"],
        ["W21", "3A"],
      ]);
      const assign = (doc: HarnessDoc) =>
        useLegacy
          ? assignCatalogueConnector(doc, t, "E28", legacy, map)
          : assignTypedConnector(doc, t, "E28", choice, map);
      expect(connectorEndHasSharedGroup(store.doc, "E28")).toBe(true);
      const previous = store.snapshot();
      expect(assign(store.doc)).toBe(false);
      expect(store.doc).toEqual(previous);
      const separated = splitConnectorEndGroup(store.doc, "E28", draft, groupId, other!.wires[0]!.id)!;
      expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", separated))).toBe(true);
      expect(connectorEndHasSharedGroup(store.doc, "E28")).toBe(false);
      expect(
        store.edit((doc) => {
          expect(assign(doc)).toBe(true);
        }),
      ).toBe(true);
      expect(node().endProtection?.groups).toBeUndefined();
      expect(
        node().endProtection?.contacts.find(({ contactId }) => contactId === active!.contactId),
      ).toMatchObject({ terminalId: ringPart, heatShrink: { mode: "terminal", productId: shrinkPart } });
      expect(store.doc.production?.crimps?.[groupId]).toBeUndefined();
      expect(store.doc.production?.crimps?.[active!.contactId]).toMatchObject({
        method: "crimp",
        source: "spec",
      });
      expect(store.doc.production?.heatShrinkLengths?.[key]).toBeUndefined();
      expect(store.doc.production?.heatShrinkLengths?.[JSON.stringify(["E28", active!.contactId])]).toEqual({
        terminalMm: 25,
      });
      expect(
        connectorEndTargets(store.doc, "E28").find(({ contactId }) => contactId === active!.contactId)
          ?.explicit,
      ).toBe(false);
    }
  });

  it("can separate an existing empty member even when every wire in the shared group was disconnected", () => {
    for (const disconnectBoth of [false, true]) {
      const store = ringStore();
      const node = () => findNode(store.doc, "E28")!;
      const [active, , empty] = connectorEndTargets(store.doc, "E28");
      const assignment = structuredClone(node().endProtection!);
      assignment.contacts[0]!.heatShrink = { mode: "terminal", productId: shrinkPart };
      const draft = mergeConnectorEndGroups(
        store.doc,
        "E28",
        assignment,
        active!.contactId,
        empty!.contactId,
      )!;
      const id = draft.groups![0]!.id;
      expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", draft))).toBe(true);
      expect(splitEmptyConnectorEndGroupMember(store.doc, "E28", draft, id, empty!.contactId)).toBeNull();
      expect(store.edit((doc) => removePhysicalWire(doc, empty!.wires[0]!.id))).toBe(true);
      if (disconnectBoth)
        expect(store.edit((doc) => removePhysicalWire(doc, active!.wires[0]!.id))).toBe(true);
      const existing = connectorEndTargets(store.doc, "E28").find(({ contactId }) => contactId === id)!;
      expect(existing.contactIds).toEqual([active!.contactId, empty!.contactId]);
      expect(existing.wires).toHaveLength(disconnectBoth ? 0 : 1);
      expect(connectorEndHasSharedGroup(store.doc, "E28")).toBe(true);
      const separated = splitEmptyConnectorEndGroupMember(
        store.doc,
        "E28",
        node().endProtection!,
        id,
        empty!.contactId,
      )!;
      expect(separated.groups).toEqual([{ id, contactIds: [active!.contactId] }]);
      expect(separated.contacts.find(({ contactId }) => contactId === empty!.contactId)).toEqual({
        contactId: empty!.contactId,
        terminalId: ringPart,
        heatShrink: { mode: "terminal", productId: shrinkPart },
      });
      expect(store.edit((doc) => setConnectorEndProtection(doc, "E28", separated))).toBe(true);
      expect(connectorEndHasSharedGroup(store.doc, "E28")).toBe(false);
      const type = connectorTypeChoices(store.doc).find(({ id }) => id === "aptiv-33504115-black")!;
      const mappings = new Map([
        ["W01", "1A"],
        ["W07", "2A"],
        ["W21", "3A"],
      ]);
      expect(
        store.edit((doc) => {
          expect(assignTypedConnector(doc, t, "E28", type, mappings)).toBe(true);
        }),
      ).toBe(true);
      expect(node().endProtection?.groups).toBeUndefined();
      expect(
        node().endProtection?.contacts.find(({ contactId }) => contactId === empty!.contactId)?.terminalId,
      ).toBe(ringPart);
      expect(store.doc.contacts!.find(({ id }) => id === empty!.contactId)?.cavity).toBe("3A");
    }
  });
});
