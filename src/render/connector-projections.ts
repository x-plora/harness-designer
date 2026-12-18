import { componentById, componentName, componentShortName } from "@/core/component-library";
import { builtInConnectorTypes } from "@/core/connector-types";
import { documentConnectorLabel } from "@/core/document-components";
import {
  CONNECTOR_PROJECTION_CAPTION_HEIGHT,
  CONNECTOR_PROJECTION_GAP,
  CONNECTOR_PROJECTION_MARGIN,
  CONNECTOR_PROJECTION_PANEL_HEIGHT,
  CONNECTOR_PROJECTION_PANEL_WIDTH,
  CONNECTOR_PROJECTIONS_HEIGHT,
  CONNECTOR_PROJECTIONS_WIDTH,
  connectorProjectionsSize,
} from "@/core/schematic";
import type { ConnectorProjection, ConnectorTypeDefinition, DocumentComponent } from "@/core/types";
import type { Translate } from "@/i18n";
import { componentArtwork } from "./component-artwork";
import { palette } from "./palette";
import { el, ellipsize, SVGNS, text } from "./svg";

export { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH };

const PANEL_Y = CONNECTOR_PROJECTION_CAPTION_HEIGHT;
const MARGIN = CONNECTOR_PROJECTION_MARGIN;

const bundledTypes = new Map(builtInConnectorTypes.map((type) => [type.id, type]));
const bundledGeometry = new Map(builtInConnectorTypes.map((type) => [type.id, geometrySignature(type)]));
const artworkTemplates = new Map<string, Element>();

function geometrySignature({ pins, wireSide, latchSide, topSide }: ConnectorTypeDefinition): string {
  const projection = ({ outlines, contacts }: ConnectorProjection) => [
    outlines.map((outline) => outline.map(({ x, y }) => [x, y])),
    contacts.map(({ label, x, y }) => [label, x, y]),
  ];
  return JSON.stringify([
    [...pins].sort(),
    projection(wireSide),
    projection(latchSide),
    topSide && projection(topSide),
  ]);
}

/** A saved custom type can share an ID with a library entry. Preserve its own label. */
function connectorMatchesLibrary(type: ConnectorTypeDefinition): boolean {
  const bundled = bundledTypes.get(type.id);
  return (
    !!bundled &&
    type.name === bundled.name &&
    type.manufacturer === bundled.manufacturer &&
    type.series === bundled.series &&
    type.partNumber === bundled.partNumber &&
    geometrySignature(type) === bundledGeometry.get(type.id)
  );
}

/** Use the saved description before consulting the bundled library. */
export function connectorDisplayLabel(
  type: ConnectorTypeDefinition,
  components: readonly DocumentComponent[] | undefined,
  field: "name" | "shortName",
): string {
  const saved = documentConnectorLabel(components, type, field);
  if (saved !== undefined) return saved;
  const fallback = field === "name" ? type.name : type.partNumber;
  if (!connectorMatchesLibrary(type)) return fallback;
  return field === "name" ? componentName(type.id, fallback) : componentShortName(type.id, fallback);
}

function drawArtwork(parent: SVGElement, source: string, panelW: number, panelH: number): void {
  let template = artworkTemplates.get(source);
  if (!template) {
    template = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
    if (template.namespaceURI !== SVGNS || template.localName !== "svg") {
      throw new Error("Invalid bundled connector SVG");
    }
    // The bundled drawings' IDs are unreferenced and would be repeated on the sheet.
    template.removeAttribute("id");
    for (const element of template.querySelectorAll("[id]")) element.removeAttribute("id");
    artworkTemplates.set(source, template);
  }
  const artwork = template.cloneNode(true) as Element;
  artwork.setAttribute("x", String(MARGIN));
  artwork.setAttribute("y", String(PANEL_Y + MARGIN));
  const width = panelW - 2 * MARGIN;
  const height = panelH - 2 * MARGIN;
  artwork.setAttribute("width", String(width));
  artwork.setAttribute("height", String(height));
  // Keep the viewport when the print stylesheet resizes the outer sheet SVG.
  artwork.setAttribute("style", `width: ${width}px; height: ${height}px`);
  artwork.setAttribute("preserveAspectRatio", "xMidYMid meet");
  parent.appendChild(artwork);
}

