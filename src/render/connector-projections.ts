import packedTypes from "@/core/connector-types.json";
import { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH } from "@/core/schematic";
import type { ConnectorProjection, ConnectorTypeDefinition } from "@/core/types";
import type { Translate } from "@/i18n";
import ampRear from "../../connectors/AMP_282191-1_rear.svg?raw";
import ampTop from "../../connectors/AMP_282191-1_top.svg?raw";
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

const PANEL_W = 114;
const PANEL_H = 108;
const PANEL_Y = 17;
const MARGIN = 8;
const SCALE = (PANEL_W - 2 * MARGIN) / 100;
const TOP = PANEL_Y + (PANEL_H - 100 * SCALE) / 2;

const artworkByType = new Map<string, { wire: string; latch: string; terminalViews?: true }>([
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

function geometrySignature({ pins, wireSide, latchSide }: ConnectorTypeDefinition): string {
  const projection = ({ outlines, contacts }: ConnectorProjection) => [
    outlines.map((outline) => outline.map(({ x, y }) => [x, y])),
    contacts.map(({ label, x, y }) => [label, x, y]),
  ];
  return JSON.stringify([[...pins].sort(), projection(wireSide), projection(latchSide)]);
}

function drawArtwork(parent: SVGElement, source: string): void {
  let template = artworkTemplates.get(source);
  if (!template) {
    template = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
    if (template.namespaceURI !== SVGNS || template.localName !== "svg") {
      throw new Error("Invalid bundled connector SVG");
    }
    // The bundled drawings' IDs are unreferenced and would be repeated on the sheet.
    template.removeAttribute("id");
    for (const element of template.querySelectorAll("[id]")) element.removeAttribute("id");
    template.setAttribute("x", String(MARGIN));
    template.setAttribute("y", String(PANEL_Y + MARGIN));
    const width = PANEL_W - 2 * MARGIN;
    const height = PANEL_H - 2 * MARGIN;
    template.setAttribute("width", String(width));
    template.setAttribute("height", String(height));
    // Keep the viewport when the print stylesheet resizes the outer sheet SVG.
    template.setAttribute("style", `width: ${width}px; height: ${height}px`);
    template.setAttribute("preserveAspectRatio", "xMidYMid meet");
    artworkTemplates.set(source, template);
  }
  parent.appendChild(template.cloneNode(true));
}

/** Draw the same two views on the sheet, in the schematic and in the catalogue chooser. */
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
  const [wireLabel, latchLabel] = entry?.terminalViews
    ? [t("schematic.connector.terminalsSide"), t("schematic.connector.socketSide")]
    : [t("schematic.connector.wireSide"), t("schematic.connector.latchSide")];
  const captions = [
    { name: "wire", view: type.wireSide, label: wireLabel, x: 8 },
    { name: "latch", view: type.latchSide, label: latchLabel, x: 134 },
  ] as const;
  for (const pane of captions) {
    const view = el("g", { transform: `translate(${pane.x},0)`, "data-connector-view": pane.name }, group);
    text(
      PANEL_W / 2,
      13,
      ellipsize(pane.label, 10.5, PANEL_W, true),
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
        width: PANEL_W,
        height: PANEL_H,
        rx: 4,
        fill: theme.tableHeadBg,
        stroke: theme.tableLine,
      },
      view,
    );
    if (artwork) {
      drawArtwork(view, artwork[pane.name]);
      continue;
    }
    for (const outline of pane.view.outlines) {
      el(
        "polyline",
        {
          points: outline.map((point) => `${MARGIN + point.x * SCALE},${TOP + point.y * SCALE}`).join(" "),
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
      const cx = MARGIN + contact.x * SCALE;
      const cy = TOP + contact.y * SCALE;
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
      const labelY = cy + 12 <= PANEL_Y + PANEL_H - 3 ? cy + 12 : cy - 6;
      const room = 2 * Math.min(cx - 3, PANEL_W - cx - 3);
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
  if (type.partNumber) {
    text(
      CONNECTOR_PROJECTIONS_WIDTH / 2,
      CONNECTOR_PROJECTIONS_HEIGHT - 6,
      ellipsize(type.partNumber, 10, 240),
      {
        "font-size": 10,
        "text-anchor": "middle",
        fill: theme.textDim,
        "data-connector-part-number": type.partNumber,
      },
      group,
    );
  }
  return group;
}
