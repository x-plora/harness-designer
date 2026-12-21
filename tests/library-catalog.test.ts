import { afterEach, describe, expect, it } from "vitest";
import {
  componentById,
  componentSvg,
  componentViewPath,
  libraryComponents,
  setLibraryComponents,
  type LibraryEntry,
} from "@/core/component-library";
import {
  activeConnectorEndProtection,
  connectorEndTerminalChoices,
  connectorEndTargets,
  connectorTerminalChoices,
  setConnectorEndProtection,
  connectorEndProtectionProblems,
} from "@/core/connector-end-protection";
import {
  assignTypedConnector,
  builtInConnectorTypes,
  connectorTypeChoices,
  connectorTypeForTable,
  placeTypedConnector,
} from "@/core/connector-types";
import { normalizeDoc } from "@/core/doc";
import { junctionFittingProblems, setJunctionProtection } from "@/core/junction-fittings";
import {
  routeProtectionChoices,
  routeProtectionProduct,
  ROUTE_PROTECTION_CATALOGUE,
  setRouteProtection,
} from "@/core/protection";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { t } from "@/i18n";
import { Store } from "@/core/store";

// Capture the externally populated test catalog so updates in this suite never
// affect the other scenarios.
const original: LibraryEntry[] = libraryComponents.map((descriptor) => ({
  descriptor,
  directory:
    componentViewPath(descriptor.id, Object.keys(descriptor.views)[0] ?? "")?.split("/")[0] ??
    descriptor.type,
  artwork: Object.fromEntries(
    Object.keys(descriptor.views).map((role) => [role, componentSvg(descriptor.id, role)!]),
  ),
}));
afterEach(() => setLibraryComponents(original));

function updated(id: string, change: (entry: LibraryEntry) => void): void {
  setLibraryComponents(
    original.map((entry) => {
      if (entry.descriptor.id !== id) return entry;
      const next = structuredClone(entry);
      change(next);
      return next;
    }),
  );
}

