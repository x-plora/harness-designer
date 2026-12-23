import { colorsOf } from "@/core/colors";
import { documentComponentLabel, isCableEquipmentComponent } from "@/core/component-library";
import { equipmentActualLengthMm, equipmentAtConnector, equipmentDefinition } from "@/core/equipment";
import type { HarnessDoc, Rect } from "@/core/types";
import type { Locale, Translate } from "@/i18n";
import { drawEquipmentArtwork } from "./equipment";
import { el, estimatedTextWidth, text } from "./svg";
import { palette } from "./palette";

const MARGIN = 12;
const FONT = 11;
const WIRE_PITCH = 24;
const BODY_WIDTH = 112;
const BODY_HEIGHT = 72;
const HEADER_HEIGHT = 54;

interface EquipmentGraphicOptions {
  y: number;
  minWidth: number;
  inlineArtwork(source: string): Element | undefined;
}

/** Text from a drawing must remain valid in an independently parsed XML image. */
function printable(value: string): string {
  return [...value]
    .map((character) => {
      const cp = character.codePointAt(0)!;
      return cp === 9 ||
        cp === 10 ||
        cp === 13 ||
        (cp >= 32 && cp <= 0xd7ff) ||
        (cp >= 0xe000 && cp <= 0xfffd) ||
        cp >= 0x10000
        ? character
        : "\uFFFD";
    })
    .join("");
}

/** Draw the separate factory cable conductors against the common physical connector pins.
 * The caller supplies the same standalone artwork scope as the connector projections.
 */
