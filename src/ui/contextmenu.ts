/**
 * Right-click menu entries, built for whatever was clicked.
 *
 * The menu is the editor's command centre: it gathers the actions that, in a
 * properties panel, would sit far from where the user is actually working.
 * Every action touching the document goes through `store.edit`, so it stays a
 * single undo step.
 */
import {
  addBend,
  addInline,
  createJunction,
  deleteEntity,
  findInline,
  findNode,
  findSegment,
  findTable,
  isTerminalNode,
  mateConnectors,
  mateOf,
  mergeNodes,
  tableColumns,
  removeBend,
  segmentPath,
  unmateConnector,
  nodeForTable,
  ownerName,
  renameNode,
  segmentEnds,
  splitSegment,
  tableForNode,
  isAutoLinkEnabled,
  isCavityTable,
  spliceNode,
} from "@/core/doc";
import { isCatalog } from "@/core/catalog";
import {
  equipmentAtConnector,
  equipmentForNode,
  equipmentForSegment,
  isCableEquipmentInstance,
  isEquipmentBodyTable,
} from "@/core/equipment";
import { activeConnectorEndProtection, hasConnectorEndMergeConflict } from "@/core/connector-end-protection";
import { nextConnectorName } from "@/core/connector-types";
import { linkCavityTable } from "@/core/rewire";
import { cavityTable, cavityTableFor } from "@/core/factories";
import { normalizeFormboardLengths, normalizeSegmentLength, scaleFormboard } from "@/core/formboard-geometry";
import { GRID, projectPolyline, projectT, snapTo } from "@/core/geometry";
import { freeSpot } from "@/core/overlap";
import { hasJunctionFittingMergeConflict } from "@/core/junction-fittings";
import { setUnconfirmedLength } from "@/core/length";
import {
  protectedRouteSegments,
  routeProtectionMergeState,
  routeProtectionSplitState,
} from "@/core/protection";
import type { RouteProtectionSplitChoice } from "@/core/protection";
import { visibleConnectorSymbols } from "@/render/connectors";
import { heldClipping, pasteHeldAt } from "./clipboard";
import { deleteCatalogFlow, pickFreeTable } from "./catalog";
import { pickFreeColor } from "./colorpicker";
import { menuContributors, openMenu } from "./menu";
import type { MenuItem } from "./menu";
import { parseCsv } from "@/core/wirelist";
import { standardizeCavityTable } from "@/core/cavity-table";
import { TITLE_ROW } from "@/render/tables";
import { placeTable, tellPlacedFar } from "./insert";
import { canEditJunctionFitting, openJunctionFitting } from "./junction-fittings";
import {
  chooseMergeProtection,
  chooseSplitProtection,
  openRouteProtection,
  protectionSnapshot,
} from "./route-protection";
import { editOnSheet } from "./sheet-edit";
import { connectorEndTargetForRow, openConnectorEndProtection } from "./connector-end-protection";
import { deleteConnectorFlow } from "./connector-delete";
import { openWireImport } from "./wire-import";
import { assignConnectorFromCatalogue, insertConnectorFromCatalogue } from "./connector-types";
import {
  combineEquipmentCables,
  deleteEquipmentFlow,
  detachEquipmentCableFlow,
  editEquipmentLength,
  editEquipmentName,
  insertEquipmentFromCatalogue,
  selectedSourceCable,
} from "./equipment";
import type { SchematicMenuTarget } from "./schematic";
import type { AppContext } from "@/app/context";
import type { EntityType, HarnessDoc, Point, Selection } from "@/core/types";

/** The cell the right click landed on, when the target is a table. */
export interface MenuCell {
  row: number;
  col: number;
}

export function contextMenuItems(
  app: AppContext,
  target: Selection | null,
  world: Point,
  cell?: MenuCell,
  bendIndex?: number,
): MenuItem[] {
  if (app.store.readOnly) {
    const items: MenuItem[] = [{ header: app.t("file.error.revisionReadOnly") }];
    if (target?.type === "node") {
      const linked = tableForNode(app.doc, target.id);
      if (linked && !isEquipmentBodyTable(app.doc, linked.id))
        items.push(selectLinked(app, "table", linked.id));
    } else if (target?.type === "table") {
      const table = findTable(app.doc, target.id);
      const linked = table && nodeForTable(app.doc, table);
      if (linked) items.push(selectLinked(app, "node", linked.id));
    }
    if (!target) {
      items.push(
        { label: app.t("menu.fitView"), shortcut: "F", run: () => app.renderer.fitView() },
        { label: app.t("cmd.guide"), shortcut: "F1", run: () => app.showGuide() },
      );
    }
    items.push(...clipboardItems(app, target, world));
    return items;
  }
  const items = target ? itemsForTarget(app, target, world, cell, bendIndex) : backgroundItems(app, world);
  // Copying and pasting are about the pointer, not about what was clicked, so
  // they belong to every menu and always at the end of it, in one place the eye
  // learns rather than in four different ones.
  const both = clipboardItems(app, target, world);
  if (both.length) items.push({ separator: true }, ...both);
  const contributed = contributedItems(app, target, world);
  if (contributed.length) items.push({ separator: true }, ...contributed);
  return items;
}

/** Copy what was clicked, and put down what is held, exactly where the click was. */
function clipboardItems(app: AppContext, target: Selection | null, world: Point): MenuItem[] {
  const t = app.t;
  const items: MenuItem[] = [];
  // the right click has already put what it hit into the selection, keeping any
  // group that was gathered around it, so the command copies exactly that
  const table = target?.type === "table" ? findTable(app.doc, target.id) : undefined;
  if (target && !(table && (table.kind === "title" || isCatalog(table)))) {
    const group = app.store.selected().length;
    items.push({
      label: group > 1 ? t("menu.copyMany", { n: group }) : t("menu.copy"),
      shortcut: "Ctrl+C",
      run: () => app.commands.run("edit.copy"),
    });
  }
  if (!app.store.readOnly && heldClipping()) {
    items.push({ label: t("menu.pasteHere"), shortcut: "Ctrl+V", run: () => pasteHeldAt(app, world) });
  }
  return items;
}

/** Reveals a connector or its linked table without changing the document. */
function selectLinked(app: AppContext, type: "node" | "table", id: string): MenuItem {
  return {
    label: app.t(type === "table" ? "menu.selectLinkedTable" : "menu.selectLinkedNode"),
    run: () => app.store.select({ type, id }),
  };
}

