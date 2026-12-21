import type { AppContext } from "@/app/context";
import { colorsOf } from "@/core/colors";
import { connectorEndHasSharedGroup } from "@/core/connector-end-protection";
import {
  assignCatalogueConnector,
  clearConnectorHousing,
  connectorAssignmentPins,
  connectorAssignmentWires,
  connectorCatalogueChoices,
  nextConnectorName,
  placeCatalogueConnector,
} from "@/core/connector-types";
import type { ConnectorAssignmentWire, ConnectorCatalogueChoice } from "@/core/connector-types";
import { findNode, isTerminalNode, renameNode, tableForNode } from "@/core/doc";
import { equipmentForNode } from "@/core/equipment";
import { GRID, snapTo } from "@/core/geometry";
import { linkCavityTable } from "@/core/rewire";
import { freeSpot } from "@/core/overlap";
import {
  buildSchematic,
  CONNECTOR_PROJECTION_MARGIN,
  CONNECTOR_PROJECTIONS_HEIGHT,
  connectorProjectionPanel,
  connectorProjectionsSize,
} from "@/core/schematic";
import type { ConnectorTypeDefinition, DocumentComponent, HarnessDoc, Point, WireUnit } from "@/core/types";
import { nearestSize, parseSize, sizeForCell, unitLabel, wireUnitOf } from "@/core/wiresize";
import { componentChoiceLabel, findComponentChoice } from "@/core/document-components";
import { componentChoiceVersionLabels } from "./component-choice";
import { connectorDisplayLabel, drawConnectorProjections } from "@/render/connector-projections";
import { createCatalogueSearch, createUserComponent } from "./catalog";
import { swatch } from "./colorpicker";
import { openDialog } from "./dialogs";
import { createSelect, focusWhenReady, getSelectValue, textValue } from "./form-controls";
import { isComposingKey } from "./focus";
import { viewCenter } from "./insert";
import { settleNewTable } from "./separate";
import { setViewMode, showsSchematic } from "./viewmode";

const thirdPanel = connectorProjectionPanel(2);
const PREVIEW_WIDTH = thirdPanel.x + thirdPanel.w + CONNECTOR_PROJECTION_MARGIN;

