import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { findNode, findTable, tableColumns } from "@/core/doc";
import { connectorTerminalChoices } from "@/core/connector-end-protection";
import { connectorCatalogueChoices } from "@/core/connector-types";
import { buildSchematic } from "@/core/schematic";
import { prepareReleaseSnapshot } from "@/core/production-revision";
import { Store } from "@/core/store";
import { t } from "@/i18n";
import { deleteCatalogFlow, startingCatalogs } from "@/ui/catalog";
import { assignConnectorFromCatalogue, insertConnectorFromCatalogue } from "@/ui/connector-types";
import { openConnectorEndProtection } from "@/ui/connector-end-protection";
import { contextMenuItems, schematicMenuItems } from "@/ui/contextmenu";
import { openDialog } from "@/ui/dialogs";
import type { MenuItem } from "@/ui/menu";
import { editOnSheet } from "@/ui/sheet-edit";

vi.mock("@/ui/dialogs", async (original) => ({
  ...(await original<typeof import("@/ui/dialogs")>()),
  openDialog: vi.fn(),
}));

function appFor(input: unknown) {
  const store = new Store();
  store.load(input);
  const app = {
    store,
    t: vi.fn(t),
    get doc() {
      return store.doc;
    },
    dialogs: { confirm: vi.fn().mockResolvedValue(true) },
    toast: { show: vi.fn(), error: vi.fn() },
    renderer: { entityBBox: () => undefined },
    refreshProps: vi.fn(),
  } as unknown as AppContext;
  return { app, store };
}

const labels = (items: MenuItem[]): string[] =>
  items.flatMap((item) => ("label" in item ? [item.label] : []));

function componentFixture() {
  return appFor({
    nodes: [{ id: "c1", kind: "connector", name: "C1", x: 0, y: 0 }],
    tables: [
      {
        id: "cavities",
        kind: "table",
        title: "C1",
        node: "c1",
        x: 50,
        y: 50,
        housing: "Custom housing",
        head: ["Cavity", "To", "Termination"],
        rows: [["1", "", ""]],
      },
      {
        id: "housing-report",
        kind: "housings",
        title: "Housings",
        x: 400,
        y: 50,
        head: [
          "Name",
          "Cavities",
          "Part number",
          "Manufacturer",
          "Series",
          "Form",
          "Description",
          "Quantity",
          "Where used",
        ],
        rows: [["Custom housing", "1", "X-1"]],
      },
      {
        id: "orphan",
        kind: "table",
        title: "C2",
        x: 200,
        y: 50,
        head: ["Cavity", "To", "Termination"],
        rows: [["1", "", ""]],
      },
    ],
  });
}

