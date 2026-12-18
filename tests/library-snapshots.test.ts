import { afterEach, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import { componentSnapshot, setLibraryComponents } from "@/core/component-library";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import {
  activeConnectorEndProtection,
  connectorTerminalChoices,
  setConnectorEndProtection,
} from "@/core/connector-end-protection";
import { emptyDoc, normalizeDoc } from "@/core/doc";
import { canUseLibraryArtwork, sourceComponentId } from "@/core/document-components";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";
import { serializeDoc } from "@/io/file";
import { t } from "@/i18n";

const { components: original } = await readLibrarySource(
  fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
);
const connector = "delphi-15300027";
const terminal = "G155";
const origin = { x: 0, y: 0 };

/** Preserve every property, but change the SVG as a new library revision could. */
function updateArtwork(id: string): void {
  setLibraryComponents(
    original.map((entry) =>
      entry.descriptor.id === id
        ? {
            ...entry,
            artwork: Object.fromEntries(
              Object.entries(entry.artwork).map(([role, svg]) => [role, `${svg}\n<!-- updated view -->`]),
            ),
          }
        : entry,
    ),
  );
}

function storeWithConnector() {
  const store = new Store();
  store.load(emptyDoc());
  const definition = connectorTypeChoices(store.doc).find(({ id }) => id === connector)!;
  store.edit((doc) => placeTypedConnector(doc, t, definition, origin, origin));
  return store;
}

afterEach(() => setLibraryComponents(original));

describe("portable component snapshots", () => {
  it("captures artwork on assignment, keeps prior versions and reuses the new version's local ID", () => {
    const store = storeWithConnector();
    const saved = structuredClone(store.doc.components?.find(({ id }) => id === connector));
    expect(saved?.artwork?.wireSide).toContain("<svg");
    const baseline = serializeDoc(store.doc);
    updateArtwork(connector);
    expect(serializeDoc(store.doc)).toBe(baseline);
    expect(store.doc.components?.find(({ id }) => id === connector)).toEqual(saved);

    const current = connectorTypeChoices(store.doc).find(({ id }) => id === `${connector}~2`)!;
    expect(current).toBeDefined();
    for (let i = 0; i < 2; i++)
      expect(store.edit((doc) => placeTypedConnector(doc, t, current, { x: i + 1, y: 0 }, origin))).toBe(
        true,
      );
    const snapshots = store.doc.components?.filter((part) => sourceComponentId(part) === connector);
    expect(snapshots?.map(({ id }) => id).sort()).toEqual([connector, `${connector}~2`]);
    expect(snapshots?.find(({ id }) => id === current.id)?.artwork?.wireSide).toContain("updated view");

    expect(store.undo()).toBe(true);
    expect(store.redo()).toBe(true);
    const final = serializeDoc(store.doc);
    setLibraryComponents([]);
    store.load(JSON.parse(final));
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(JSON.parse(final));
    expect(
      connectorTypeChoices(store.doc)
        .map(({ id }) => id)
        .sort(),
    ).toEqual([connector, `${connector}~2`]);
  });

  it("pastes an older snapshot without replacing the existing version, including numbered terminal assignments", () => {
    const old = storeWithConnector();
    const originalNode = old.doc.nodes[0]!;
    const originalTable = old.doc.tables.find(({ node }) => node === originalNode.id)!;
    // A terminal on a bare end can have no numbered contact. Add a numbered
    // assignment to a free cavity as a loaded drawing with a preserved part.
    const contact = old.doc.contacts!.find(({ nodeId }) => nodeId === originalNode.id)!;
    old.edit((doc) => {
      const node = doc.nodes.find(({ id }) => id === originalNode.id)!;
      node.endProtection = { contacts: [{ contactId: contact.id, terminalId: terminal }] };
    });
    expect(old.doc.components?.find(({ id }) => id === terminal)?.artwork?.side).toContain("<svg");
    const clip = copySelection(old.doc, [
      { type: "node", id: originalNode.id },
      { type: "table", id: originalTable.id },
    ]);
    updateArtwork(terminal);
    const destination = storeWithConnector();
    const existing = destination.doc.nodes[0]!;
    const existingContact = destination.doc.contacts!.find(({ nodeId }) => nodeId === existing.id)!;
    destination.edit((doc) => {
      doc.nodes[0]!.endProtection = { contacts: [{ contactId: existingContact.id, terminalId: terminal }] };
    });
    expect(destination.doc.components?.find(({ id }) => id === terminal)?.artwork?.side).toContain(
      "updated view",
    );
    expect(destination.edit((doc) => pasteClipping(doc, clip, { x: 100, y: 100 }, false))).toBe(true);
    const pasted = destination.doc.nodes.find(({ id }) => id !== existing.id)!;
    const pastedContact = pasted.endProtection?.contacts[0];
    expect(destination.doc.nodes[0]!.endProtection?.contacts[0]?.terminalId).toBe(terminal);
    expect(pastedContact?.terminalId).toBe(`${terminal}~2`);
    expect(pastedContact?.contactId).not.toBe(contact.id);
    expect(destination.doc.contacts?.find(({ id }) => id === pastedContact?.contactId)?.nodeId).toBe(
      pasted.id,
    );
    expect(destination.doc.components?.find(({ id }) => id === `${terminal}~2`)?.artwork?.side).toBe(
      old.doc.components?.find(({ id }) => id === terminal)?.artwork?.side,
    );
  });

  it("keeps exactly one version of a numbered terminal when a matching name is copied into another drawing", () => {
    function drawingWithTerminal() {
      const store = new Store();
      store.load({
        ...emptyDoc(),
        nodes: [{ id: "bare", kind: "connector", name: "C1", style: "none" }],
        tables: [
          {
            id: "cavities",
            kind: "table",
            node: "bare",
            title: "C1",
            head: ["Cavity", "Termination", "Dest"],
            rows: [["1", "", ""]],
          },
        ],
      });
      const contact = store.doc.contacts!.find(({ cavity }) => cavity === "1")!;
      expect(
        store.edit((doc) =>
          setConnectorEndProtection(doc, "bare", {
            contacts: [{ contactId: contact.id, terminalId: terminal }],
          }),
        ),
      ).toBe(true);
      return store;
    }
    const old = drawingWithTerminal();
    const clip = copySelection(old.doc, [
      { type: "node", id: "bare" },
      { type: "table", id: "cavities" },
    ]);
    updateArtwork(terminal);
    const destination = drawingWithTerminal();
    expect(destination.edit((doc) => pasteClipping(doc, clip, { x: 100, y: 100 }, false))).toBe(true);
    const pasted = destination.doc.nodes.find(({ id }) => id !== "bare")!;
    expect(destination.doc.nodes[0]?.endProtection?.contacts.map(({ terminalId }) => terminalId)).toEqual([
      terminal,
    ]);
    expect(pasted.endProtection?.contacts.map(({ terminalId }) => terminalId)).toEqual([`${terminal}~2`]);
    const active = activeConnectorEndProtection(destination.doc, pasted);
    expect(active.conflictingContactIds.size).toBe(0);
    expect(active.contacts.map(({ terminal }) => terminal?.id)).toContain(`${terminal}~2`);
    expect(destination.doc.components?.find(({ id }) => id === `${terminal}~2`)?.artwork?.side).toBe(
      old.doc.components?.find(({ id }) => id === terminal)?.artwork?.side,
    );
  });

  it("keeps a legacy snapshot's custom geometry and only completes compatible missing artwork", () => {
    const source = componentSnapshot(connector)!;
    delete source.artwork;
    expect(canUseLibraryArtwork(source)).toBe(true);
    const store = new Store();
    const doc = storeWithConnector().doc;
    const legacy = { ...doc, components: [source] };
    store.load(legacy);
    expect(store.doc.components?.find(({ id }) => id === connector)?.artwork?.wireSide).toContain("<svg");
    const modified = structuredClone(source);
    const projected = modified.properties as { wireSide: { contacts: { x: number }[] } };
    projected.wireSide.contacts[0]!.x += 1;
    expect(canUseLibraryArtwork(modified)).toBe(false);
    const reopened = normalizeDoc({ ...legacy, components: [modified] });
    expect(reopened.components?.find(({ id }) => id === connector)?.artwork).toBeUndefined();
    expect(reopened.connectorTypes?.[0]?.wireSide.contacts[0]?.x).toBe(projected.wireSide.contacts[0]!.x);
  });

  it("keeps unresolved old references stable when a library becomes available", () => {
    setLibraryComponents([]);
    const store = new Store();
    store.load({
      ...emptyDoc(),
      nodes: [
        {
          id: "bare",
          kind: "connector",
          name: "C1",
          style: "none",
          endProtection: { contacts: [{ contactId: "", terminalId: terminal }] },
        },
      ],
    });
    const before = serializeDoc(store.doc);
    expect(store.doc.components).toBeUndefined();
    expect(
      activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts[0]?.terminal,
    ).toBeUndefined();
    setLibraryComponents(original);
    expect(serializeDoc(store.doc)).toBe(before);
    expect(
      activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts[0]?.terminal,
    ).toBeUndefined();
    expect(
      store.edit((doc) => {
        doc.meta.title = "Updated title";
      }),
    ).toBe(true);
    expect(store.doc.components).toBeUndefined();
    expect((JSON.parse(serializeDoc(store.doc)) as HarnessDoc).components).toEqual([]);
    expect(store.undo()).toBe(true);
    expect(serializeDoc(store.doc)).toBe(before);
    const choice = connectorTerminalChoices(store.doc).find(({ id }) => id === terminal)!;
    // Choosing the now available component resolves the saved unknown reference even
    // when the assignment ID remains exactly the same.
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, "bare", { contacts: [{ contactId: "", terminalId: choice.id }] }),
      ),
    ).toBe(true);
    expect(store.doc.components?.find(({ id }) => id === terminal)?.artwork?.side).toContain("<svg");
    expect(activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts[0]?.terminal?.id).toBe(
      terminal,
    );
    expect(store.undo()).toBe(true);
    expect(
      activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts[0]?.terminal,
    ).toBeUndefined();
    expect(serializeDoc(store.doc)).toBe(before);
  });
});