export function drawAssemblyEquipment(
  parent: SVGElement,
  doc: HarnessDoc,
  connectorNodeId: string,
  pins: readonly string[],
  t: Translate,
  locale: Locale,
  options: EquipmentGraphicOptions,
): { w: number; h: number } | undefined {
  const instances = equipmentAtConnector(doc, connectorNodeId);
  if (!instances.length) return undefined;
  const connector = doc.nodes.find(({ id }) => id === connectorNodeId);
  const connectorName = printable(connector?.name || connectorNodeId);
  const contacts = new Map(doc.contacts?.map((contact) => [contact.id, contact]));
  const wires = new Map(doc.wires?.map((wire) => [wire.id, wire]));
  const cards = instances.map((instance) => {
    const definition = equipmentDefinition(doc, instance);
    const component = isCableEquipmentComponent(definition) ? definition : undefined;
    const body = doc.nodes.find(({ id }) => id === instance.equipmentNodeId);
    const designation = body?.name || instance.equipmentNodeId;
    const name =
      instance.displayName?.trim() ||
      documentComponentLabel(doc.components, instance.componentId, "equipment", "name", locale);
    const heading = printable([designation, name].filter(Boolean).join(" · "));
    const article = printable(`${t("production.column.partNumber")}: ${component?.partNumber ?? "?"}`);
    const length = `${t("equipment.actualLength")}: ${equipmentActualLengthMm(doc, instance) ?? "?"}`;
    const conductorIds =
      component?.properties.conductors.map(({ id }) => id) ?? Object.keys(instance.wireIds).sort();
    const conductors = conductorIds.flatMap((id) => {
      const wireId = instance.wireIds[id];
      const wire = wireId && wires.get(wireId);
      if (!wire) return [];
      const end = [contacts.get(wire.from), contacts.get(wire.to)].find(
        (contact) => contact?.nodeId === connectorNodeId,
      );
      const pin = end?.cavity ?? "";
      return [{ color: wire.color, pin, label: printable(`${wire.color} · ${connectorName}.${pin || "?"}`) }];
    });
    const h = HEADER_HEIGHT + Math.max(BODY_HEIGHT, conductors.length * WIRE_PITCH) + MARGIN;
    return { component, heading, article, length, conductors, h };
  });

  const sectionTitle = t("production.assembly.equipment");
  const labelWidth = (value: string): number => estimatedTextWidth(value, FONT) * 1.4;
  const wireStartX = MARGIN + BODY_WIDTH;
  const cardWidth = Math.max(
    280,
    ...cards.flatMap(({ heading, article, length, conductors }) => [
      labelWidth(heading) + 2 * MARGIN,
      labelWidth(article) + 2 * MARGIN,
      labelWidth(length) + 2 * MARGIN,
      ...conductors.map(({ label }) => wireStartX + labelWidth(label) + MARGIN),
    ]),
  );
  const usedPins = new Set(cards.flatMap(({ conductors }) => conductors.map(({ pin }) => pin)));
  const connectedPins = pins.filter((pin) => usedPins.has(pin));
  const connectorWidth = Math.max(
    70,
    ...[connectorName, ...connectedPins].map((label) => labelWidth(label) + 2 * MARGIN),
  );
  const w = Math.max(
    options.minWidth,
    cardWidth + 116 + connectorWidth + MARGIN,
    labelWidth(sectionTitle) + 2 * MARGIN,
  );
  const cardsTop = 30;
  const h = cardsTop + cards.reduce((sum, card) => sum + card.h, 0) + MARGIN;
  const connectorX = w - connectorWidth - MARGIN;
  const pinSpacing = Math.min(42, (h - cardsTop - 48) / Math.max(1, connectedPins.length));
  const connectorHeight = 36 + connectedPins.length * pinSpacing;
  const connectorY = cardsTop + (h - cardsTop - connectorHeight) / 2;
  const pinY = new Map(
    connectedPins.map((pin, index) => [pin, connectorY + 28 + (index + 0.5) * pinSpacing]),
  );
  const group = el("g", { transform: `translate(0,${options.y})` }, parent);
  const theme = palette();
  text(MARGIN, 16, sectionTitle, { "font-size": FONT + 1, "font-weight": 600, fill: theme.text }, group);

  const bodyLayer = el("g", {}, group);
  const wireLayer = el("g", {}, group);
  let y = cardsTop;
  for (const card of cards) {
    const row = el("g", { "aria-label": card.heading }, bodyLayer);
    el("line", { x1: MARGIN, y1: y, x2: cardWidth, y2: y, stroke: theme.tableLine }, row);
    text(MARGIN, y + 15, card.heading, { "font-size": FONT + 1, "font-weight": 600, fill: theme.text }, row);
    text(MARGIN, y + 31, card.article, { "font-size": FONT, fill: theme.text }, row);
    text(MARGIN, y + 45, card.length, { "font-size": FONT, fill: theme.text }, row);
    if (card.component) {
      const rect: Rect = {
        x: MARGIN,
        y: y + HEADER_HEIGHT,
        w: BODY_WIDTH,
        h: Math.max(BODY_HEIGHT, card.conductors.length * WIRE_PITCH),
      };
      drawEquipmentArtwork(row, card.component, rect, "xMidYMid", options.inlineArtwork);
    }
    for (const [index, conductor] of card.conductors.entries()) {
      const fromY = y + HEADER_HEIGHT + index * WIRE_PITCH + 16;
      const toY = pinY.get(conductor.pin);
      const routeEnd = cardWidth;
      const bend = (connectorX - routeEnd) / 2;
      const d =
        `M${wireStartX},${fromY} H${routeEnd}` +
        (toY === undefined
          ? ""
          : ` C${routeEnd + bend},${fromY} ${connectorX - bend},${toY} ${connectorX},${toY}`);
      const recognized = colorsOf(conductor.color, false);
      const band = recognized?.every((color) => /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(color))
        ? recognized
        : ["#9aa3ad"];
      const attrs = { d, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
      el("path", { ...attrs, stroke: theme.swatchBorder, "stroke-width": 4 }, wireLayer);
      el("path", { ...attrs, stroke: band[0]!, "stroke-width": 2.5 }, wireLayer);
      for (const [mark, color] of band.slice(1).entries()) {
        el(
          "path",
          {
            ...attrs,
            stroke: color,
            "stroke-width": 2.5,
            "stroke-dasharray": `5 ${5 * band.length}`,
            "stroke-dashoffset": -mark * 5,
          },
          wireLayer,
        );
      }
      text(wireStartX + 5, fromY - 5, conductor.label, { "font-size": FONT, fill: theme.text }, wireLayer);
    }
    y += card.h;
  }
  if (connectedPins.length) {
    el(
      "rect",
      {
        x: connectorX,
        y: connectorY,
        width: connectorWidth,
        height: connectorHeight,
        rx: 4,
        fill: theme.tableHeadBg,
        stroke: theme.tableBorder,
      },
      group,
    );
    text(
      connectorX + connectorWidth / 2,
      connectorY + 16,
      connectorName,
      {
        "font-size": FONT + 1,
        "font-weight": 600,
        "text-anchor": "middle",
        fill: theme.text,
      },
      group,
    );
    for (const [pin, cy] of pinY) {
      el("circle", { cx: connectorX, cy, r: 4, fill: theme.tableBg, stroke: theme.text }, group);
      text(connectorX + MARGIN, cy + 4, printable(pin), { "font-size": FONT, fill: theme.text }, group);
    }
  }
  return { w, h };
}