/** If the element is gone, the document having changed under the menu, fall back to the sheet. */
function itemsForTarget(
  app: AppContext,
  target: Selection,
  world: Point,
  cell?: MenuCell,
  bendIndex?: number,
): MenuItem[] {
  switch (target.type) {
    case "node":
      return findNode(app.doc, target.id) ? nodeItems(app, target.id) : backgroundItems(app, world);
    case "segment":
      return findSegment(app.doc, target.id)
        ? segmentItems(app, target.id, world, bendIndex)
        : backgroundItems(app, world);
    case "inline":
      return findInline(app.doc, target.id) ? inlineItems(app, target.id) : backgroundItems(app, world);
    case "table":
      return findTable(app.doc, target.id)
        ? tableItems(app, target.id, cell?.row, cell?.col)
        : backgroundItems(app, world);
    default:
      return backgroundItems(app, world);
  }
}

/* ============================ schematic ============================ */

/**
 * The right-click menu of the schematic for what is not a wire: the background
 * offers the view, and a connector or a splice offers to be deleted.
 */
export function schematicMenuItems(app: AppContext, target: SchematicMenuTarget): MenuItem[] {
  const t = app.t;
  if (app.store.readOnly) {
    return [
      { header: t("file.error.revisionReadOnly") },
      ...(target.kind === "box" ? [{ header: target.name }] : []),
      { label: t("menu.zoomToFit"), shortcut: "F", run: () => app.schematic.fitView() },
    ];
  }
  if (target.kind === "background") {
    return [
      { label: t("menu.zoomToFit"), shortcut: "F", run: () => app.schematic.fitView() },
      { label: t("connectorTypes.insert"), run: () => void insertConnectorFromCatalogue(app, target.at) },
    ];
  }
  const node = target.nodeId ? findNode(app.doc, target.nodeId) : undefined;
  const equipment = node && equipmentForNode(app.doc, node.id);
  if (equipment) {
    return [{ header: target.name }, ...nodeItems(app, node.id)];
  }
  // a name with no node on the sheet is a splice unless it has a cavity table to be the connector's
  const splice = node ? node.style === "splice" : !target.hasTable;
  return [
    { header: target.name },
    {
      label: t(splice ? "menu.deleteSplice" : "menu.deleteConnector"),
      danger: true,
      run: () => void deleteConnectorFlow(app, target.name, target.nodeId, splice, target.hasTable === true),
    },
    ...(node?.kind === "connector" && !splice
      ? [
          { label: t("connectorTypes.assign"), run: () => void assignConnectorFromCatalogue(app, node.id) },
          {
            label: t("connectorEnd.title"),
            run: () => void openConnectorEndProtection(app, node.id, app.doc),
          },
        ]
      : []),
  ];
}

/* ============================ node ============================ */

