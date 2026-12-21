import { afterEach, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import { componentSnapshot, setLibraryComponents } from "@/core/component-library";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { connectorTypeChoices, connectorTypeConflicts, placeTypedConnector } from "@/core/connector-types";
import {
  activeConnectorEndProtection,
  connectorEndTerminalChoices,
  connectorTerminalChoices,
  setConnectorEndProtection,
} from "@/core/connector-end-protection";
import { catalogOf, fieldColumn } from "@/core/catalog";
import { emptyDoc, normalizeDoc } from "@/core/doc";
import { canUseLibraryArtwork, sourceComponentId } from "@/core/document-components";
import { prepareReleaseSnapshot } from "@/core/production-revision";
import { Store } from "@/core/store";
import type { ConnectorProjection, DocumentComponent, HarnessDoc } from "@/core/types";
import { createPhysicalWire } from "@/core/wire-edit";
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

function storeWithConnector(id = connector) {
  const store = new Store();
  store.load(emptyDoc());
  const definition = connectorTypeChoices(store.doc).find((type) => type.id === id)!;
  store.edit((doc) => placeTypedConnector(doc, t, definition, origin, origin));
  return store;
}

afterEach(() => setLibraryComponents(original));

const shrinkId = "heat-shrink-adhesive-black-6-1p5";
const shrinkSource = original.find(({ descriptor }) => descriptor.id === "heat-shrink-adhesive")!;

function legacyShrink(): DocumentComponent {
  return {
    ...structuredClone(shrinkSource.descriptor),
    id: shrinkId,
    properties: { adhesiveLined: true, expandedDiameterMm: 6, recoveredDiameterMm: 1.5, color: "black" },
  };
}

function drawingWithShrink(component = legacyShrink()): HarnessDoc {
  return {
    ...emptyDoc(),
    componentAssignments: true,
    components: [component],
    nodes: [
      {
        id: "bare",
        kind: "connector",
        name: "E12",
        style: "none",
        x: 0,
        y: 0,
        refs: "",
        endProtection: {
          contacts: [{ contactId: "", heatShrink: { mode: "terminal", productId: shrinkId } }],
        },
      },
    ],
  };
}

describe("portable component snapshots", () => {
  it.each([{ reason: "open" }, { reason: "reload" }, { reason: "restore", refreshLibraryComponents: true }])(
    "refreshes the saved Aptiv housing and its compatibility rules on $reason",
    (options) => {
      const id = "aptiv-33504115-black";
      const store = storeWithConnector(id);
      const saved = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
      const housing = saved.components!.find((part) => part.id === id)!;
      const current = componentSnapshot(id)!;
      const localId = `${id}~2`;
      housing.id = localId;
      housing.sourceComponentId = id;
      housing.name = { en: "Old name", ru: "Old name", it: "Old name" };
      housing.partNumber = "old article";
      housing.artwork = { wireSide: "old artwork" };
      const props = housing.properties as Record<string, unknown>;
      props.catalogName = "Old housing";
      delete props.compatibleTerminalIdsByPin;
      props.compatibleTerminalIds = [terminal];
      saved.tables.find(({ connectorTypeId }) => connectorTypeId === id)!.connectorTypeId = localId;

      store.load(saved, options);
      expect(store.doc.components?.find((part) => part.id === localId)).toEqual({
        ...current,
        id: localId,
        sourceComponentId: id,
      });
      const node = store.doc.nodes[0]!;
      const table = store.doc.tables.find(({ node: nodeId }) => nodeId === node.id)!;
      const contact = store.doc.contacts!.find(
        ({ cavity, nodeId }) => cavity === "5A" && nodeId === node.id,
      )!;
      expect(table.connectorTypeId).toBe(localId);
      expect(store.doc.connectorTypes?.find((type) => type.id === localId)?.partNumber).toBe(
        current.partNumber,
      );
      expect(
        connectorEndTerminalChoices(store.doc, node.id, contact.id)
          .map(({ id }) => id)
          .sort(),
      ).toEqual(["10863984", "10863985", "10865152"]);
      expect(catalogOf(store.doc, "housings")?.rows[0]?.[fieldColumn("housings", "partNumber")]).toBe(
        current.partNumber,
      );
      expect(connectorTypeConflicts(store.doc)).toEqual([]);
    },
  );

  it.each([{}, { reason: "restore" }, { reason: "open", refreshLibraryComponents: false }])(
    "keeps older saved components during a non-refresh load (%j), edits and undo",
    (options) => {
      const store = storeWithConnector();
      const baseline = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
      updateArtwork(connector);
      store.load(baseline, options);
      expect(JSON.parse(serializeDoc(store.doc))).toEqual(baseline);
      expect(store.edit((doc) => void (doc.meta.title = "Updated title"))).toBe(true);
      expect(store.undo()).toBe(true);
      expect(JSON.parse(serializeDoc(store.doc))).toEqual(baseline);
    },
  );

  it("refreshes a housing captured only as a legacy geometry snapshot", () => {
    const store = storeWithConnector();
    const legacy = store.snapshot();
    delete legacy.components;
    legacy.connectorTypes![0]!.partNumber = "legacy article";
    store.load(legacy, { reason: "open" });
    expect(store.doc.components?.find(({ id }) => id === connector)).toEqual(componentSnapshot(connector));
    expect(store.doc.connectorTypes?.[0]?.partNumber).toBe(componentSnapshot(connector)?.partNumber);
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
  });

  it.each([false, true])(
    "refreshes migrated catalogue data and preserves alias metadata (custom first name: %s)",
    (customFirstName) => {
      const legacy = emptyDoc();
      const type = connectorTypeChoices(legacy).find(({ id }) => id === connector)!;
      const first = placeTypedConnector(legacy, t, type, origin, origin);
      const second = placeTypedConnector(legacy, t, type, { x: 100, y: 0 }, origin);
      const catalog = catalogOf(legacy, "housings")!;
      const firstName = customFirstName ? "First user housing" : type.name;
      const secondName = "Second user housing";
      const rows = [firstName, secondName].map((name, index) => {
        const row = catalog.rows[0]!.slice();
        row[0] = name;
        row[fieldColumn("housings", "description")] = `Notes ${index}`;
        row[fieldColumn("housings", "form")] = `Form ${index}`;
        row.push(`Extra ${index}`);
        return row;
      });
      catalog.rows = rows;
      catalog.symbols = { [firstName]: "plug", [secondName]: "socket" };
      first.table.housing = firstName;
      second.table.housing = secondName;
      const latestName = "Updated library housing";
      const latestLabels = { en: latestName, it: latestName, ru: latestName };
      setLibraryComponents(
        original.map((entry) => {
          if (entry.descriptor.id !== connector || entry.descriptor.type !== "connector") return entry;
          const updated = structuredClone(entry);
          const descriptor = updated.descriptor;
          descriptor.name = latestLabels;
          descriptor.shortName = { en: "Updated", it: "Updated", ru: "Updated" };
          descriptor.description = latestLabels;
          descriptor.partNumber = "Updated article";
          descriptor.manufacturer = "Updated maker";
          descriptor.series = "Updated series";
          descriptor.properties.catalogName = latestName;
          descriptor.properties.pins = ["B", "A", "C"];
          descriptor.properties.compatibleTerminalIds = ["12084201"];
          for (const role of ["wireSide", "latchSide"] as const) {
            (descriptor.properties[role] as ConnectorProjection).contacts.push({ label: "C", x: 50, y: 50 });
          }
          return updated;
        }),
      );

      const store = new Store();
      store.load(legacy, { reason: "open" });
      const cavityTables = store.doc.tables.filter(({ kind }) => kind === "table");
      const localIds = cavityTables.map(({ connectorTypeId }) => connectorTypeId);
      expect(localIds[0]).toBe(connector);
      expect(localIds[1]).toBe("legacy-connector-second%20user%20housing");
      expect(cavityTables.map(({ housing }) => housing)).toEqual([
        customFirstName ? firstName : latestName,
        secondName,
      ]);
      const updatedCatalog = catalogOf(store.doc, "housings")!;
      expect(updatedCatalog.rows).toEqual(
        rows.map((row, index) => {
          const updated = [...row];
          updated[0] = cavityTables[index]!.housing!;
          updated[fieldColumn("housings", "partNumber")] = "Updated article";
          updated[fieldColumn("housings", "manufacturer")] = "Updated maker";
          updated[fieldColumn("housings", "series")] = "Updated series";
          updated[fieldColumn("housings", "cavities")] = "3";
          updated[fieldColumn("housings", "quantity")] = "1";
          updated[fieldColumn("housings", "whereUsed")] = store.doc.nodes[index]!.name;
          return updated;
        }),
      );
      expect(updatedCatalog.symbols).toEqual({ [cavityTables[0]!.housing!]: "plug", [secondName]: "socket" });
      const primary = store.doc.components!.find(({ id }) => id === localIds[0])!;
      const alias = store.doc.components!.find(({ id }) => id === localIds[1])!;
      expect(primary.name).toEqual(latestLabels);
      expect(primary.description).toEqual(latestLabels);
      expect(alias).toMatchObject({
        sourceComponentId: connector,
        name: { en: secondName, it: secondName, ru: secondName },
        shortName: { en: secondName, it: secondName, ru: secondName },
        description: latestLabels,
        properties: {
          catalogName: secondName,
          sourceConnectorId: connector,
          compatibleTerminalIds: ["12084201"],
        },
      });
      for (const node of store.doc.nodes) {
        const contact = store.doc.contacts!.find(
          ({ nodeId, cavity }) => nodeId === node.id && cavity === "A",
        )!;
        expect(connectorEndTerminalChoices(store.doc, node.id, contact.id).map(({ id }) => id)).toEqual([
          "12084201",
        ]);
      }
      expect(
        connectorTypeConflicts(store.doc).map(({ kind, pin, part, tableId }) => ({
          kind,
          pin,
          part,
          tableId,
        })),
      ).toEqual(
        cavityTables.map(({ id }) => ({ kind: "pin", pin: "C", part: "Updated article", tableId: id })),
      );
      const serialized = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
      store.load(serialized, { reason: "open" });
      expect(JSON.parse(serializeDoc(store.doc))).toEqual(serialized);
      // The canonical source ID can also identify the legacy alias after migration.
      const canonicalOnly = structuredClone(serialized);
      const canonicalAlias = canonicalOnly.components!.find(({ id }) => id === alias.id)!;
      delete (canonicalAlias.properties as Record<string, unknown>).sourceConnectorId;
      store.load(canonicalOnly, { reason: "open" });
      expect(JSON.parse(serializeDoc(store.doc))).toEqual(serialized);
    },
  );

  it("retains the saved snapshot when no library component of the matching type exists", () => {
    const store = storeWithConnector();
    const baseline = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    setLibraryComponents([]);
    store.load(baseline, { reason: "open" });
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(baseline);
    const saved = structuredClone(baseline);
    saved.components![0]!.sourceComponentId = terminal;
    setLibraryComponents(original);
    store.load(saved, { reason: "open" });
    expect(store.doc.components?.find(({ id }) => id === connector)).toEqual(saved.components![0]);
  });

  it("diagnoses updated pinouts without removing existing wires, rows, contacts or assignments", () => {
    const store = storeWithConnector();
    const definition = store.doc.connectorTypes![0]!;
    store.edit((doc) => placeTypedConnector(doc, t, definition, { x: 100, y: 0 }, origin));
    const [left, right] = store.doc.nodes;
    const from = store.doc.contacts!.find(({ nodeId, cavity }) => nodeId === left!.id && cavity === "B")!;
    const to = store.doc.contacts!.find(({ nodeId, cavity }) => nodeId === right!.id && cavity === "A")!;
    expect(
      store.edit((doc) => {
        createPhysicalWire(doc, {
          from: from.id,
          to: to.id,
          label: "W1",
          color: "red",
          section: "0.5",
          func: "",
        });
        expect(
          setConnectorEndProtection(doc, left!.id, {
            contacts: [{ contactId: from.id, terminalId: "12084201" }],
          }),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(connectorTypeConflicts(store.doc)).toEqual([]);
    const saved = store.snapshot();
    setLibraryComponents(
      original.map((entry) => {
        if (entry.descriptor.id !== connector || entry.descriptor.type !== "connector") return entry;
        const updated = structuredClone(entry);
        const props = updated.descriptor.properties;
        props.pins = ["C", "A"];
        for (const role of ["wireSide", "latchSide", "topSide"] as const) {
          const view = props[role] as ConnectorProjection | undefined;
          for (const contact of view?.contacts ?? []) if (contact.label === "B") contact.label = "C";
        }
        return updated;
      }),
    );
    store.load(JSON.parse(serializeDoc(saved)), { reason: "reload" });
    expect(store.doc.connectorTypes?.[0]?.pins).toEqual(["C", "A"]);
    expect(store.doc.nodes).toEqual(saved.nodes);
    expect(store.doc.contacts).toEqual(saved.contacts);
    expect(store.doc.wires).toEqual(saved.wires);
    expect(store.doc.tables.filter(({ kind }) => kind === "table")).toEqual(
      saved.tables.filter(({ kind }) => kind === "table"),
    );
    expect(connectorTypeConflicts(store.doc)).toContainEqual(
      expect.objectContaining({ pin: "B", wireId: saved.wires![0]!.id }),
    );
    expect(connectorTypeConflicts(store.doc)).toContainEqual(expect.objectContaining({ pin: "C" }));
    expect(store.edit((doc) => void (doc.meta.title = "Edited with existing conflict"))).toBe(true);
    expect(store.doc.wires).toEqual(saved.wires);
  });

  it("completes only missing terminal views for matching saved parts", () => {
    const current = componentSnapshot(terminal)!;
    const missing = { ...current, views: {} };
    delete missing.artwork;
    const partial = {
      ...current,
      id: `${terminal}~2`,
      sourceComponentId: terminal,
      name: { en: "Saved name", ru: "Saved name", it: "Saved name" },
      views: { side: "saved-side.svg" },
      artwork: { side: "<svg><!-- saved side --></svg>" },
    };
    const changed = {
      ...missing,
      id: `${terminal}~3`,
      sourceComponentId: terminal,
      properties: { ...(current.properties as Record<string, unknown>), nominalDiameterMm: 5 },
    };
    const differentView = {
      ...missing,
      id: `${terminal}~4`,
      sourceComponentId: terminal,
      views: { side: "other-side.svg" },
      artwork: {},
    };
    const saved = {
      ...emptyDoc(),
      componentAssignments: true as const,
      components: [missing, partial, changed, differentView],
    };
    const store = new Store();
    store.load(saved, { reason: "restore" });
    expect(store.doc.components).toEqual(saved.components);
    store.load(saved, { reason: "open" });
    expect(store.doc.components).toEqual([
      current,
      {
        ...partial,
        views: { ...(current.views as Record<string, string>), ...partial.views },
        artwork: { ...current.artwork, ...partial.artwork },
      },
      changed,
      {
        ...differentView,
        views: { ...(current.views as Record<string, string>), ...differentView.views },
        artwork: { top: current.artwork!.top },
      },
    ]);
  });

  it("leaves approved revision snapshots intact when the library changes", async () => {
    const store = storeWithConnector();
    const release = await prepareReleaseSnapshot(store.doc, "B", "Engineer", "en");
    updateArtwork(connector);
    store.load(JSON.parse(release.text), { reason: "open" });
    expect(store.readOnly).toBe(true);
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(release.doc);
  });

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

  it("recovers a referenced heat-shrink view from a different library component and makes it portable", () => {
    const raw = drawingWithShrink();
    const store = new Store();
    store.load(raw);
    const expected = { ...legacyShrink(), artwork: shrinkSource.artwork };
    expect(store.doc.components?.find(({ id }) => id === shrinkId)).toEqual(expected);
    expect(raw.components?.[0]?.artwork).toBeUndefined();
    const saved = serializeDoc(store.doc);
    setLibraryComponents([]);
    store.load(JSON.parse(saved));
    expect(store.doc.components?.find(({ id }) => id === shrinkId)).toEqual(expected);
    expect(store.doc.nodes[0]?.endProtection?.contacts[0]?.heatShrink?.productId).toBe(shrinkId);
    expect(serializeDoc(store.doc)).toBe(saved);
  });

  it("recovers only unambiguous heat-shrink views with the exact saved role and file name", () => {
    const extra = structuredClone(shrinkSource);
    extra.descriptor.id = "another-shrink";
    setLibraryComponents([...original, extra]);
    expect(normalizeDoc(drawingWithShrink()).components?.[0]?.artwork).toEqual(shrinkSource.artwork);

    extra.artwork.preview += "\n<!-- different view -->";
    setLibraryComponents([...original, extra]);
    expect(normalizeDoc(drawingWithShrink()).components?.[0]?.artwork).toBeUndefined();

    const file = (legacyShrink().views as { preview: string }).preview;
    const otherType = structuredClone(original.find(({ descriptor }) => descriptor.type === "terminal")!);
    otherType.descriptor.id = "another-terminal";
    otherType.descriptor.views = { preview: file };
    otherType.artwork = extra.artwork;
    setLibraryComponents([...original, otherType]);
    expect(normalizeDoc(drawingWithShrink()).components?.[0]?.artwork).toEqual(shrinkSource.artwork);

    const missing = { ...legacyShrink(), views: { preview: "missing.svg" } };
    const wrongRole = { ...legacyShrink(), views: { side: file } };
    expect(normalizeDoc(drawingWithShrink(missing)).components?.[0]?.artwork).toBeUndefined();
    expect(normalizeDoc(drawingWithShrink(wrongRole)).components?.[0]?.artwork).toBeUndefined();
  });

  it("keeps saved artwork and recovers legacy raw drawings without changing their input", () => {
    const savedViews: Record<string, string>[] = [{}, { preview: "<svg><!-- user view --></svg>" }];
    for (const artwork of savedViews) {
      expect(
        normalizeDoc(drawingWithShrink({ ...legacyShrink(), artwork })).components?.[0]?.artwork,
      ).toEqual(artwork);
    }
    const raw = drawingWithShrink();
    delete raw.componentAssignments;
    const serialized = JSON.parse(serializeDoc(raw)) as HarnessDoc;
    expect(serialized.components?.[0]?.artwork).toEqual(shrinkSource.artwork);
    expect(raw.components?.[0]?.artwork).toBeUndefined();
  });

  it("does not recover a view into an open drawing just because a library becomes available", () => {
    setLibraryComponents([]);
    const store = new Store();
    store.load(drawingWithShrink());
    const before = serializeDoc(store.doc);
    setLibraryComponents(original);
    expect(serializeDoc(store.doc)).toBe(before);
    store.edit((doc) => {
      doc.meta.title = "Updated title";
    });
    expect(store.doc.components?.[0]?.artwork).toBeUndefined();
    store.load(JSON.parse(before));
    expect(store.doc.components?.[0]?.artwork).toEqual(shrinkSource.artwork);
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