describe("runtime component catalogs", () => {
  it("does not resolve existing missing assignments on a hot update until explicitly confirmed", () => {
    setLibraryComponents([]);
    const store = new Store();
    const fitting = { productId: "9806105", outletSegments: { A: "ja", B: "jb", C: "jc" } };
    const endProtection = { bootId: "5903-3724242-01", contacts: [{ contactId: "", terminalId: "G155" }] };
    store.load({
      version: 2,
      componentAssignments: true,
      nodes: [
        { id: "j", kind: "junction", junctionProtection: fitting },
        { id: "a", kind: "connector", name: "C1", style: "none", endProtection },
        { id: "b", kind: "connector", name: "C2", style: "plug" },
        { id: "c", kind: "connector", name: "C3" },
      ],
      segments: [
        { id: "ja", a: "j", b: "a", protection: ["4P910"], len: "100 mm" },
        { id: "jb", a: "j", b: "b", protection: ["4P904"], len: "100 mm" },
        { id: "jc", a: "j", b: "c", protection: ["4P910"], len: "100 mm" },
      ],
      tables: [
        {
          id: "tb",
          node: "b",
          title: "C2",
          kind: "table",
          head: ["Cavity", "Dest"],
          rows: [
            ["A", ""],
            ["B", ""],
          ],
          connectorTypeId: "delphi-15300027",
          housing: "Old housing name",
        },
      ],
    });
    const before = store.snapshot();
    const table = () => store.doc.tables.find(({ id }) => id === "tb")!;
    const specification = buildProtectionSpecification(store.doc);
    expect(specification.length).toBeGreaterThan(0);
    expect(specification.every(({ statuses }) => statuses.includes("unknownPart"))).toBe(true);
    expect(connectorTypeForTable(store.doc, table())).toBeUndefined();
    setLibraryComponents(original);
    expect(routeProtectionChoices(store.doc).some(({ id }) => id === "4P904")).toBe(true);
    expect(connectorTypeChoices(store.doc).some(({ id }) => id === "delphi-15300027")).toBe(true);
    expect(buildProtectionSpecification(store.doc)).toEqual(specification);
    expect(connectorTypeForTable(store.doc, table())).toBeUndefined();
    expect(store.edit(() => {})).toBe(false);
    expect(store.snapshot()).toEqual(before);
    expect(store.canUndo).toBe(false);

    expect(store.edit((doc) => void expect(setRouteProtection(doc, "ja", ["4P910"])).toBe(true))).toBe(true);
    expect(store.edit((doc) => void expect(setRouteProtection(doc, "jb", ["4P904"])).toBe(true))).toBe(true);
    expect(store.edit((doc) => void expect(setJunctionProtection(doc, "j", fitting)).toBe(true))).toBe(true);
    expect(junctionFittingProblems(store.doc)).toEqual([]);
    expect(
      store.edit((doc) => void expect(setConnectorEndProtection(doc, "a", endProtection)).toBe(true)),
    ).toBe(true);
    const typed = connectorTypeChoices(store.doc).find(({ id }) => id === "delphi-15300027")!;
    expect(
      store.edit(
        (doc) =>
          void expect(
            assignTypedConnector(
              doc,
              t,
              "C2",
              typed,
              new Map([
                ["A", "A"],
                ["B", "B"],
              ]),
            ),
          ).toBe(true),
      ),
    ).toBe(true);
    const assignedSpec = buildProtectionSpecification(store.doc);
    expect(assignedSpec.every(({ statuses }) => !statuses.includes("unknownPart"))).toBe(true);
    expect(connectorTypeForTable(store.doc, table())?.id).toBe(typed.id);
    setLibraryComponents([]);
    expect(buildProtectionSpecification(store.doc)).toEqual(assignedSpec);
    expect(connectorTypeForTable(store.doc, table())?.id).toBe(typed.id);
  });

  it("keeps existing route specifications while assigning a new version of the same conduit", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", kind: "connector" },
        { id: "b", kind: "connector" },
        { id: "c", kind: "connector" },
        { id: "d", kind: "connector" },
      ],
      segments: [
        { id: "s1", a: "a", b: "b", len: "100 mm" },
        { id: "s2", a: "c", b: "d", len: "200 mm" },
      ],
    });
    const old = componentById("4P904")!;
    expect(setRouteProtection(doc, "s1", [old.id])).toBe(true);
    updated(old.id, ({ descriptor }) => {
      descriptor.partNumber = "updated part";
      if (descriptor.type === "conduit") descriptor.properties.nominalNw = 8;
    });
    expect(ROUTE_PROTECTION_CATALOGUE.find(({ id }) => id === old.id)?.nominalNw).toBe(8);
    const current = routeProtectionChoices(doc).find(({ partNumber }) => partNumber === "updated part")!;
    expect(current.id).not.toBe(old.id);
    expect(setRouteProtection(doc, "s2", [current.id])).toBe(true);
    expect(routeProtectionChoices(doc).find(({ partNumber }) => partNumber === "updated part")?.id).toBe(
      current.id,
    );
    expect(routeProtectionProduct(doc, old.id)?.nominalNw).toBe(4.5);
    setLibraryComponents([]);
    expect(ROUTE_PROTECTION_CATALOGUE).toEqual([]);
    expect(
      buildProtectionSpecification(doc, { conduitAllowanceMm: 0 }).map(({ partNumber, quantity }) => [
        partNumber,
        quantity,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [old.partNumber, 0.1],
        ["updated part", 0.2],
      ]),
    );
    expect(routeProtectionChoices(doc)).toHaveLength(2);
    expect(setRouteProtection(doc, "s2", ["unknown"])).toBe(false);
  });

  it("distinguishes connectors even when a new release changes only artwork", () => {
    const doc = normalizeDoc({});
    const first = connectorTypeChoices(doc).find(({ id }) => id === "delphi-15300027")!;
    const old = placeTypedConnector(doc, t, first, { x: 0, y: 0 }, { x: 0, y: 0 });
    const originalArt = doc.components?.find(({ id }) => id === first.id)?.artwork;
    expect(originalArt).toBeDefined();
    updated(first.id, (entry) => {
      const role = Object.keys(entry.artwork)[0]!;
      entry.artwork[role] = entry.artwork[role]!.replace("</svg>", "<!--new revision--></svg>");
    });
    const current = connectorTypeChoices(doc).find(({ id }) => id.startsWith(`${first.id}~`))!;
    expect(current).toBeDefined();
    const next = placeTypedConnector(doc, t, current, { x: 100, y: 0 }, { x: 100, y: 0 });
    expect(old.table.connectorTypeId).toBe(first.id);
    expect(next.table.connectorTypeId).toBe(current.id);
    expect(doc.components?.find(({ id }) => id === first.id)?.artwork).toEqual(originalArt);
    expect(doc.components?.find(({ id }) => id === current.id)?.artwork).not.toEqual(originalArt);
    setLibraryComponents([]);
    expect(builtInConnectorTypes).toEqual([]);
    expect(connectorTypeChoices(doc).map(({ id }) => id)).toEqual([first.id, current.id]);
  });

  it("keeps the legacy dimension rule in a saved housing when library versions change", () => {
    const store = new Store();
    const relayId = "bosch-3334485008";
    const terminalId = "1/02497-06";
    updated(relayId, ({ descriptor }) => {
      if (descriptor.type === "connector") {
        delete descriptor.properties.compatibleTerminalIds;
        descriptor.properties.terminalSelection = { kind: "female", widthMm: 6.3 };
      }
    });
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
    expect(place(relayId, 0)).toBe(true);
    const oldNodeId = store.doc.nodes[0]!.id;
    const contactId = connectorEndTargets(store.doc, oldNodeId).find(
      ({ label }) => label === "30",
    )!.contactId;
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, oldNodeId, { contacts: [{ contactId, terminalId }] }),
      ),
    ).toBe(true);
    const before = buildProtectionSpecification(store.doc);
    updated(terminalId, ({ descriptor }) => {
      if (descriptor.type === "terminal") descriptor.properties.widthMm = 4.8;
    });
    const newTerminal = connectorTerminalChoices(store.doc).find(({ id }) =>
      id.startsWith(`${terminalId}~`),
    )!;
    expect(newTerminal).toBeDefined();
    expect(connectorEndTerminalChoices(store.doc, oldNodeId).map(({ id }) => id)).toContain(terminalId);
    expect(connectorEndTerminalChoices(store.doc, oldNodeId).map(({ id }) => id)).not.toContain(
      newTerminal.id,
    );
    expect(
      setConnectorEndProtection(store.doc, oldNodeId, {
        contacts: [{ contactId, terminalId: newTerminal.id }],
      }),
    ).toBe(false);
    expect(buildProtectionSpecification(store.doc)).toEqual(before);

    updated(relayId, ({ descriptor }) => {
      if (descriptor.type === "connector") {
        delete descriptor.properties.compatibleTerminalIds;
        descriptor.properties.terminalSelection = { kind: "female", widthMm: 4.8 };
      }
    });
    const nextRelay = connectorTypeChoices(store.doc).find(({ id }) => id.startsWith(`${relayId}~`))!;
    expect(nextRelay).toBeDefined();
    expect(place(nextRelay.id, 100)).toBe(true);
    const newNodeId = store.doc.nodes[1]!.id;
    expect(connectorEndTerminalChoices(store.doc, newNodeId)).toEqual([]);
    expect(connectorEndTerminalChoices(store.doc, oldNodeId).map(({ id }) => id)).toContain(terminalId);
    setLibraryComponents([]);
    expect(connectorEndTerminalChoices(store.doc, oldNodeId).map(({ id }) => id)).toEqual([terminalId]);
    expect(connectorEndTerminalChoices(store.doc, newNodeId)).toEqual([]);
    const oldNode = store.doc.nodes.find(({ id }) => id === oldNodeId)!;
    expect(activeConnectorEndProtection(store.doc, oldNode).contacts[0]?.terminal?.id).toBe(terminalId);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(buildProtectionSpecification(store.doc)).toEqual(before);
  });

  it("compares compatible source IDs while preserving distinct housing and terminal snapshots", () => {
    const store = new Store();
    const relayId = "bosch-3334485008";
    const terminalId = "1/02505-02";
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
    expect(place(relayId, 0)).toBe(true);
    const first = store.doc.nodes[0]!.id;
    const contactId = connectorEndTargets(store.doc, first)[0]!.contactId;
    expect(
      store.edit((doc) => setConnectorEndProtection(doc, first, { contacts: [{ contactId, terminalId }] })),
    ).toBe(true);
    updated(terminalId, ({ descriptor }) => {
      descriptor.partNumber = "updated part";
    });
    const currentTerminal = connectorTerminalChoices(store.doc).find(({ id }) =>
      id.startsWith(`${terminalId}~`),
    )!;
    expect(currentTerminal).toBeDefined();
    expect(connectorEndTerminalChoices(store.doc, first, contactId).map(({ id }) => id)).toEqual([
      terminalId,
      currentTerminal.id,
    ]);
    expect(
      store.edit((doc) =>
        setConnectorEndProtection(doc, first, { contacts: [{ contactId, terminalId: currentTerminal.id }] }),
      ),
    ).toBe(true);
    expect(
      activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts[0]?.terminal?.partNumber,
    ).toBe("updated part");
    const before = buildProtectionSpecification(store.doc);
    updated(relayId, ({ descriptor }) => {
      if (descriptor.type === "connector") descriptor.properties.compatibleTerminalIds = ["G155"];
    });
    const currentHousing = connectorTypeChoices(store.doc).find(({ id }) => id.startsWith(`${relayId}~`))!;
    expect(place(currentHousing.id, 100)).toBe(true);
    const second = store.doc.nodes[1]!.id;
    expect(connectorEndTerminalChoices(store.doc, second).map(({ id }) => id)).toEqual(["G155"]);
    expect(connectorEndTerminalChoices(store.doc, first).map(({ id }) => id)).toEqual([
      terminalId,
      currentTerminal.id,
    ]);
    setLibraryComponents([]);
    expect(connectorEndTerminalChoices(store.doc, second)).toEqual([]);
    expect(connectorEndTerminalChoices(store.doc, first).map(({ id }) => id)).toEqual([
      terminalId,
      currentTerminal.id,
    ]);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(buildProtectionSpecification(store.doc)).toEqual(before);
  });

  it("preserves fitting compatibility and terminal/insulator pairs without an installed library", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "j" },
        { id: "a", kind: "connector" },
        { id: "b", kind: "connector" },
        { id: "c", kind: "connector" },
      ],
      segments: [
        { id: "ja", a: "j", b: "a" },
        { id: "jb", a: "j", b: "b" },
        { id: "jc", a: "j", b: "c" },
      ],
    });
    setRouteProtection(doc, "ja", ["4P910"]);
    setRouteProtection(doc, "jb", ["4P904"]);
    setRouteProtection(doc, "jc", ["4P910"]);
    expect(
      setJunctionProtection(doc, "j", {
        productId: "9806105",
        outletSegments: { A: "ja", B: "jb", C: "jc" },
      }),
    ).toBe(true);
    expect(junctionFittingProblems(doc)).toEqual([]);
    expect(
      setConnectorEndProtection(doc, "a", {
        contacts: [{ contactId: "", terminalId: "G155", insulatorId: "G155-insulator" }],
      }),
    ).toBe(true);
    updated("G155", ({ descriptor }) => {
      descriptor.partNumber = "updated terminal";
    });
    const current = connectorTerminalChoices(doc).find(
      ({ partNumber }) => partNumber === "updated terminal",
    )!;
    expect(current.id).not.toBe("G155");
    expect(
      setConnectorEndProtection(doc, "b", {
        contacts: [{ contactId: "", terminalId: current.id, insulatorId: "G155-insulator" }],
      }),
    ).toBe(true);
    setLibraryComponents([]);
    expect(junctionFittingProblems(doc)).toEqual([]);
    expect(connectorEndProtectionProblems(doc)).toEqual([]);
    expect(
      buildProtectionSpecification(doc).find(({ productId }) => productId === "G155-insulator")?.quantity,
    ).toBe(2);
  });
});
