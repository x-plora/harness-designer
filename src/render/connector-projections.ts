import { componentById, componentName, componentShortName } from "@/core/component-library";
import { builtInConnectorTypes } from "@/core/connector-types";
import {
  canUseLibraryArtwork,
  documentConnectorLabel,
  documentConnectorTypes,
} from "@/core/document-components";
import {
  CONNECTOR_PROJECTION_MARGIN as MARGIN,
  CONNECTOR_PROJECTIONS_HEIGHT,
  CONNECTOR_PROJECTIONS_WIDTH,
  connectorProjectionPanel,
  connectorProjectionsSize,
} from "@/core/schematic";
import type { ConnectorProjection, ConnectorTypeDefinition, DocumentComponent } from "@/core/types";
import type { Translate } from "@/i18n";
import { componentArtwork, inlineComponentArtwork } from "./component-artwork";
import { palette } from "./palette";
import { el, ellipsize, estimatedTextWidth, text } from "./svg";

export { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH };

const PANEL_Y = 17;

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
  const bundled = builtInConnectorTypes.find(({ id }) => id === type.id);
  return (
    !!bundled &&
    type.name === bundled.name &&
    type.manufacturer === bundled.manufacturer &&
    type.series === bundled.series &&
    type.partNumber === bundled.partNumber &&
    geometrySignature(type) === geometrySignature(bundled)
  );
}

/** Use the saved description before consulting the bundled library. */
export function connectorDisplayLabel(
  type: ConnectorTypeDefinition,
  components: readonly DocumentComponent[] | undefined,
  field: "name" | "shortName",
  componentAssignments = false,
  locale?: string,
): string {
  const saved = documentConnectorLabel(components, type, field, locale);
  if (saved !== undefined) return saved;
  const fallback = field === "name" ? type.name : type.partNumber;
  if (componentAssignments || !connectorMatchesLibrary(type)) return fallback;
  return field === "name" ? componentName(type.id, fallback) : componentShortName(type.id, fallback);
}

interface StandaloneProjection {
  locale: string;
  inlineArtwork(source: string): Element | undefined;
}

function drawArtwork(
  parent: SVGElement,
  source: string,
  width: number,
  height: number,
  standalone?: StandaloneProjection,
): boolean {
  const artwork = standalone ? standalone.inlineArtwork(source) : inlineComponentArtwork(source);
  if (!artwork) return false;
  artwork.setAttribute("x", String(MARGIN));
  artwork.setAttribute("y", String(PANEL_Y + MARGIN));
  artwork.setAttribute("width", String(width));
  artwork.setAttribute("height", String(height));
  // The standalone SVG has no print stylesheet to override its viewport.
  if (!standalone) {
    artwork.setAttribute(
      "style",
      `${artwork.getAttribute("style") ?? ""}; width: ${width}px; height: ${height}px`,
    );
  }
  artwork.setAttribute("preserveAspectRatio", "xMidYMid meet");
  parent.appendChild(artwork);
  return true;
}