function nodeItems(app: AppContext, id: string): MenuItem[] {
  const t = app.t;
  const items: MenuItem[] = [];

  // The action the group was gathered for comes first, and only while there is
  // a group: an entry that is greyed out nine times out of ten teaches nothing
  // about how to reach the tenth.
  const group = selectedNodes(app, id);
  const equipment = equipmentForNode(app.doc, id);
  const attached = equipmentAtConnector(app.doc, id);
  if (selectedSourceCable(app, id)) {
    items.push({ label: t("equipment.shared.merge"), run: () => void combineEquipmentCables(app, id) });
  }
  if (group.length > 1 && !group.some((nodeId) => equipmentForNode(app.doc, nodeId))) {
    const opened = app.doc;
    items.push({
      label: t("menu.mergeNodes", { n: group.length }),
      run: () => void mergeSelectedNodes(app, group, id, opened),
    });
  }
  if (
    group.length === 2 &&
    !group.some((nodeId) => equipmentForNode(app.doc, nodeId)?.equipmentNodeId === nodeId)
  ) {
    const [a, b] = group as [string, string];
    items.push({ label: t("menu.mateConnectors"), run: () => mateFlow(app, a, b) });
  }
  const joined = mateOf(app.doc, id);
  if (joined) {
    items.push({
      label: t("menu.unmateConnector", { name: joined.name || t("validate.nodeUnnamed") }),
      run: () => editDoc(app, (doc) => void unmateConnector(doc, id), "unmate"),
    });
  }
  if (items.length) items.push({ separator: true });

  if (equipment) {
    const body = equipment.equipmentNodeId === id;
    const cable = isCableEquipmentInstance(equipment) ? equipment : undefined;
    const shared = attached.length > 1;
    if (cable) {
      if (!shared)
        items.push({
          label: t("equipment.actualLength"),
          run: () => void editEquipmentLength(app, equipment.id),
        });
      if (body) {
        items.push({
          label: t("equipment.displayName"),
          run: () => void editEquipmentName(app, equipment.id),
        });
        if (equipmentAtConnector(app.doc, cable.cableEndNodeId).length > 1)
          items.push({
            label: t("equipment.shared.detach"),
            run: () => detachEquipmentCableFlow(app, equipment.id),
          });
      } else {
        items.push(
          { label: t("connectorTypes.assign"), run: () => void assignConnectorFromCatalogue(app, id) },
          { label: t("connectorEnd.title"), run: () => void openConnectorEndProtection(app, id, app.doc) },
        );
      }
    } else {
      items.push(
        { label: t("equipment.displayName"), run: () => void editEquipmentName(app, equipment.id) },
        { label: t("connectorEnd.title"), run: () => void openConnectorEndProtection(app, id, app.doc) },
      );
    }
    items.push(
      { label: t(body ? "equipment.designation" : "menu.rename"), run: () => void renameFlow(app, id) },
      {
        label: t("menu.noteRefs"),
        run: () =>
          void textFlow(
            app,
            "dialog.refs",
            () => findNode(app.doc, id)?.refs ?? "",
            (doc, value) => {
              const node = findNode(doc, id);
              if (node) node.refs = value.trim();
            },
          ),
      },
    );
    const linked = tableForNode(app.doc, id);
    if (linked && !isEquipmentBodyTable(app.doc, linked.id))
      items.push(selectLinked(app, "table", linked.id));
    items.push(
      { label: t("menu.coordinates"), run: () => void coordinatesFlow(app, id) },
      { separator: true },
      {
        label: t(shared ? "menu.deleteConnector" : "equipment.deleteTitle"),
        danger: true,
        run: () =>
          shared
            ? app.toast.error(t("equipment.shared.deleteBlocked"))
            : void deleteEquipmentFlow(app, equipment.id),
      },
    );
    return items;
  }

  items.push({ label: t("menu.branchFrom"), shortcut: "B", run: () => startBranchFrom(app, id) });
  if (canEditJunctionFitting(app.doc, id)) {
    const opened = app.doc;
    items.push({ label: t("junctionFitting.title"), run: () => void openJunctionFitting(app, id, opened) });
  }
  const connector = findNode(app.doc, id);
  if (connector?.endProtection || (connector?.kind === "connector" && connector.style !== "splice")) {
    const opened = app.doc;
    items.push({
      label: t("connectorEnd.title"),
      run: () => void openConnectorEndProtection(app, id, opened),
    });
  }
  items.push({ separator: true });

  if (isTerminalNode(app.doc, id)) {
    const self = findNode(app.doc, id);
    const what = self?.kind !== "connector" ? "junction" : self.style === "splice" ? "splice" : "connector";
    // the one it is now says so, as the list of colours does
    const mark = (here: boolean): string => (here ? "● " : "○ ");

    items.push({ header: t("menu.terminalHeader") });
    items.push({
      label: mark(what === "junction") + t("menu.junction"),
      run: () => void makeJunction(app, id),
    });
    items.push({ label: mark(what === "splice") + t("menu.splice"), run: () => void makeSplice(app, id) });
    items.push({
      label: mark(what === "connector") + t("menu.connector"),
      run: () => void makeConnector(app, id),
    });
    items.push({ separator: true });

    // Assigned components determine the symbol. A free end needs no component,
    // and a saved user part without a known symbol can still use a generic one.
    const linkedTable = what === "connector" ? tableForNode(app.doc, id) : undefined;
    const assigned = linkedTable?.connectorTypeId || linkedTable?.housing;
    const terminalAssigned = self?.endProtection?.contacts.some((contact) => contact.terminalId);
    const terminal =
      self && activeConnectorEndProtection(app.doc, self).contacts.find((entry) => entry.terminal)?.terminal;
    const manualStyle = !assigned && terminal && !terminal.kind && !terminal.symbol;
    const freeEnd = !assigned && !terminalAssigned;
    if (what !== "splice" && (freeEnd || manualStyle)) {
      items.push({ header: t("menu.drawnAs") });
      for (const symbol of visibleConnectorSymbols()) {
        if (freeEnd ? symbol.id !== "none" : symbol.id === "none" || symbol.role !== "termination") continue;
        const here = self?.kind === "connector" && self.style === symbol.id;
        items.push({
          label: mark(here) + t(symbol.labelKey),
          run: () => setConnectorStyle(app, id, symbol.id),
        });
      }
      items.push({ separator: true });
    }

    // a plain junction has no name; the others are known by theirs
    if (what !== "junction") items.push({ label: t("menu.rename"), run: () => void renameFlow(app, id) });
    items.push({
      label: t("menu.noteRefs"),
      run: () =>
        void textFlow(
          app,
          "dialog.refs",
          () => findNode(app.doc, id)?.refs ?? "",
          (doc, value) => {
            const node = findNode(doc, id);
            if (node) node.refs = value.trim();
          },
        ),
    });

    // only a connector has a cavity table; a splice and a junction take none
    if (what === "connector") {
      items.push({
        label: t("connectorTypes.assign"),
        run: () => void assignConnectorFromCatalogue(app, id),
      });
      const linked = tableForNode(app.doc, id);
      if (linked) {
        items.push(selectLinked(app, "table", linked.id));
      } else {
        items.push({ label: t("menu.createCavityTable"), run: () => createCavityTable(app, id) });
      }
    }
    items.push({ separator: true });
  }

  items.push({ label: t("menu.coordinates"), run: () => void coordinatesFlow(app, id) });
  if (connector?.kind === "connector") {
    const splice = connector.style === "splice";
    items.push({
      label: t(splice ? "menu.deleteSplice" : "menu.deleteConnector"),
      danger: true,
      run: () => void deleteConnectorFlow(app, connector.name, id, splice, !!tableForNode(app.doc, id)),
    });
  } else {
    items.push({ label: t("menu.deleteNode"), danger: true, run: () => removeEntity(app, "node", id) });
  }
  return items;
}

/**
 * The nodes the menu should act on: those selected, provided the one clicked is
 * among them. Right-clicking outside the group has already replaced it, so this
 * only ever falls back when a menu outlives the selection it was built from.
 */
function selectedNodes(app: AppContext, id: string): string[] {
  const ids = app.store
    .selected()
    .filter((s) => s.type === "node" && findNode(app.doc, s.id))
    .map((s) => s.id);
  return ids.includes(id) ? ids : [id];
}

/**
 * Mates two connectors. It refuses on a node the bundle runs through, because a
 * joint is between two ends, and says so rather than doing nothing.
 */
function mateFlow(app: AppContext, a: string, b: string): void {
  if (!editDoc(app, (doc) => void mateConnectors(doc, a, b), "mate")) {
    app.toast.error(app.t("toast.mateRefused"));
    return;
  }
  const name = (id: string): string => findNode(app.doc, id)?.name || app.t("validate.nodeUnnamed");
  app.toast.show(app.t("toast.mated", { a: name(a), b: name(b) }));
}

async function mergeSelectedNodes(
  app: AppContext,
  ids: readonly string[],
  intoId: string,
  opened: HarnessDoc,
): Promise<void> {
  if (app.doc !== opened) {
    app.toast.error(app.t("routeProtection.stale"));
    return;
  }
  if (hasJunctionFittingMergeConflict(opened, ids, intoId)) {
    app.toast.error(app.t("toast.junctionProtectionMergeConflict"));
    return;
  }
  if (hasConnectorEndMergeConflict(opened, ids, intoId)) {
    app.toast.error(app.t("toast.connectorEndMergeConflict"));
    return;
  }
  const state = routeProtectionMergeState(opened, ids, intoId);
  let choices: ReadonlyMap<string, readonly string[]> | undefined;
  if (state?.groups.length) {
    const resolution = await chooseMergeProtection(app, ids, intoId, state);
    if (!resolution) return;
    if (!resolution.stillCurrent()) {
      app.toast.error(app.t("routeProtection.stale"));
      return;
    }
    choices = resolution.choices;
  }
  let merged = 0;
  const changed = editDoc(app, (doc) => (merged = mergeNodes(doc, ids, intoId, choices)), "merge-nodes");
  if (!changed || !merged) return;
  // the group is gone, and what is left is the one node it became
  app.store.select({ type: "node", id: intoId });
  app.toast.show(app.t("toast.nodesMerged", { n: merged + 1 }));
}