/** Draw the same views on the sheet, in the schematic and in the catalogue chooser. */
export function drawConnectorProjections(
  parent: SVGElement,
  type: ConnectorTypeDefinition,
  t: Translate,
  options: { x?: number; y?: number; components?: readonly DocumentComponent[] } = {},
): SVGGElement {
  const { x = 0, y = 0 } = options;
  const group = el("g", { transform: `translate(${x},${y})`, "pointer-events": "none" }, parent);
  const theme = palette();
  const entry = componentById(type.id);
  const matchesGeometry = geometrySignature(type) === bundledGeometry.get(type.id);
  const artwork = matchesGeometry
    ? {
        wire: componentArtwork(type.id, "wireSide"),
        latch: componentArtwork(type.id, "latchSide"),
        top: componentArtwork(type.id, "topSide"),
      }
    : undefined;
  const size = connectorProjectionsSize(type);
  const [wireLabel, latchLabel] =
    entry?.type === "connector" && entry.properties.terminalViews
      ? [t("schematic.connector.terminalsSide"), t("schematic.connector.socketSide")]
      : [
          t("schematic.connector.wireSide"),
          t(type.topSide ? "schematic.connector.matingSide" : "schematic.connector.latchSide"),
        ];
  const captions: { name: "wire" | "latch" | "top"; view: ConnectorProjection; label: string }[] = [
    { name: "wire", view: type.wireSide, label: wireLabel },
    { name: "latch", view: type.latchSide, label: latchLabel },
  ];
  if (type.topSide)
    captions.push({
      name: "top",
      view: type.topSide,
      label: t(
        matchesGeometry && entry?.type === "connector" && entry.properties.thirdView === "side"
          ? "schematic.connector.sideView"
          : "schematic.connector.topSide",
      ),
    });
  for (const [index, pane] of captions.entries()) {
    const panelW = CONNECTOR_PROJECTION_PANEL_WIDTH;
    const panelH = CONNECTOR_PROJECTION_PANEL_HEIGHT;
    const panelX = MARGIN + index * (panelW + CONNECTOR_PROJECTION_GAP);
    const scale = Math.min(panelW - 2 * MARGIN, panelH - 2 * MARGIN) / 100;
    const left = (panelW - 100 * scale) / 2;
    const top = PANEL_Y + (panelH - 100 * scale) / 2;
    const view = el("g", { transform: `translate(${panelX},0)`, "data-connector-view": pane.name }, group);
    text(
      panelW / 2,
      13,
      ellipsize(pane.label, 10.5, panelW, true),
      {
        "font-size": 10.5,
        "font-weight": 600,
        "text-anchor": "middle",
        fill: theme.text,
      },
      view,
    );
    el(
      "rect",
      {
        x: 0,
        y: PANEL_Y,
        width: panelW,
        height: panelH,
        rx: 4,
        fill: theme.tableHeadBg,
        stroke: theme.tableLine,
      },
      view,
    );
    const source = artwork?.[pane.name];
    if (source) {
      drawArtwork(view, source, panelW, panelH);
      continue;
    }
    for (const outline of pane.view.outlines) {
      el(
        "polyline",
        {
          points: outline.map((point) => `${left + point.x * scale},${top + point.y * scale}`).join(" "),
          fill: "none",
          stroke: theme.text,
          "stroke-width": 1.4,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
        view,
      );
    }
    for (const contact of pane.view.contacts) {
      const cx = left + contact.x * scale;
      const cy = top + contact.y * scale;
      const mark = el("g", { "data-connector-contact": contact.label, "aria-label": contact.label }, view);
      el(
        "circle",
        {
          cx,
          cy,
          r: 2.8,
          fill: theme.tableBg,
          stroke: theme.text,
          "stroke-width": 1.2,
        },
        mark,
      );
      const labelY = cy + 12 <= PANEL_Y + panelH - 3 ? cy + 12 : cy - 6;
      const room = 2 * Math.min(cx - 3, panelW - cx - 3);
      text(
        cx,
        labelY,
        ellipsize(contact.label, 9.5, room, true),
        {
          "font-size": 9.5,
          "font-weight": 600,
          "text-anchor": "middle",
          fill: theme.text,
          stroke: theme.tableHeadBg,
          "stroke-width": 2,
          "stroke-linejoin": "round",
          "paint-order": "stroke fill",
        },
        mark,
      );
    }
  }
  const caption = connectorDisplayLabel(type, options.components, "shortName");
  if (caption) {
    text(
      size.w / 2,
      size.h - 6,
      ellipsize(caption, 10, size.w - 2 * MARGIN),
      {
        "font-size": 10,
        "text-anchor": "middle",
        fill: theme.textDim,
        ...(type.partNumber ? { "data-connector-part-number": type.partNumber } : {}),
      },
      group,
    );
  }
  return group;
}