/** Draw the same views on the sheet, in the schematic and in the catalogue chooser. */
export function drawConnectorProjections(
  parent: SVGElement,
  type: ConnectorTypeDefinition,
  t: Translate,
  options: {
    x?: number;
    y?: number;
    components?: readonly DocumentComponent[];
    componentAssignments?: boolean;
    /** A passive image uses independent text measurements and scoped artwork. */
    standalone?: StandaloneProjection;
  } = {},
): SVGGElement {
  const { x = 0, y = 0, standalone } = options;
  const group = el(
    "g",
    {
      transform: `translate(${x},${y})`,
      ...(!standalone && { "pointer-events": "none" }),
    },
    parent,
  );
  const theme = palette();
  const measure = standalone ? estimatedTextWidth : undefined;
  const descriptor = options.components?.find(
    (component) => component.type === "connector" && component.id === type.id,
  );
  const properties = descriptor?.properties as Record<string, unknown> | undefined;
  // Legacy aliases point to their original connector ID. Current version choices use sourceComponentId.
  const sourceId =
    descriptor?.sourceComponentId ??
    (typeof properties?.sourceConnectorId === "string" ? properties.sourceConnectorId : type.id);
  const builtin = builtInConnectorTypes.find(({ id }) => id === sourceId);
  const libraryEntry = componentById(sourceId);
  const entry = descriptor ?? (options.componentAssignments ? undefined : libraryEntry);
  const saved = descriptor && documentConnectorTypes([descriptor], undefined)[0];
  const matchesGeometry = saved
    ? geometrySignature(type) === geometrySignature(saved)
    : !options.componentAssignments &&
      builtin !== undefined &&
      geometrySignature(type) === geometrySignature(builtin);
  const matchesLibraryGeometry =
    builtin !== undefined && geometrySignature(type) === geometrySignature(builtin);
  const projection = (role: string): string | undefined => {
    if (!matchesGeometry) return undefined;
    if (descriptor?.artwork !== undefined)
      return componentArtwork(type.id, role, descriptor, !options.componentAssignments);
    if (options.componentAssignments || !matchesLibraryGeometry) return undefined;
    if (descriptor && saved && !canUseLibraryArtwork(descriptor, sourceId)) return undefined;
    return componentArtwork(sourceId, role);
  };
  const artwork = {
    wire: projection("wireSide"),
    latch: projection("latchSide"),
    top: projection("topSide"),
  };
  const size = connectorProjectionsSize(type);
  const [wireLabel, latchLabel] =
    entry?.type === "connector" &&
    (entry.properties as Record<string, unknown> | undefined)?.terminalViews === true
      ? [t("schematic.connector.terminalsSide"), t("schematic.connector.socketSide")]
      : [
          t("schematic.connector.wireSide"),
          t(type.topSide ? "schematic.connector.matingSide" : "schematic.connector.latchSide"),
        ];
  const captions: { name: "wire" | "latch" | "top"; view: ConnectorProjection; label: string }[] = [
    { name: "wire", view: type.wireSide, label: wireLabel },
    { name: "latch", view: type.latchSide, label: latchLabel },
  ];
  if (type.topSide) {
    captions.push({
      name: "top",
      view: type.topSide,
      label: t(
        matchesGeometry &&
          entry?.type === "connector" &&
          (entry.properties as Record<string, unknown> | undefined)?.thirdView === "side"
          ? "schematic.connector.sideView"
          : "schematic.connector.topSide",
      ),
    });
  }
  for (const [index, pane] of captions.entries()) {
    const { x: panelX, y: panelY, w: panelW, h: panelH } = connectorProjectionPanel(index);
    const viewportW = panelW - 2 * MARGIN;
    const viewportH = panelH - 2 * MARGIN;
    const scale = Math.min(viewportW, viewportH) / 100;
    const left = (panelW - 100 * scale) / 2;
    const top = PANEL_Y + (panelH - 100 * scale) / 2;
    const view = el(
      "g",
      {
        transform: `translate(${panelX},${panelY})`,
        ...(!standalone && { "data-connector-view": pane.name }),
      },
      group,
    );
    text(
      panelW / 2,
      13,
      ellipsize(pane.label, 10.5, panelW, true, measure),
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
    const source = artwork[pane.name];
    if (source && drawArtwork(view, source, viewportW, viewportH, standalone)) continue;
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
      const mark = el(
        "g",
        {
          ...(!standalone && { "data-connector-contact": contact.label }),
          "aria-label": contact.label,
        },
        view,
      );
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
        ellipsize(contact.label, 9.5, room, true, measure),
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
  const caption = connectorDisplayLabel(
    type,
    options.components,
    "shortName",
    options.componentAssignments,
    standalone?.locale,
  );
  if (caption) {
    text(
      size.w / 2,
      size.h - 6,
      ellipsize(caption, 10, size.w - 2 * MARGIN, false, measure),
      {
        "font-size": 10,
        "text-anchor": "middle",
        fill: theme.textDim,
        ...(!standalone && type.partNumber ? { "data-connector-part-number": type.partNumber } : {}),
      },
      group,
    );
  }
  return group;
}