/** Exact coordinates: dragging is almost always enough, but not for dimensioning. */
async function coordinatesFlow(app: AppContext, id: string): Promise<void> {
  const node = findNode(app.doc, id);
  if (!node) return;
  const value = await app.dialogs.prompt({
    title: app.t("dialog.coordinates.title"),
    label: app.t("dialog.coordinates.label"),
    value: `${node.x}, ${node.y}`,
  });
  if (value === null) return;
  const parts = value
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map(Number);
  const [x, y] = parts;
  if (parts.length < 2 || !Number.isFinite(x) || !Number.isFinite(y)) return;
  editDoc(app, (doc) => {
    const target = findNode(doc, id);
    if (target) {
      target.x = x as number;
      target.y = y as number;
    }
  });
}

/**
 * Draws an unassigned end or a user component whose type has no known symbol.
 */
function setConnectorStyle(app: AppContext, id: string, style: string): void {
  editDoc(
    app,
    (doc) => {
      const node = findNode(doc, id);
      if (!node) return;
      node.kind = "connector";
      node.style = style;
    },
    "connector-style",
  );
}

/** A plain junction: a point the bundle ends at, with no name and no table. */
function makeJunction(app: AppContext, id: string): void {
  editDoc(
    app,
    (doc) => {
      const node = findNode(doc, id);
      if (node) node.kind = "junction";
    },
    "junction",
  );
}

/**
 * A splice has a name and joins the wires that reach it, and takes no cavity
 * table. A connector that had one stops owning it: the table stays on the
 * sheet, as a table of its own, and the splice is named afresh, because the old
 * name is what the table and the wires to it go by.
 */
async function makeSplice(app: AppContext, id: string): Promise<void> {
  const node = findNode(app.doc, id);
  if (!node) return;
  const table = node.kind === "connector" && node.style !== "splice" ? tableForNode(app.doc, id) : undefined;
  if (table) {
    const ok = await app.dialogs.confirm({
      title: app.t("dialog.makeSplice.title", { name: node.name }),
      body: app.t("dialog.makeSplice.body", { name: node.name }),
      confirmLabel: app.t("dialog.confirm"),
    });
    if (!ok) return;
  }
  editDoc(app, (doc) => void spliceNode(doc, id), "splice");
}

/** Convert an end to a connector using the same component catalogue as assignment. */
async function makeConnector(app: AppContext, id: string): Promise<void> {
  const opened = app.doc;
  const node = findNode(opened, id);
  if (!node) return;
  if (node.kind === "connector" && node.style !== "splice" && tableForNode(opened, id)) return;

  const free = opened.tables.filter((table) => isCavityTable(table) && !nodeForTable(opened, table));
  const nodeState = (): string =>
    JSON.stringify([findNode(opened, id), tableForNode(opened, id), isTerminalNode(opened, id)]);
  const originalNode = nodeState();
  const originalTables = new Map(free.map((table) => [table.id, JSON.stringify(table)]));
  const choice = free.length ? await pickFreeTable(app, free) : ({ type: "new" } as const);
  if (!choice) return;
  const selected = choice.type === "pick" ? findTable(opened, choice.key) : undefined;
  if (
    app.doc !== opened ||
    nodeState() !== originalNode ||
    (choice.type === "pick" &&
      (!selected ||
        nodeForTable(opened, selected) ||
        JSON.stringify(selected) !== originalTables.get(choice.key)))
  ) {
    app.toast.error(app.t("connectorTypes.assignmentUnavailable"));
    return;
  }
  await assignConnectorFromCatalogue(app, id, selected?.id);
}

async function renameFlow(app: AppContext, id: string): Promise<void> {
  const node = findNode(app.doc, id);
  if (!node) return;
  const body = equipmentForNode(app.doc, id)?.equipmentNodeId === id;
  const value = await app.dialogs.prompt({
    title: app.t(body ? "equipment.designation" : "dialog.rename.title"),
    label: app.t(body ? "equipment.designation" : "dialog.rename.label"),
    value: node.name,
  });
  if (value === null) return;

  let updated = 0;
  const changed = editDoc(
    app,
    (doc) => {
      const target = findNode(doc, id);
      if (target) updated = renameNode(doc, target, value.trim());
    },
    "rename",
  );
  if (changed && updated > 0) app.toast.show(app.t("toast.renamedRefs", { n: updated }));
}

function createCavityTable(app: AppContext, id: string): void {
  let created = "";
  let far = false;
  const changed = editDoc(
    app,
    (doc) => {
      const node = findNode(doc, id);
      if (!node) return;
      const table = cavityTableFor(app.t, node, app.doc.wireUnit);
      table.x = snapTo(table.x, app.store.snapEnabled);
      table.y = snapTo(table.y, app.store.snapEnabled);
      far = placeTable(app, doc, table);
      created = table.id;
    },
    "add-table",
  );
  if (!changed || !created) return;
  app.store.select({ type: "table", id: created });
  if (far) tellPlacedFar(app, created);
}

/* ============================ branch ============================ */

function segmentItems(app: AppContext, id: string, world: Point, bendIndex?: number): MenuItem[] {
  const t = app.t;
  const opened = app.doc;
  const segment = findSegment(opened, id);
  const equipment = equipmentForSegment(opened, id);
  const path = segment && segmentPath(opened, segment);
  const anchor = path && projectPolyline(path, world) > 0.5 ? "b" : "a";
  const scale = opened.normalizationScale;
  return [
    equipment
      ? { label: t("equipment.actualLength"), run: () => void editEquipmentLength(app, equipment.id) }
      : {
          label: t("menu.length"),
          run: () =>
            void textFlow(
              app,
              "dialog.length",
              () => findSegment(app.doc, id)?.len ?? "",
              (doc, value) => {
                const segment = findSegment(doc, id);
                if (segment) setUnconfirmedLength(segment, value.trim());
              },
            ),
        },
    {
      label: t("menu.normalizeSegmentLength"),
      disabled: scale === undefined || !Number.isFinite(scale) || scale <= 0,
      run: () => {
        if (app.doc === opened && findSegment(opened, id) === segment) {
          void normalizeLengths(app, { id, anchor });
        }
      },
    },
    {
      label: t("menu.noteRefs"),
      run: () =>
        void textFlow(
          app,
          "dialog.refs",
          () => findSegment(app.doc, id)?.refs ?? "",
          (doc, value) => {
            const segment = findSegment(doc, id);
            if (segment) segment.refs = value.trim();
          },
        ),
    },
    {
      label: t("routeProtection.title"),
      run: () => {
        if (app.doc === opened) void openRouteProtection(app, id);
        else app.toast.error(t("routeProtection.stale"));
      },
    },
    { separator: true },
    ...bendItems(app, id, world, bendIndex),
    { label: t("menu.addInline"), run: () => addInlineAt(app, id, world) },
    ...(!equipment
      ? [{ label: t("menu.splitSegment"), run: () => void splitAt(app, id, world, opened) }]
      : []),
    ...(equipment && equipmentAtConnector(opened, equipment.cableEndNodeId).length > 1
      ? [{ label: t("equipment.shared.detach"), run: () => detachEquipmentCableFlow(app, equipment.id) }]
      : []),
    { separator: true },
    equipment
      ? {
          label: t("equipment.deleteTitle"),
          danger: true,
          run: () => void deleteEquipmentFlow(app, equipment.id),
        }
      : { label: t("menu.deleteSegment"), danger: true, run: () => removeEntity(app, "segment", id) },
  ];
}

