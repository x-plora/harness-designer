import packedTypes from "@/core/connector-types.json";
import {
  CONNECTOR_PROJECTIONS_HEIGHT,
  CONNECTOR_PROJECTIONS_WIDTH,
  connectorProjectionsSize,
} from "@/core/schematic";
import type { ConnectorProjection, ConnectorTypeDefinition } from "@/core/types";
import type { Translate } from "@/i18n";
import ampRear from "../../connectors/AMP_282191-1_rear.svg?raw";
import ampTop from "../../connectors/AMP_282191-1_top.svg?raw";
import aptivFront from "../../connectors/Aptiv_33504115_BLACK_front.svg?raw";
import aptivRear from "../../connectors/Aptiv_33504115_BLACK_rear.svg?raw";
import aptivTop from "../../connectors/Aptiv_33504115_BLACK_top.svg?raw";
import dcSmLatchRear from "../../connectors/DC_SM_4P_latch_rear.svg?raw";
import dcSmLatchTop from "../../connectors/DC_SM_4P_latch_top.svg?raw";
import dcSmPanelRear from "../../connectors/DC_SM_4P_panel_rear.svg?raw";
import dcSmPanelTop from "../../connectors/DC_SM_4P_panel_top.svg?raw";
import dinSocket from "../../connectors/DIN43650-C_8mm_socket.svg?raw";
import dinTerminals from "../../connectors/DIN43650-C_8mm_terminals.svg?raw";
import delphi12162279Rear from "../../connectors/Delphi_12162279_rear.svg?raw";
import delphi12162279Top from "../../connectors/Delphi_12162279_top.svg?raw";
import delphiRear from "../../connectors/Delphi_15300027_rear.svg?raw";
import delphiTop from "../../connectors/Delphi_15300027_top.svg?raw";
import sb202Socket from "../../connectors/SB202-L_socket.svg?raw";
import sb202DiodeSocket from "../../connectors/SB202-L_socket_diode.svg?raw";
import sb202Terminals from "../../connectors/SB202-L_terminals.svg?raw";
import sb202DiodeTerminals from "../../connectors/SB202-L_terminals_diode.svg?raw";
import { palette } from "./palette";
import { el, ellipsize, SVGNS, text } from "./svg";

export { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH };

const PANEL_Y = 17;
const MARGIN = 8;

const APTIV_BLACK = "aptiv-33504115-black";
const artworkByType = new Map<string, { wire: string; latch: string; top?: string; terminalViews?: true }>([
  [APTIV_BLACK, { wire: aptivRear, latch: aptivFront, top: aptivTop }],
  ["delphi-15300027", { wire: delphiRear, latch: delphiTop }],
  ["te-282191-1", { wire: ampRear, latch: ampTop }],
  ["delphi-12162279", { wire: delphi12162279Rear, latch: delphi12162279Top }],
  ["dc-sm-4p-latch", { wire: dcSmLatchRear, latch: dcSmLatchTop }],
  ["dc-sm-4p-panel", { wire: dcSmPanelRear, latch: dcSmPanelTop }],
  ["din43650-c-8mm", { wire: dinTerminals, latch: dinSocket, terminalViews: true }],
  ["sb202-l", { wire: sb202Terminals, latch: sb202Socket, terminalViews: true }],
  ["sb202-l-diode", { wire: sb202DiodeTerminals, latch: sb202DiodeSocket, terminalViews: true }],
]);
const bundledGeometry = new Map(packedTypes.map((type) => [type.id, geometrySignature(type)]));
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
  options: { x?: number; y?: number } = {},
): SVGGElement {
  const { x = 0, y = 0 } = options;
  const group = el("g", { transform: `translate(${x},${y})`, "pointer-events": "none" }, parent);
  const theme = palette();
  const entry = artworkByType.get(type.id);
  const artwork = entry && geometrySignature(type) === bundledGeometry.get(type.id) ? entry : undefined;
  const size = connectorProjectionsSize(type);
  const [wireLabel, latchLabel] = entry?.terminalViews
    ? [t("schematic.connector.terminalsSide"), t("schematic.connector.socketSide")]
    : [
        t("schematic.connector.wireSide"),
        t(type.topSide ? "schematic.connector.matingSide" : "schematic.connector.latchSide"),
      ];
  const captions = type.topSide
    ? ([
        {
          name: "wire",
          view: type.wireSide,
          label: wireLabel,
          x: MARGIN,
          y: 0,
          w: size.w - 2 * MARGIN,
          h: 225,
        },
        {
          name: "latch",
          view: type.latchSide,
          label: latchLabel,
          x: MARGIN,
          y: 242,
          w: size.w - 2 * MARGIN,
          h: 225,
        },
        {
          name: "top",
          view: type.topSide,
          label: t("schematic.connector.topSide"),
          x: MARGIN,
          y: 484,
          w: size.w - 2 * MARGIN,
          h: 141,
        },
      ] as const)
    : ([
        { name: "wire", view: type.wireSide, label: wireLabel, x: 8, y: 0, w: 114, h: 108 },
        { name: "latch", view: type.latchSide, label: latchLabel, x: 134, y: 0, w: 114, h: 108 },
      ] as const);
  for (const pane of captions) {
    const { w: panelW, h: panelH } = pane;
    const scale = Math.min(panelW - 2 * MARGIN, panelH - 10) / 100;
    const left = (panelW - 100 * scale) / 2;
    const top = PANEL_Y + (panelH - 100 * scale) / 2;
    const view = el(
      "g",
      { transform: `translate(${pane.x},${pane.y})`, "data-connector-view": pane.name },
      group,
    );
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
  const reconstructed = type.id === APTIV_BLACK && !!type.topSide;
  if (type.partNumber) {
    text(
      size.w / 2,
      size.h - (reconstructed ? 42 : 6),
      ellipsize(type.partNumber, 10, size.w - 2 * MARGIN),
      {
        "font-size": 10,
        "text-anchor": "middle",
        fill: theme.textDim,
        "data-connector-part-number": type.partNumber,
      },
      group,
    );
  }
  if (reconstructed) {
    const keys = [
      "schematic.connector.reconstructedWarning1",
      "schematic.connector.reconstructedWarning2",
      "schematic.connector.reconstructedWarning3",
    ];
    for (const [index, key] of keys.entries()) {
      text(
        size.w / 2,
        size.h - 30 + index * 12,
        t(key),
        {
          "font-size": 10.5,
          "text-anchor": "middle",
          fill: theme.text,
        },
        group,
      );
    }
  }
  return group;
}
