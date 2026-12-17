import { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH } from "@/core/schematic";
import type { ConnectorTypeDefinition } from "@/core/types";
import type { Translate } from "@/i18n";
import { palette } from "./palette";
import { el, ellipsize, text } from "./svg";

export { CONNECTOR_PROJECTIONS_HEIGHT, CONNECTOR_PROJECTIONS_WIDTH };

const PANEL_W = 114;
const PANEL_H = 108;
const PANEL_Y = 17;
const MARGIN = 8;
const SCALE = (PANEL_W - 2 * MARGIN) / 100;
const TOP = PANEL_Y + (PANEL_H - 100 * SCALE) / 2;

/** Draw the same two views in the schematic and the catalogue chooser. */
export function drawConnectorProjections(
  parent: SVGElement,
  type: ConnectorTypeDefinition,
  t: Translate,
  options: { x?: number; y?: number } = {},
): SVGGElement {
  const { x = 0, y = 0 } = options;
  const group = el("g", { transform: `translate(${x},${y})`, "pointer-events": "none" }, parent);
  const theme = palette();
  const captions = [
    { name: "wire", view: type.wireSide, label: t("schematic.connector.wireSide"), x: 8 },
    { name: "latch", view: type.latchSide, label: t("schematic.connector.latchSide"), x: 134 },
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