/** How near the click has to land on a bend to be about that bend. */
const BEND_REACH = 12;

/**
 * Adding or taking away a bend.
 *
 * Which of the two is offered depends on whether the click landed on a bend
 * that is already there, because both at once on the same branch would mean
 * reading two nearly identical lines to find the one wanted.
 */
function bendItems(app: AppContext, id: string, world: Point, bendIndex?: number): MenuItem[] {
  const seg = findSegment(app.doc, id);
  if (!seg || (bendIndex !== undefined && !seg.points?.[bendIndex])) return [];

  // a branch cornering by itself is offered the other corner rather than a bend
  // of its own: two ways to do the same thing, one of which then stops the
  // corner following the node about, is a trap and not a choice
  if (app.doc.square && !seg.points?.length) {
    const path = segmentPath(app.doc, seg);
    if (path && path.length > 2) {
      return [
        {
          label: app.t("menu.flipBend"),
          run: () =>
            editDoc(
              app,
              (doc) => {
                const target = findSegment(doc, id);
                if (!target) return;
                if (target.flip) delete target.flip;
                else target.flip = true;
              },
              "flip-bend",
            ),
        },
      ];
    }
  }

  const index =
    bendIndex ?? (seg.points ?? []).findIndex((p) => Math.hypot(p.x - world.x, p.y - world.y) <= BEND_REACH);
  const bend = seg.points?.[index];
  if (bend) {
    const openedDoc = app.doc;
    const { x, y } = bend;
    return [
      {
        label: app.t("menu.removeBend"),
        run: () =>
          editDoc(
            app,
            (doc) => {
              // An open menu must not remove a different bend after a document
              // replacement, a move or a change to the point order.
              if (doc !== openedDoc) return;
              const target = findSegment(doc, id);
              if (target?.points?.[index] === bend && bend.x === x && bend.y === y) removeBend(target, index);
            },
            "remove-bend",
          ),
      },
    ];
  }
  return [
    {
      label: app.t("menu.addBend"),
      run: () =>
        editDoc(
          app,
          (doc) => {
            const target = findSegment(doc, id);
            const snap = app.store.snapEnabled;
            if (target) addBend(doc, target, { x: snapTo(world.x, snap), y: snapTo(world.y, snap) });
          },
          "add-bend",
        ),
    },
  ];
}

/** Position along the branch of the clicked point; the middle if the branch is no longer valid. */
function positionOn(app: AppContext, segmentId: string, world: Point): number {
  const segment = findSegment(app.doc, segmentId);
  if (!segment) return 0.5;
  const ends = segmentEnds(app.doc, segment);
  return ends ? projectT(ends[0], ends[1], world) : 0.5;
}

function addInlineAt(app: AppContext, segmentId: string, world: Point): void {
  const pos = positionOn(app, segmentId, world);
  let created = "";
  const changed = editDoc(
    app,
    (doc) => {
      if (!findSegment(doc, segmentId)) return;
      created = addInline(doc, segmentId, pos, app.t("table.inline.default")).id;
    },
    "add-inline",
  );
  if (changed && created) app.store.select({ type: "inline", id: created });
}

async function splitAt(app: AppContext, segmentId: string, world: Point, opened: HarnessDoc): Promise<void> {
  if (app.doc !== opened) {
    app.toast.error(app.t("routeProtection.stale"));
    return;
  }
  const pos = positionOn(app, segmentId, world);
  const state = routeProtectionSplitState(opened, segmentId);
  let protection: RouteProtectionSplitChoice | undefined;
  if (state?.hasProtection) {
    const signature = (split: typeof state | null): string => {
      const segment = findSegment(opened, segmentId);
      return JSON.stringify([
        split,
        protectionSnapshot(protectedRouteSegments(opened, segmentId)),
        segment && segmentPath(opened, segment),
        segment && [findNode(opened, segment.a), findNode(opened, segment.b)],
        split && [findNode(opened, split.a), findNode(opened, split.b)],
      ]);
    };
    const before = signature(state);
    const choice = await chooseSplitProtection(app, state, segmentId);
    if (choice === null) return;
    if (app.doc !== opened || signature(routeProtectionSplitState(opened, segmentId)) !== before) {
      app.toast.error(app.t("routeProtection.stale"));
      return;
    }
    protection = choice;
  }
  let created = "";
  let len = "";
  const changed = editDoc(
    app,
    (doc) => {
      const segment = findSegment(doc, segmentId);
      if (!segment) return;
      len = segment.len.trim();
      created = splitSegment(doc, segment, pos, protection)?.id ?? "";
    },
    "split",
  );
  if (!changed || !created) return;
  app.store.select({ type: "node", id: created });
  if (len) app.toast.show(app.t("toast.branchSplit", { len }));
}

/* ============================ inline label ============================ */

/** Ready-made colours: the same ones the labels of reference drawings use. */
const INLINE_COLORS: ReadonlyArray<{ key: string; hex: string }> = [
  { key: "color.orange", hex: "#e8942a" },
  { key: "color.green", hex: "#5aa060" },
  { key: "color.beige", hex: "#c9b273" },
  { key: "color.dark", hex: "#444444" },
  { key: "color.red", hex: "#c62828" },
  { key: "color.blue", hex: "#1d4fd7" },
];

