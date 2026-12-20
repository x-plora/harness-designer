import { describe, expect, it } from "vitest";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { catalogOf, componentTerminalName } from "@/core/catalog";
import {
  activeConnectorEndProtection,
  canSetConnectorEndProtection,
  connectorEndCanAssignTerminal,
  connectorEndCanCreateTerminal,
  connectorEndTerminalChoices,
  connectorEndProtectionProblems,
  connectorEndTargets,
  hasConnectorEndMergeConflict,
  setConnectorEndProtection,
} from "@/core/connector-end-protection";
import { assignTypedConnector, connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import { findNode, findTable, mergeNodes, normalizeDoc, tableColumns } from "@/core/doc";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { Store } from "@/core/store";
import type { ConnectorEndProtection, HarnessDoc } from "@/core/types";
import { validateDoc } from "@/core/validate";
import { serializeDoc } from "@/io/file";
import { t } from "@/i18n";
import { createPhysicalWire } from "@/core/wire-edit";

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
    expect(connectorEndTargets(store.doc, "e12")).toEqual([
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
    const type = connectorTypeChoices(store.doc).find((part) => part.id === "delphi-15300027")!;
    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            "C1",
            type,
            new Map([
              ["1", "A"],
              ["2", "B"],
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
    expect(table.rows.find((row) => row[0] === "A")?.[tableColumns(table).termination!]).toBe(name);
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

  it("restricts the relay socket to compatible female 6.3 mm terminals and synchronizes its wire ends", () => {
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
    expect(place("f57-830-065", 0)).toBe(true);
    expect(place("delphi-15300027", 100)).toBe(true);
    const [relay, peer] = store.doc.nodes;
    const nodeId = relay!.id;
    const contactId = connectorEndTargets(store.doc, nodeId).find(({ label }) => label === "30")!.contactId;
    expect(
      connectorEndTerminalChoices(store.doc, nodeId)
        .map(({ id }) => id)
        .sort(),
    ).toEqual(["1/02497-06", "1/02505-02", "1/20608"]);
    expect(connectorEndCanCreateTerminal(store.doc, nodeId)).toBe(false);
    expect(connectorEndCanCreateTerminal(store.doc, peer!.id)).toBe(true);
    expect(connectorEndTerminalChoices(store.doc, peer!.id).some(({ id }) => id === "G155")).toBe(true);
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
    for (const id of ["G155", "G156", "4573738526"]) {
      expect(setConnectorEndProtection(store.doc, nodeId, assignment(id))).toBe(false);
      expect(store.snapshot()).toEqual(before);
    }

    const compatible = "1/02497-06";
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
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, assignment("1/20608")))).toBe(true);
    expect(store.doc.wires?.[0]?.fromTermination).toBe(componentTerminalName(store.doc, "1/20608"));
    expect(store.undo()).toBe(true);
    expect(store.doc.wires?.[0]?.fromTermination).toBe(terminalName);
    expect(store.redo()).toBe(true);

    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(findNode(store.doc, nodeId)?.endProtection).toEqual(assignment("1/20608"));
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(buildProtectionSpecification(store.doc)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: "1/20608", quantity: 1, statuses: [] }),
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
