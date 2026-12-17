import type { AppContext } from "@/app/context";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import { GRID, snapTo } from "@/core/geometry";
import { freeSpot } from "@/core/overlap";
import { buildSchematic } from "@/core/schematic";
import type { ConnectorTypeDefinition, Point } from "@/core/types";
import {
  CONNECTOR_PROJECTIONS_HEIGHT,
  CONNECTOR_PROJECTIONS_WIDTH,
  drawConnectorProjections,
} from "@/render/connector-projections";
import { openDialog } from "./dialogs";
import { viewCenter } from "./insert";
import { settleNewTable } from "./separate";
import { setViewMode, showsSchematic } from "./viewmode";

function chooseType(
  app: AppContext,
  choices: readonly ConnectorTypeDefinition[],
): Promise<ConnectorTypeDefinition | null> {
  const { t } = app;
  const items = choices.map((type) => ({
    type,
    detail: [
      type.manufacturer,
      type.series,
      type.partNumber,
      t("connectorTypes.pinCount", { pins: type.pins.length }),
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  let visible = items;
  let selected = 0;
  return openDialog<ConnectorTypeDefinition | null>({
    title: t("connectorTypes.catalogueTitle"),
    confirmLabel: t("connectorTypes.insert"),
    cancelLabel: t("dialog.cancel"),
    confirmValue: () => visible[selected]?.type ?? null,
    cancelValue: () => null,
    fillBody: (body) => {
      const intro = document.createElement("p");
      intro.textContent = t("connectorTypes.catalogueBody");
      const field = document.createElement("div");
      field.className = "field";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.placeholder = t("catalog.search");
      search.setAttribute("aria-label", t("catalog.search"));
      search.setAttribute("role", "combobox");
      search.setAttribute("aria-autocomplete", "list");
      search.setAttribute("aria-expanded", "true");
      field.append(search);

      const list = document.createElement("div");
      list.id = `${body.id}-connector-types`;
      list.className = "picker__list";
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", t("connectorTypes.catalogueTitle"));
      search.setAttribute("aria-controls", list.id);

      const preview = document.createElement("div");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${CONNECTOR_PROJECTIONS_WIDTH} ${CONNECTOR_PROJECTIONS_HEIGHT}`);
      svg.setAttribute("width", "100%");
      svg.setAttribute("height", String(CONNECTOR_PROJECTIONS_HEIGHT));
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", t("connectorTypes.preview"));
      preview.append(svg);

      const draw = (): void => {
        list.replaceChildren();
        svg.replaceChildren();
        const type = visible[selected]?.type;
        preview.hidden = !type;
        if (!type) {
          search.removeAttribute("aria-activedescendant");
          const empty = document.createElement("div");
          empty.className = "picker__empty";
          empty.textContent = t("catalog.noMatch");
          list.append(empty);
          return;
        }
        visible.forEach(({ type, detail }, index) => {
          const row = document.createElement("button");
          row.type = "button";
          row.id = `${list.id}-${index}`;
          row.tabIndex = -1;
          row.className = "picker__item" + (index === selected ? " is-active" : "");
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(index === selected));
          const name = document.createElement("span");
          name.textContent = type.name;
          const details = document.createElement("small");
          details.textContent = detail;
          row.append(name, details);
          row.addEventListener("click", () => {
            selected = index;
            draw();
            search.focus({ preventScroll: true });
          });
          list.append(row);
        });
        search.setAttribute("aria-activedescendant", `${list.id}-${selected}`);
        list.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
        drawConnectorProjections(svg, type, t);
      };

      search.addEventListener("input", () => {
        const query = search.value.trim().toLowerCase();
        visible = items.filter(({ type, detail }) => `${type.name} ${detail}`.toLowerCase().includes(query));
        selected = 0;
        draw();
      });
      search.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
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
  const choice = await chooseType(app, connectorTypeChoices(opened));
  if (!choice || app.doc !== opened) return;

  const snap = app.store.snapEnabled;
  const center = viewCenter(app);
  const boardAt = { x: snapTo(center.x, snap), y: snapTo(center.y, snap) };
  if (!showsSchematic()) setViewMode("split");
  const schematicAt = at ?? schematicCenter(app);
  let nodeId: string | undefined;
  app.store.edit((doc) => {
    const { node, table } = placeTypedConnector(doc, app.t, choice, boardAt, schematicAt);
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