function inlineItems(app: AppContext, id: string): MenuItem[] {
  const t = app.t;
  const items: MenuItem[] = [
    {
      label: t("menu.editText"),
      run: () =>
        void textFlow(
          app,
          "dialog.text",
          () => findInline(app.doc, id)?.text ?? "",
          (doc, value) => {
            const inline = findInline(doc, id);
            if (inline) inline.text = value;
          },
        ),
    },
    { separator: true },
    { header: t("menu.colorHeader") },
  ];

  const paint = (hex: string): void =>
    void editDoc(
      app,
      (doc) => {
        const inline = findInline(doc, id);
        if (inline) inline.color = hex;
      },
      "inline-color",
    );

  const now = (findInline(app.doc, id)?.color ?? "").toLowerCase();
  for (const color of INLINE_COLORS) {
    // the one it already is says so, because a list of colours with no mark on
    // it makes you change one to find out which you had
    const chosen = now === color.hex;
    items.push({ label: `${chosen ? "● " : "○ "}${t(color.key)}`, run: () => paint(color.hex) });
  }
  items.push({
    label: t("menu.freeColor"),
    run: () => pickFreeColor(now, paint),
  });

  items.push({ separator: true });
  items.push({ label: t("menu.deleteInline"), danger: true, run: () => removeEntity(app, "inline", id) });
  return items;
}

/* ============================ table ============================ */

/** Component report data is derived; only the title is editable. */
function catalogItems(app: AppContext, id: string): MenuItem[] {
  const t = app.t;
  return [
    {
      label: t("menu.renameTitle"),
      run: () => editOnSheet(app, { selection: { type: "table", id }, row: TITLE_ROW, col: 0 }),
    },
    { separator: true },
    { label: t("menu.deleteTable"), danger: true, run: () => void deleteCatalogFlow(app, id) },
  ];
}

function tableItems(app: AppContext, id: string, row?: number, col?: number): MenuItem[] {
  const t = app.t;
  const table = findTable(app.doc, id);
  const items: MenuItem[] = [];
  if (table && isCatalog(table)) return catalogItems(app, id);

  if (table && table.kind !== "title") {
    // actions on the cell that was hit: these used to live in the side grid
    const linked = nodeForTable(app.doc, table);
    const cavity = isCavityTable(table);
    const termination = cavity && col !== undefined && col === tableColumns(table).termination;
    if (row !== undefined && col !== undefined) {
      if (!termination) {
        items.push({
          label: t("menu.editCell"),
          run: () => editOnSheet(app, { selection: { type: "table", id }, row, col }),
        });
      }
      if (row >= 0) {
        items.push({ header: t("props.table.rowMenu", { n: row + 1 }) });
        items.push({ label: t("props.table.insertAbove"), run: () => insertRow(app, id, row) });
        items.push({ label: t("props.table.insertBelow"), run: () => insertRow(app, id, row + 1) });
        items.push({
          label: t("props.table.moveUp"),
          disabled: row === 0,
          run: () => moveRow(app, id, row, -1),
        });
        items.push({
          label: t("props.table.moveDown"),
          disabled: row >= (table.rows.length ?? 1) - 1,
          run: () => moveRow(app, id, row, 1),
        });
        items.push({ label: t("props.table.deleteRow"), danger: true, run: () => deleteRow(app, id, row) });
      }
      items.push({ header: t("menu.columnHeader", { n: col + 1 }) });
      items.push({ label: t("menu.insertColumn"), run: () => insertColumn(app, id, col + 1) });
      items.push({
        label: t("props.table.deleteColumn", { n: col + 1 }),
        danger: true,
        run: () => deleteColumn(app, id, col),
      });
      items.push({ separator: true });
    }

    if (cavity && linked?.kind === "connector" && linked.style !== "splice") {
      items.push({
        label: t("connectorTypes.assign"),
        run: () => void assignConnectorFromCatalogue(app, linked.id),
      });
      items.push({
        label: t("connectorEnd.title"),
        run: () =>
          void openConnectorEndProtection(
            app,
            linked.id,
            app.doc,
            row === undefined ? undefined : connectorEndTargetForRow(app.doc, table, row),
          ),
      });
      items.push({ separator: true });
    }

    items.push({ label: t("menu.addRow"), run: () => addRow(app, id) });
    items.push({
      label: t("menu.renameTitle"),
      run: () => editOnSheet(app, { selection: { type: "table", id }, row: TITLE_ROW, col: 0 }),
    });
    items.push({
      label: t("props.table.importCsv"),
      run: () => (cavity ? openWireImport(app, { tableId: id }) : void importCsvFlow(app, id)),
    });
    if (linked) {
      items.push(selectLinked(app, "node", linked.id));
    }
    items.push({ label: t("menu.linkToConnector"), run: () => linkTableMenu(app, id) });
    const tracking = isAutoLinkEnabled(table);
    items.push({
      label: t(tracking ? "menu.autoLinkOff" : "menu.autoLinkOn"),
      run: () => {
        app.store.edit((doc) => {
          const target = findTable(doc, id);
          if (!target) return;
          if (tracking) target.autoLink = false;
          else delete target.autoLink;
        }, "table.autolink");
      },
    });
    items.push({ separator: true });
  }

  items.push({ label: t("menu.deleteTable"), danger: true, run: () => void deleteTableFlow(app, id) });
  return items;
}

/* ---------------- row and column operations ---------------- */

function insertRow(app: AppContext, id: string, at: number): void {
  editDoc(app, (doc) => {
    const table = findTable(doc, id);
    if (!table) return;
    const width = Math.max(1, table.head?.length ?? table.rows[0]?.length ?? 1);
    table.rows.splice(Math.max(0, Math.min(at, table.rows.length)), 0, new Array<string>(width).fill(""));
  });
}

function moveRow(app: AppContext, id: string, from: number, delta: number): void {
  editDoc(app, (doc) => {
    const table = findTable(doc, id);
    const to = from + delta;
    if (!table || to < 0 || to >= table.rows.length) return;
    const [row] = table.rows.splice(from, 1);
    if (row) table.rows.splice(to, 0, row);
  });
}

function deleteRow(app: AppContext, id: string, at: number): void {
  editDoc(app, (doc) => {
    const table = findTable(doc, id);
    if (table && table.rows.length > 1) table.rows.splice(at, 1);
  });
}

function insertColumn(app: AppContext, id: string, at: number): void {
  editDoc(app, (doc) => {
    const table = findTable(doc, id);
    if (!table) return;
    const head = table.head ?? (table.head = []);
    const width = Math.max(head.length, ...table.rows.map((r) => r.length), 1);
    while (head.length < width) head.push("");
    head.splice(at, 0, app.t("table.head.column"));
    for (const row of table.rows) {
      while (row.length < width) row.push("");
      row.splice(at, 0, "");
    }
  });
}