describe("unified component menus", () => {
  beforeEach(() => vi.mocked(openDialog).mockReset());

  it("keeps only selection, copying and navigation in the menus of an approved drawing", async () => {
    const { app, store } = appFor({
      nodes: [{ id: "c1", kind: "connector", name: "C1", x: 0, y: 0 }],
      tables: [
        { id: "cavities", kind: "table", title: "C1", node: "c1", head: ["Cavity", "To"], rows: [["1", ""]] },
      ],
    });
    const release = await prepareReleaseSnapshot(store.doc, "B", "Engineer", "en");
    store.load(release.doc);
    const world = { x: 0, y: 0 };
    const node = { type: "node", id: "c1" } as const;
    const table = { type: "table", id: "cavities" } as const;
    store.select(node);
    const nodeMenu = contextMenuItems(app, node, world);
    expect(labels(nodeMenu)).toEqual([t("menu.selectLinkedTable"), t("menu.copy")]);
    const selectTable = nodeMenu.find(
      (item) => "label" in item && item.label === t("menu.selectLinkedTable"),
    );
    if (selectTable && "run" in selectTable) selectTable.run();
    expect(store.selection).toEqual(table);
    expect(labels(contextMenuItems(app, table, world, { row: 0, col: 0 }))).toEqual([
      t("menu.selectLinkedNode"),
      t("menu.copy"),
    ]);
    expect(labels(contextMenuItems(app, null, world))).toEqual([t("menu.fitView"), t("cmd.guide")]);
    expect(
      labels(schematicMenuItems(app, { kind: "box", name: "C1", nodeId: "c1", hasTable: true })),
    ).toEqual([t("menu.zoomToFit")]);
    expect(editOnSheet(app, { selection: table, row: 0, col: 0 })).toBe(false);
    expect(openDialog).not.toHaveBeenCalled();
  });

  it("offers the same two assignments for both views and a linked cavity table", () => {
    const { app, store } = componentFixture();
    const point = { x: 0, y: 0 };
    const termination = tableColumns(findTable(store.doc, "cavities")!).termination!;
    const menus = [
      contextMenuItems(app, { type: "node", id: "c1" }, point),
      schematicMenuItems(app, { kind: "box", name: "C1", nodeId: "c1", hasTable: true }),
      contextMenuItems(app, { type: "table", id: "cavities" }, point, { row: 0, col: termination }),
    ] as const;
    for (const items of menus) {
      const actions = labels(items);
      expect(actions.filter((label) => label === t("connectorTypes.assign"))).toHaveLength(1);
      expect(actions.filter((label) => label === t("connectorEnd.title"))).toHaveLength(1);
    }
    expect(app.t).not.toHaveBeenCalledWith("menu.housing");
    expect(app.t).not.toHaveBeenCalledWith("menu.termination");
    expect(app.t).not.toHaveBeenCalledWith("menu.addTerminationColumn");
    expect(labels(menus[2])).not.toContain(t("menu.editCell"));
  });

  it("offers linking first for a cavity table without a physical node", () => {
    const { app } = componentFixture();
    const actions = labels(contextMenuItems(app, { type: "table", id: "orphan" }, { x: 0, y: 0 }));
    expect(actions).toContain(t("menu.linkToConnector"));
    expect(actions).not.toContain(t("connectorTypes.assign"));
    expect(actions).not.toContain(t("connectorEnd.title"));
  });

  it("disallows editing derived component rows and deletes the report only", async () => {
    const { app, store } = componentFixture();
    const id = "housing-report";
    const assignment = findTable(store.doc, "cavities")?.connectorTypeId;
    expect(assignment).toBeTruthy();
    expect(labels(contextMenuItems(app, { type: "table", id }, { x: 0, y: 0 }, { row: 0, col: 0 }))).toEqual([
      t("menu.renameTitle"),
      t("menu.deleteTable"),
    ]);
    expect(editOnSheet(app, { selection: { type: "table", id }, row: 0, col: 0 })).toBe(false);
    expect(await deleteCatalogFlow(app, id)).toBe(true);
    expect(findTable(store.doc, id)).toBeUndefined();
    expect(findTable(store.doc, "cavities")?.connectorTypeId).toBe(assignment);
    expect(store.undo()).toBe(true);
    expect(findTable(store.doc, id)).toBeDefined();
  });

  it("starts new reports without fictional component entries", () => {
    const { app } = appFor({});
    expect(startingCatalogs(app).map((table) => table.rows)).toEqual([[], []]);
  });

  it("selects the assigned housing by default and clears it in one undo step when choosing None", async () => {
    const { app, store } = componentFixture();
    const before = JSON.stringify(store.doc);
    const table = findTable(store.doc, "cavities")!;
    vi.mocked(openDialog).mockImplementationOnce((config) => {
      expect(config.confirmValue()).toMatchObject({ id: table.connectorTypeId });
      return Promise.resolve("none");
    });
    await assignConnectorFromCatalogue(app, "c1");
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(findTable(store.doc, "cavities")?.connectorTypeId).toBeUndefined();
    expect(findTable(store.doc, "cavities")?.rows).toEqual(table.rows);
    expect(findNode(store.doc, "c1")?.style).toBe("none");
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it("confirms the default None for an untyped terminal end and distinguishes it from cancellation", async () => {
    const { app, store } = appFor({ nodes: [{ id: "free", kind: "junction", x: 10, y: 20 }] });
    const before = JSON.stringify(store.doc);
    vi.mocked(openDialog).mockImplementationOnce((config) => {
      expect(config.confirmValue()).toBe("none");
      return Promise.resolve(config.cancelValue());
    });
    await assignConnectorFromCatalogue(app, "free");
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);

    vi.mocked(openDialog)
      .mockReset()
      .mockImplementationOnce((config) => {
        expect(config.canConfirm?.()).toBe(true);
        return Promise.resolve(config.confirmValue());
      });
    await assignConnectorFromCatalogue(app, "free");
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(findNode(store.doc, "free")).toMatchObject({ kind: "connector", name: "C1", style: "none" });
    expect(store.doc.tables).toEqual([]);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it("does not offer None as the default choice when inserting from the catalogue", async () => {
    const { app, store } = appFor({});
    const before = JSON.stringify(store.doc);
    const first = connectorCatalogueChoices(store.doc)[0]!;
    vi.mocked(openDialog).mockImplementationOnce((config) => {
      expect(config.confirmValue()).toMatchObject({ id: first.id });
      return Promise.resolve(config.cancelValue());
    });
    await insertConnectorFromCatalogue(app);
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(store.doc)).toBe(before);
  });

  it("does not clear a housing when the document changed while None was being chosen", async () => {
    const { app, store } = componentFixture();
    const assignment = findTable(store.doc, "cavities")?.connectorTypeId;
    let current = "";
    vi.mocked(openDialog).mockImplementationOnce(() => {
      store.edit((doc) => {
        findNode(doc, "c1")!.x = 25;
      });
      current = JSON.stringify(store.doc);
      return Promise.resolve("none");
    });
    await assignConnectorFromCatalogue(app, "c1");
    expect(app.toast.error).toHaveBeenCalledWith(t("connectorTypes.assignmentUnavailable"));
    expect(findTable(store.doc, "cavities")?.connectorTypeId).toBe(assignment);
    expect(JSON.stringify(store.doc)).toBe(current);
  });

  it("creates a part and assigns it to a new terminal end in the same undo step", async () => {
    const { app, store } = appFor({ nodes: [{ id: "free", kind: "junction", x: 10, y: 20 }] });
    const before = JSON.stringify(store.doc);
    vi.mocked(openDialog)
      .mockResolvedValueOnce("new")
      .mockResolvedValueOnce({
        values: { name: "User connector", partNumber: "X-101", cavities: "4" },
        symbol: "plug",
      });
    await assignConnectorFromCatalogue(app, "free");
    const part = store.doc.components?.find((entry) => entry.partNumber === "X-101");
    expect(part).toBeDefined();
    expect(findNode(store.doc, "free")?.kind).toBe("connector");
    expect(store.doc.tables.find((entry) => entry.node === "free")?.connectorTypeId).toBe(part?.id);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it("does not convert a free end or save a custom part when creation is cancelled", async () => {
    const { app, store } = appFor({ nodes: [{ id: "free", kind: "junction", x: 10, y: 20 }] });
    const before = JSON.stringify(store.doc);
    vi.mocked(openDialog).mockResolvedValueOnce("new").mockResolvedValueOnce(null);
    await assignConnectorFromCatalogue(app, "free");
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it("names a free end when a real terminal is assigned, using the next free connector name in the same undo", async () => {
    const { app, store } = appFor({
      nodes: [
        { id: "free", kind: "connector", style: "none", x: 10, y: 20 },
        { id: "c1", kind: "connector", name: "C1" },
      ],
      tables: [{ id: "reserved", kind: "table", title: "C2", head: ["Cavity", "To"], rows: [["1", ""]] }],
    });
    const before = JSON.stringify(store.doc);
    const terminal = connectorTerminalChoices(store.doc).find((part) => part.kind === "ring")!;
    vi.mocked(openDialog).mockResolvedValueOnce({ contacts: [{ contactId: "", terminalId: terminal.id }] });
    await openConnectorEndProtection(app, "free", store.doc);
    expect(findNode(store.doc, "free")?.name).toBe("C3");
    expect(findNode(store.doc, "free")?.style).toBe("ring");
    expect(buildSchematic(store.doc).byName.has("C3")).toBe(true);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it("keeps an existing name when assigning a terminal and a bare free end unnamed when confirming no parts", async () => {
    const { app, store } = appFor({
      nodes: [
        { id: "named", kind: "connector", name: "A", style: "none" },
        { id: "free", kind: "connector", style: "none" },
      ],
    });
    const terminal = connectorTerminalChoices(store.doc).find((part) => part.kind === "ring")!;
    vi.mocked(openDialog).mockResolvedValueOnce({ contacts: [{ contactId: "", terminalId: terminal.id }] });
    await openConnectorEndProtection(app, "named", store.doc);
    expect(findNode(store.doc, "named")?.name).toBe("A");
    vi.mocked(openDialog).mockResolvedValueOnce(null);
    await openConnectorEndProtection(app, "free", store.doc);
    expect(findNode(store.doc, "free")?.name).toBe("");
  });

  it("refuses the free-table selection when that table was linked while the picker was open", async () => {
    const { app, store } = appFor({
      nodes: [
        { id: "free", kind: "junction" },
        { id: "other", kind: "connector", name: "B" },
      ],
      tables: [{ id: "orphan", kind: "table", title: "A", head: ["Cavity", "To"], rows: [["1", ""]] }],
    });
    let choose!: (value: { type: "pick"; key: string }) => void;
    vi.mocked(openDialog).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          choose = resolve;
        }),
    );
    const action = contextMenuItems(app, { type: "node", id: "free" }, { x: 0, y: 0 }).find(
      (entry) => "label" in entry && entry.label === `○ ${t("menu.connector")}`,
    );
    expect(action && "run" in action).toBe(true);
    if (action && "run" in action) action.run();
    store.edit((doc) => {
      findTable(doc, "orphan")!.node = "other";
    });
    const current = JSON.stringify(store.doc);
    choose({ type: "pick", key: "orphan" });
    await vi.waitFor(() =>
      expect(app.toast.error).toHaveBeenCalledWith(t("connectorTypes.assignmentUnavailable")),
    );
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(store.doc)).toBe(current);
  });

  it("opens pin mapping for a protected bare end even without wires or a cavity table; cancelling is atomic", async () => {
    const { app, store } = appFor({ nodes: [{ id: "free", kind: "connector", name: "C1", style: "none" }] });
    const terminal = connectorTerminalChoices(store.doc).find((part) => part.kind === "ring")!;
    vi.mocked(openDialog).mockResolvedValueOnce({ contacts: [{ contactId: "", terminalId: terminal.id }] });
    await openConnectorEndProtection(app, "free", store.doc);
    const before = JSON.stringify(store.doc);
    const choice = connectorCatalogueChoices(store.doc).find((part) => !("legacy" in part))!;
    vi.mocked(openDialog).mockReset().mockResolvedValueOnce(choice).mockResolvedValueOnce(null);
    await assignConnectorFromCatalogue(app, "free");
    expect(openDialog).toHaveBeenCalledTimes(2);
    expect(openDialog).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ title: t("connectorTypes.assignmentTitle") }),
    );
    expect(JSON.stringify(store.doc)).toBe(before);
  });
});