function previewSvg(app: AppContext, ownerDocument: Document): SVGSVGElement {
  const svg = ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("connector-type-preview");
  svg.setAttribute("width", String(PREVIEW_WIDTH));
  svg.setAttribute("height", String(CONNECTOR_PROJECTIONS_HEIGHT));
  svg.setAttribute("viewBox", `0 0 ${PREVIEW_WIDTH} ${CONNECTOR_PROJECTIONS_HEIGHT}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", app.t("connectorTypes.preview"));
  return svg;
}

function drawPreview(
  svg: SVGSVGElement,
  type: ConnectorTypeDefinition,
  t: AppContext["t"],
  components?: readonly DocumentComponent[],
  componentAssignments = false,
): void {
  const size = connectorProjectionsSize(type);
  drawConnectorProjections(svg, type, t, {
    x: (PREVIEW_WIDTH - size.w) / 2,
    components,
    componentAssignments,
  });
}

async function chooseType(
  app: AppContext,
  draft: HarnessDoc,
  assign = false,
  current?: string,
): Promise<ConnectorCatalogueChoice | "none" | null> {
  const { t } = app;
  const versionLabel = componentChoiceVersionLabels(draft, t);
  const items = connectorCatalogueChoices(draft).map<{
    type: ConnectorCatalogueChoice | "none";
    name: string;
    detail: string;
    searchText: string;
  }>((type) => {
    const name = versionLabel(
      type.id,
      "connector",
      "legacy" in type
        ? type.name
        : (componentChoiceLabel(draft, type.id, "connector", "name") ??
            connectorDisplayLabel(type, draft.components, "name", draft.componentAssignments)),
    );
    const shortName =
      "legacy" in type
        ? type.name
        : (componentChoiceLabel(draft, type.id, "connector", "shortName") ??
          connectorDisplayLabel(type, draft.components, "shortName", draft.componentAssignments));
    const pinCount = "legacy" in type ? type.cavities : type.pins.length;
    const detail = [
      type.manufacturer,
      type.series,
      pinCount === undefined ? "" : t("connectorTypes.pinCount", { pins: pinCount }),
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      type,
      name,
      detail,
      searchText: [name, shortName, type.name, type.partNumber, detail].join(" ").toLowerCase(),
    };
  });
  if (assign) {
    const name = t("catalog.none");
    items.unshift({ type: "none", name, detail: "", searchText: name.toLowerCase() });
  }
  let visible = items;
  let selected = Math.max(
    0,
    items.findIndex(({ type }) => (type === "none" ? current === undefined : type.id === current)),
  );
  const selectedChoice = await openDialog<ConnectorCatalogueChoice | "none" | "new" | null>({
    title: t("connectorTypes.catalogueTitle"),
    confirmLabel: t(assign ? "catalog.choose" : "connectorTypes.insert"),
    cancelLabel: t("dialog.cancel"),
    extra: [{ label: t("catalog.new"), value: "new" }],
    canConfirm: () => visible.length > 0,
    confirmValue: () => visible[selected]?.type ?? null,
    cancelValue: () => null,
    fillBody: (body) => {
      const doc = body.ownerDocument;
      const intro = doc.createElement("p");
      intro.textContent = t(
        assign ? "connectorTypes.assignmentCatalogueBody" : "connectorTypes.catalogueBody",
      );
      const field = doc.createElement("div");
      field.className = "field";
      const list = doc.createElement("div");
      list.id = `${body.id}-connector-types`;
      list.className = "picker__list";
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", t("connectorTypes.catalogueTitle"));
      const { search, updateSelection } = createCatalogueSearch(t("catalog.search"), list);
      field.append(search);

      const preview = doc.createElement("div");
      const svg = previewSvg(app, doc);
      preview.append(svg);

      const draw = (): void => {
        list.replaceChildren();
        svg.replaceChildren();
        const type = visible[selected]?.type;
        svg.setAttribute("aria-hidden", String(!type || type === "none" || "legacy" in type));
        if (!type) {
          const empty = doc.createElement("div");
          empty.className = "picker__empty";
          empty.textContent = t("catalog.noMatch");
          list.append(empty);
          updateSelection();
          return;
        }
        visible.forEach(({ type, name, detail }, index) => {
          const row = doc.createElement("button");
          row.type = "button";
          row.id = `${list.id}-${index}`;
          row.tabIndex = -1;
          row.className = "picker__item" + (index === selected ? " is-active" : "");
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(index === selected));
          row.title = detail;
          const label = doc.createElement("span");
          label.textContent = name;
          row.append(label);
          if (type !== "none") {
            const article = doc.createElement("small");
            article.className = "picker__article";
            article.textContent = type.partNumber;
            row.append(article);
          }
          row.addEventListener("click", () => {
            selected = index;
            draw();
            void focusWhenReady(search, { preventScroll: true });
          });
          list.append(row);
        });
        updateSelection();
        if (type !== "none" && !("legacy" in type)) {
          const choice = findComponentChoice(draft, type.id, "connector");
          drawPreview(svg, type, t, choice ? [choice] : draft.components, draft.componentAssignments);
        }
      };

      search.addEventListener("input", () => {
        const query = textValue(search).trim().toLowerCase();
        visible = items.filter(({ searchText }) => searchText.includes(query));
        selected = 0;
        draw();
      });
      search.addEventListener("keydown", (event) => {
        if (
          !(event instanceof doc.defaultView!.KeyboardEvent) ||
          isComposingKey(event) ||
          (event.key !== "ArrowDown" && event.key !== "ArrowUp")
        )
          return;
        event.preventDefault();
        if (!visible.length) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        selected = (selected + step + visible.length) % visible.length;
        draw();
      });

      body.append(intro, field, list, preview);
      draw();
      return search;
    },
  });
  if (selectedChoice !== "new") return selectedChoice;
  const component = await createUserComponent(app, draft, "housings");
  return component ? (connectorCatalogueChoices(draft).find(({ id }) => id === component.id) ?? null) : null;
}

type AssignmentPins = NonNullable<ReturnType<typeof connectorAssignmentPins>>;

function assignmentSection(section: string, unit: WireUnit): string {
  const size = parseSize(section, unit);
  const display = sizeForCell(section, unit, undefined);
  if (!size?.unit || size.unit === unit) return display;
  const converted = nearestSize(size.area, unit);
  return `≈ ${converted.label} ${unitLabel(unit)} (${display})`;
}

function choosePinMapping(
  app: AppContext,
  pins: AssignmentPins,
  definition: ConnectorTypeDefinition,
  choices: Map<string, string>,
  wiresByCavity: ReadonlyMap<string, readonly ConnectorAssignmentWire[]>,
): Promise<ReadonlyMap<string, string> | null> {
  const { t } = app;
  const unit = wireUnitOf(app.doc);
  const valid = (): boolean =>
    new Set(choices.values()).size === choices.size &&
    pins.every(({ label, required, fixed }) => {
      const pin = choices.get(label);
      return fixed ? pin === label : !required || pin !== undefined;
    });

  return openDialog<ReadonlyMap<string, string> | null>({
    title: t("connectorTypes.assignmentTitle"),
    confirmLabel: t("connectorTypes.assign"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: valid,
    confirmValue: () => choices,
    cancelValue: () => null,
    fillBody: (body) => {
      const doc = body.ownerDocument;
      const intro = doc.createElement("p");
      intro.textContent = t("connectorTypes.assignmentBody");
      const preview = previewSvg(app, doc);
      preview.classList.add("connector-assignment__preview");
      const choice = findComponentChoice(app.doc, definition.id, "connector");
      drawPreview(
        preview,
        definition,
        t,
        choice ? [choice] : app.doc.components,
        app.doc.componentAssignments,
      );
      const table = doc.createElement("table");
      table.className = "dialog__compare connector-assignment";
      const header = table.createTHead().insertRow();
      for (const key of ["connectorTypes.assignmentSource", "connectorTypes.assignmentPin"]) {
        const heading = doc.createElement("th");
        heading.scope = "col";
        heading.textContent = t(key);
        header.append(heading);
      }

      const note = doc.createElement("p");
      note.className = "small";
      note.setAttribute("role", "status");
      const update = (): void => {
        note.textContent = valid() ? "" : t("connectorTypes.assignmentConflict");
      };
      const rows = table.createTBody();
      let focus: HTMLElement | null = null;
      const pinOptions = [
        { value: "", label: t("catalog.none") },
        ...definition.pins.map((pin) => ({ value: pin, label: pin })),
      ];
      for (const { label, required, fixed } of pins) {
        const row = rows.insertRow();
        const source = label || t("connectorTypes.assignmentUnnamed");
        const name = required || fixed ? t("connectorTypes.assignmentRequired", { label: source }) : source;
        const heading = doc.createElement("th");
        heading.scope = "row";
        heading.textContent = name;
        row.append(heading);
        const select = createSelect(pinOptions, choices.get(label) ?? "", {
          label: `${t("connectorTypes.assignmentPin")} · ${name}`,
          disabled: fixed === true,
        });
        select.classList.add("connector-assignment__pin");
        const wires = wiresByCavity.get(label);
        if (wires?.length) {
          const list = doc.createElement("ul");
          list.className = "connector-assignment__wires";
          list.id = `${body.id}-wires-${row.rowIndex}`;
          list.setAttribute("role", "list");
          for (const wire of wires) {
            const item = doc.createElement("li");
            item.dataset.wireId = wire.id;
            if (colorsOf(wire.color)) {
              const sample = swatch(wire.color, 22, 12, doc);
              sample.setAttribute("aria-hidden", "true");
              item.append(sample);
            }
            const details = doc.createElement("span");
            const wireLabel = wire.label === label ? "" : wire.label;
            details.textContent =
              [wireLabel, wire.color, assignmentSection(wire.section, unit)].filter(Boolean).join(" · ") ||
              "—";
            item.append(details);
            list.append(item);
          }
          heading.append(list);
          if ("ariaDescribedByElements" in doc.defaultView!.Element.prototype) {
            void select.updateComplete.then(() => {
              if (select.isConnected) select.displayInput.ariaDescribedByElements = [list];
            });
          } else {
            select.hint = Array.from(list.children)
              .map((item) => item.textContent)
              .join(" · ");
          }
        }
        select.addEventListener("change", () => {
          const value = getSelectValue(select);
          if (value) choices.set(label, value);
          else choices.delete(label);
          update();
        });
        row.insertCell().append(select);
        if (!select.disabled && !focus) focus = select;
      }
      update();
      body.append(intro, preview, table);
      if (pins.some(({ fixed }) => fixed)) {
        const mate = doc.createElement("p");
        mate.className = "small";
        mate.textContent = t("connectorTypes.assignmentMate");
        body.append(mate);
      }
      body.append(note);
      return focus;
    },
  });
}

/** Prepare the target of an assignment, including an untyped terminal end or a free table. */
function prepareAssignment(doc: HarnessDoc, nodeId: string, tableId?: string): string | undefined {
  const node = findNode(doc, nodeId);
  if (!node || !isTerminalNode(doc, nodeId)) return undefined;
  if (node.kind !== "connector" || node.style === "splice") node.style = "none";
  node.kind = "connector";
  if (tableId) {
    if (!linkCavityTable(doc, tableId, nodeId)) return undefined;
  } else if (!node.name) renameNode(doc, node, nextConnectorName(doc));
  return node.name;
}

export async function assignConnectorFromCatalogue(
  app: AppContext,
  nodeId: string,
  tableId?: string,
): Promise<void> {
  const opened = app.doc;
  const node = findNode(opened, nodeId);
  if (!node) return;
  const equipment = equipmentForNode(opened, nodeId);
  if (equipment?.equipmentNodeId === nodeId) {
    app.toast.error(app.t("equipment.ownershipConflict"));
    return;
  }
  // Pin mapping is also used when creating or linking a connector. Plan the complete
  // conversion before touching the drawing, so cancellation leaves the old end intact.
  const before = JSON.stringify(opened);
  const prepared = structuredClone(opened);
  const owner = prepareAssignment(prepared, nodeId, tableId);
  const pins = owner && connectorAssignmentPins(prepared, owner);
  if (!owner || !pins) {
    app.toast.error(app.t("connectorTypes.assignmentUnavailable"));
    return;
  }
  const stillCurrent = (): boolean => app.doc === opened && JSON.stringify(opened) === before;
  const choice = await chooseType(app, prepared, true, tableForNode(prepared, nodeId)?.connectorTypeId);
  if (!choice) return;
  if (!stillCurrent()) {
    app.toast.error(app.t("connectorTypes.assignmentUnavailable"));
    return;
  }

  const tableCount = prepared.tables.length;
  let assigned: boolean;
  if (choice === "none") {
    assigned = clearConnectorHousing(prepared, nodeId);
  } else {
    if (connectorEndHasSharedGroup(opened, nodeId)) {
      app.toast.error(app.t("connectorTypes.assignmentSharedTermination"));
      return;
    }
    const chosenPins = new Set("legacy" in choice ? pins.map(({ label }) => label) : choice.pins);
    const direct = new Map<string, string>();
    for (const { label } of pins) if (chosenPins.has(label)) direct.set(label, label);
    const mappings =
      "legacy" in choice || (!equipment && direct.size === pins.length)
        ? direct
        : await choosePinMapping(app, pins, choice, direct, connectorAssignmentWires(prepared, owner));
    if (!mappings) return;
    if (!stillCurrent()) {
      app.toast.error(app.t("connectorTypes.assignmentUnavailable"));
      return;
    }
    assigned = assignCatalogueConnector(prepared, app.t, owner, choice, mappings);
  }
  if (!assigned) {
    app.toast.error(app.t("connectorTypes.assignmentConflict"));
    return;
  }
  const added = prepared.tables.slice(tableCount).find((table) => table.node === nodeId);
  const changed = app.store.edit((doc) => {
    Object.assign(doc, prepared);
    if (added) settleNewTable(doc, app.renderer, app.store.snapEnabled, added.id);
  }, "assign-connector-type");
  if (changed) app.store.select({ type: "node", id: nodeId });
}

function schematicCenter(app: AppContext): Point {
  const rect = document.querySelector("#schematicSvg")?.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return { x: 0, y: 0 };
  return app.schematic.screenToWorld({
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  });
}

export async function insertConnectorFromCatalogue(app: AppContext, at?: Point): Promise<void> {
  const opened = app.doc;
  const before = JSON.stringify(opened);
  const prepared = structuredClone(opened);
  const choice = await chooseType(app, prepared);
  if (!choice || choice === "none" || app.doc !== opened || JSON.stringify(opened) !== before) return;
  const createdComponents =
    prepared.components?.filter(
      (part) =>
        !opened.components?.some((existing) => existing.type === part.type && existing.id === part.id),
    ) ?? [];

  const snap = app.store.snapEnabled;
  const center = viewCenter(app);
  const boardAt = { x: snapTo(center.x, snap), y: snapTo(center.y, snap) };
  if (!showsSchematic()) setViewMode("split");
  const schematicAt = at ?? schematicCenter(app);
  let nodeId: string | undefined;
  app.store.edit((doc) => {
    if (createdComponents.length) (doc.components ??= []).push(...createdComponents);
    const { node, table } = placeCatalogueConnector(doc, app.t, choice, boardAt, schematicAt);
    nodeId = node.id;
    const bounds = app.renderer.entityBBox({ type: "node", id: node.id });
    if (bounds) {
      const occupied = [
        ...doc.nodes
          .filter((other) => other.id !== node.id)
          .map((other) => ({ type: "node" as const, id: other.id })),
        ...doc.segments.map((other) => ({ type: "segment" as const, id: other.id })),
        ...doc.tables
          .filter((other) => other.id !== table.id)
          .map((other) => ({ type: "table" as const, id: other.id })),
      ].flatMap((selection) => app.renderer.entityBBox(selection) ?? []);
      const open = freeSpot(bounds, occupied, {
        grid: snap ? GRID : null,
        anchor: { x: node.x - bounds.x, y: node.y - bounds.y },
      });
      const dx = open.x - bounds.x;
      const dy = open.y - bounds.y;
      node.x += dx;
      node.y += dy;
      table.x += dx;
      table.y += dy;
    }
    settleNewTable(doc, app.renderer, snap, table.id);
    if (!at && doc.schematic) {
      const model = buildSchematic(doc);
      const box = model.byName.get(node.name);
      if (box) {
        const occupied = model.boxes.filter((other) => other !== box);
        doc.schematic[node.name] = freeSpot(box, occupied, { grid: snap ? GRID : null });
      }
    }
  }, "insert-connector-type");
  if (nodeId) app.store.select({ type: "node", id: nodeId });
}