function deleteColumn(app: AppContext, id: string, at: number): void {
  editDoc(app, (doc) => {
    const table = findTable(doc, id);
    if (!table) return;
    const width = Math.max(table.head?.length ?? 0, ...table.rows.map((r) => r.length), 1);
    if (width <= 1) return;
    table.head?.splice(at, 1);
    for (const row of table.rows) row.splice(at, 1);
  });
}

/** CSV import: replaces the table's headers and rows. */
async function importCsvFlow(app: AppContext, id: string): Promise<void> {
  const text = await app.pickCsv();
  if (text === null) return;
  const rows = parseCsv(text);
  if (!rows.length) {
    app.toast.error(app.t("toast.csvEmpty"));
    return;
  }
  const [head, ...body] = rows;
  const changed = app.store.edit((doc) => {
    const table = findTable(doc, id);
    if (!table || !head) return;
    table.head = head;
    table.rows = body.length ? body : [new Array<string>(head.length).fill("")];
    const width = head.length;
    for (const row of table.rows) while (row.length < width) row.push("");
    standardizeCavityTable(table);
  }, "table.csv");
  if (changed) app.toast.show(app.t("toast.csvImported", { n: body.length }));
}

/** Choosing the connector to tie the cavity table to. */
function linkTableMenu(app: AppContext, id: string): void {
  const t = app.t;
  const table = findTable(app.doc, id);
  const cavity = table && isCavityTable(table);
  // A splice takes no cavity table. The link operation checks conflicting contacts
  // and existing table assignments before making any change.
  const connectors = app.doc.nodes.filter((node) => node.kind === "connector" && node.style !== "splice");
  const items: MenuItem[] = [
    { header: t("props.field.linkedNode") },
    {
      label: t("props.linkedNode.none"),
      run: () =>
        editDoc(app, (doc) => {
          const table = findTable(doc, id);
          if (table) delete table.node;
        }),
    },
  ];
  for (const node of connectors) {
    items.push({
      label: node.name || t("props.linkedNode.unnamed"),
      run: () => {
        let linked = false;
        editDoc(
          app,
          (doc) => {
            const table = findTable(doc, id);
            if (!table) return;
            if (isCavityTable(table)) linked = linkCavityTable(doc, id, node.id);
            else {
              table.node = node.id;
              linked = true;
            }
          },
          "link-table",
        );
        if (linked)
          app.toast.show(t("toast.tableLinked", { name: node.name || t("props.linkedNode.unnamed") }));
        else app.toast.error(t("toast.tableLinkUnavailable"));
      },
    });
  }
  if (cavity && !nodeForTable(app.doc, table)) {
    items.push(
      { separator: true },
      {
        label: t("menu.createLinkedConnector"),
        run: () => createLinkedConnector(app, id),
      },
    );
  }
  const box = { x: window.innerWidth / 2 - 110, y: window.innerHeight / 3 };
  openMenu(box.x, box.y, items);
}

/** Give a standalone cavity table a physical end, retaining its owner and contents. */
function createLinkedConnector(app: AppContext, tableId: string): void {
  let created: string | undefined;
  const snap = app.store.snapEnabled;
  const changed = editDoc(
    app,
    (doc) => {
      const table = findTable(doc, tableId);
      if (!table || !isCavityTable(table) || nodeForTable(doc, table)) return;
      const owner = ownerName(doc, table);
      const node = createJunction(doc, snapTo(table.x - 60, snap), snapTo(table.y + 120, snap));
      node.kind = "connector";
      node.style = "none";
      node.name = owner || nextConnectorName(doc);
      if (!linkCavityTable(doc, tableId, node.id)) {
        deleteEntity(doc, "node", node.id);
        return;
      }
      // Keep the table in position and place the new node in the nearest free space.
      const bounds = app.renderer.entityBBox({ type: "node", id: node.id });
      if (bounds) {
        const occupied = [
          ...doc.nodes
            .filter((other) => other.id !== node.id)
            .map((other) => ({ type: "node" as const, id: other.id })),
          ...doc.segments.map((other) => ({ type: "segment" as const, id: other.id })),
          ...doc.tables.map((other) => ({ type: "table" as const, id: other.id })),
        ].flatMap((selection) => app.renderer.entityBBox(selection) ?? []);
        const at = freeSpot(bounds, occupied, {
          grid: snap ? GRID : null,
          anchor: { x: node.x - bounds.x, y: node.y - bounds.y },
        });
        node.x += at.x - bounds.x;
        node.y += at.y - bounds.y;
      }
      created = node.id;
    },
    "create-linked-connector",
  );
  if (changed && created) app.store.select({ type: "node", id: created });
  else app.toast.error(app.t("toast.tableLinkUnavailable"));
}

function addRow(app: AppContext, id: string): void {
  editDoc(
    app,
    (doc) => {
      const table = findTable(doc, id);
      if (!table) return;
      const width = Math.max(1, (table.head ?? table.rows[0] ?? [""]).length);
      table.rows.push(new Array<string>(width).fill(""));
    },
    "add-row",
  );
}

/** A table with data in it never disappears without an explicit confirmation. */
async function deleteTableFlow(app: AppContext, id: string): Promise<void> {
  const table = findTable(app.doc, id);
  if (!table) return;
  if (isCatalog(table)) {
    await deleteCatalogFlow(app, id);
    return;
  }
  const filled = table.rows.some((row) => row.some((c) => c.trim() !== ""));
  if (filled) {
    const ok = await app.dialogs.confirm({
      title: app.t("menu.deleteTable"),
      body: app.t("dialog.deleteTable.body", { title: table.title ?? app.t("props.table.title") }),
      confirmLabel: app.t("props.delete"),
      danger: true,
    });
    if (!ok) return;
  }
  removeEntity(app, "table", id);
}

/* ============================ sfondo ============================ */

function backgroundItems(app: AppContext, world: Point): MenuItem[] {
  const t = app.t;
  return [
    { label: t("menu.branchHere"), shortcut: "B", run: () => startBranchHere(app, world) },
    { separator: true },
    { label: t("menu.fitView"), shortcut: "F", run: () => app.renderer.fitView() },
    { label: t("cmd.separate"), run: () => app.commands.run("arrange.separate") },
    { label: t("menu.normalizeLengths"), run: () => void normalizeLengths(app) },
    { label: t("menu.scaleFormboard"), run: () => void scaleFormboardFlow(app) },
    { label: t("cmd.guide"), shortcut: "F1", run: () => app.showGuide() },
    { label: t("menu.addCavityTable"), run: () => addCavityTableAt(app, world) },
    { label: t("equipment.insert"), run: () => void insertEquipmentFromCatalogue(app, world) },
  ];
}

/** Normalize geometry as one undoable edit and report geometry that could not be changed. */
async function normalizeLengths(app: AppContext, segment?: { id: string; anchor: "a" | "b" }): Promise<void> {
  let result: ReturnType<typeof normalizeFormboardLengths> | undefined;
  const changed = editDoc(
    app,
    (doc) => {
      result = segment
        ? normalizeSegmentLength(doc, segment.id, segment.anchor)
        : normalizeFormboardLengths(doc);
    },
    segment ? "normalize-segment-length" : "normalize-lengths",
  );
  if (!result) return;

  const t = app.t;
  if (result.status === "invalid-geometry") {
    app.toast.error(t("toast.normalizeLengths.invalid"));
    return;
  }
  if (result.status === "no-scale") {
    app.toast.show(t("toast.normalizeSegmentLength.noScale"));
    return;
  }
  if (result.status === "no-lengths") {
    app.toast.show(t("toast.normalizeLengths.empty"));
  } else if (changed && result.scale !== null) {
    app.toast.show(
      segment
        ? t("toast.normalizeSegmentLength.done")
        : t("toast.normalizeLengths.done", { scale: Number(result.scale.toPrecision(8)) }),
    );
  }

  const report: string[] = [];
  if (result.incompatibleLoops.length) {
    report.push(
      t("dialog.normalizeLengths.loops", {
        segments: result.incompatibleLoops.map((loop) => loop.join(", ")).join("\n"),
      }),
    );
  }
  if (result.degenerateSegments.length) {
    report.push(t("dialog.normalizeLengths.degenerate", { segments: result.degenerateSegments.join(", ") }));
  }
  if (report.length) {
    await app.dialogs.alert({
      title: t("dialog.normalizeLengths.title"),
      body: report.join("\n\n"),
      scrollable: true,
    });
  } else if (result.status === "ok" && !changed) {
    app.toast.show(
      t(segment ? "toast.normalizeSegmentLength.unchanged" : "toast.normalizeLengths.unchanged"),
    );
  }
}

/** Scale only route geometry, leaving physical lengths and symbol sizes alone. */
async function scaleFormboardFlow(app: AppContext): Promise<void> {
  const t = app.t;
  const value = await app.dialogs.prompt({
    title: t("dialog.scaleFormboard.title"),
    label: t("dialog.scaleFormboard.label"),
    value: "1",
  });
  if (value === null) return;

  const text = value.trim();
  const factor = Number(text.replace(",", "."));
  if (
    !/^\+?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text) ||
    !Number.isFinite(factor) ||
    factor <= 0
  ) {
    app.toast.error(t("toast.scaleFormboard.invalidFactor"));
    return;
  }
  let accepted = false;
  const changed = editDoc(app, (doc) => (accepted = scaleFormboard(doc, factor)), "scale-formboard");
  if (!accepted) {
    app.toast.error(t("toast.scaleFormboard.invalidGeometry"));
    return;
  }
  app.toast.show(t(changed ? "toast.scaleFormboard.done" : "toast.scaleFormboard.unchanged"));
}

/**
 * Branch drawing starts from the selected node: selection and tool are the only
 * channel into the interaction module, which exposes nothing else.
 */
function startBranchFrom(app: AppContext, nodeId: string): void {
  app.store.select({ type: "node", id: nodeId });
  app.store.setTool("branch");
}

function startBranchHere(app: AppContext, world: Point): void {
  const snap = app.store.snapEnabled;
  let created = "";
  const changed = editDoc(
    app,
    (doc) => {
      created = createJunction(doc, snapTo(world.x, snap), snapTo(world.y, snap)).id;
    },
    "add-node",
  );
  if (changed && created) startBranchFrom(app, created);
}

function addCavityTableAt(app: AppContext, world: Point): void {
  const snap = app.store.snapEnabled;
  let created = "";
  let far = false;
  const changed = editDoc(
    app,
    (doc) => {
      const table = cavityTable(app.t, snapTo(world.x, snap), snapTo(world.y, snap), undefined, doc.wireUnit);
      far = placeTable(app, doc, table);
      created = table.id;
    },
    "add-table",
  );
  if (!changed || !created) return;
  app.store.select({ type: "table", id: created });
  if (far) tellPlacedFar(app, created);
}

/* ============================ utilità comuni ============================ */

/**
 * Edits the document and refreshes the panels: the redraw comes from the store,
 * the panel fields do not.
 */
function editDoc(app: AppContext, mutate: (doc: HarnessDoc) => void, reason = "menu"): boolean {
  const changed = app.store.edit(mutate, reason);
  // the open panels, check and plugins, may depend on the document
  if (changed) app.refreshProps();
  return changed;
}

/**
 * Text dialog on a property: `prefix` is the root of the i18n keys
 * (`<prefix>.title` e `<prefix>.label`).
 */
async function textFlow(
  app: AppContext,
  prefix: string,
  read: () => string,
  write: (doc: HarnessDoc, value: string) => void,
): Promise<void> {
  const value = await app.dialogs.prompt({
    title: app.t(`${prefix}.title`),
    label: app.t(`${prefix}.label`),
    value: read(),
  });
  if (value === null) return;
  editDoc(app, (doc) => write(doc, value), "edit-field");
}

function removeEntity(app: AppContext, type: EntityType, id: string): void {
  const changed = editDoc(app, (doc) => deleteEntity(doc, type, id), "delete");
  const selection = app.store.selection;
  if (changed && selection && selection.type === type && selection.id === id) app.store.select(null);
}

/**
 * Entries added from outside. Contributions come through the single registry in
 * `menu.ts`, which is also where plugins register by way of the host. A plugin
 * error must never stop the menu from opening.
 */
function contributedItems(app: AppContext, target: Selection | null, world: Point): MenuItem[] {
  const out: MenuItem[] = [];
  for (const contributor of menuContributors()) {
    try {
      const items = contributor({ target, world, app });
      if (Array.isArray(items)) out.push(...items);
    } catch (err) {
      console.error("[harness] a menu contribution failed", err);
    }
  }
  return out;
}
