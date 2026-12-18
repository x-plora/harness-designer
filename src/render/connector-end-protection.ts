import { componentById, componentShortName } from "@/core/component-library";
import { activeConnectorEndProtection, connectorEndTargets } from "@/core/connector-end-protection";
import { cell, isCavityTable, nodeForTable, tableColumns } from "@/core/doc";
import { clamp, inflate, rectUnion } from "@/core/geometry";
import { freeSpot, overlaps } from "@/core/overlap";
import type { HarnessDoc, HNode, Point, Rect, Table } from "@/core/types";
import type { ActiveEndContactProtection } from "@/core/connector-end-protection";
import type { Translate } from "@/i18n";
import { artworkUrl, componentArtwork } from "./component-artwork";
import { palette } from "./palette";
import { el, SVGNS, text, textWidth } from "./svg";

type ProtectionArtwork = readonly [string] | readonly [string, string];

const previewCache = new Map<string, ProtectionArtwork>();

/** Use the paired projections when available, or a single schematic preview. */
function protectionArtwork(productId: string): ProtectionArtwork | undefined {
  const component = componentById(productId);
  if (!component || !["terminal", "boot", "insulator", "heat-shrink"].includes(component.type))
    return undefined;
  const sideImage = componentArtwork(productId, "side");
  const otherImage = componentArtwork(productId, "opening") ?? componentArtwork(productId, "top");
  if (sideImage && otherImage) return [sideImage, otherImage];
  const preview = componentArtwork(productId, "preview");
  return preview ? [preview] : undefined;
}

export function connectorEndProtectionPreview(productId: string): ProtectionArtwork | undefined {
  const cached = previewCache.get(productId);
  if (cached) return cached;
  const artwork = protectionArtwork(productId);
  if (!artwork) return undefined;
  const preview =
    artwork.length === 1
      ? ([artworkUrl(artwork[0])] as const)
      : ([artworkUrl(artwork[0]), artworkUrl(artwork[1])] as const);
  previewCache.set(productId, preview);
  return preview;
}

const FONT = 11;
const ROW = 15;
const CONNECTOR_HALF = 14;

function heatShrinkLabel(heatShrink: ActiveEndContactProtection["heatShrink"], t: Translate): string {
  if (!heatShrink) return "";
  const count = heatShrink.mode === "wires" ? heatShrink.wireIds.length : 0;
  if (heatShrink.mode === "wires" && !count) return "";
  const scope =
    heatShrink.mode === "terminal"
      ? t("connectorEndProtection.sheet.heatShrinkTerminal")
      : t(
          count === 1
            ? "connectorEndProtection.sheet.heatShrinkWire"
            : "connectorEndProtection.sheet.heatShrinkWires",
          { count },
        );
  return heatShrink.productId ? `${componentShortName(heatShrink.productId)} · ${scope}` : scope;
}

const PADDING = 8;
const CARD_PADDING = 6;
const CARD_GAP = 4;
const VIEW_WIDTH = 112;
const VIEW_HEIGHT = 70;
const VIEW_GAP = 4;
const CONTACT_LINE_WIDTH = 240;

interface ProtectionTableItem {
  title: string;
  contacts: string[];
  productId?: string;
  artwork?: ProtectionArtwork;
  heatShrink?: true;
  h: number;
}

export interface ConnectorEndProtectionTableLayout {
  w: number;
  h: number;
  items: readonly ProtectionTableItem[];
  /** Display text only. The table stores the termination catalogue designation. */
  terminations?: ReadonlyMap<number, string>;
}

/** Groups the same product once while keeping every contact number visible. */
function contactLines(labels: readonly string[]): string[] {
  const lines: string[] = [];
  let line = "";
  for (const label of labels) {
    const next = line ? `${line}, ${label}` : label;
    if (line && textWidth(next, FONT) > CONTACT_LINE_WIDTH) {
      lines.push(line);
      line = label;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function terminationLabels(
  doc: HarnessDoc,
  table: Table,
  node: HNode,
  contacts: readonly ActiveEndContactProtection[],
): ReadonlyMap<number, string> {
  const { cavity, termination } = tableColumns(table);
  const labels = new Map<number, string>();
  if (termination === undefined || !contacts.length) return labels;

  // Only a uniquely declared source row identifies an individual wire.
  const rowWires = new Map<number, string | undefined>();
  for (const wire of doc.wires ?? []) {
    for (const source of wire.sources ?? []) {
      if (source.tableId !== table.id) continue;
      if (rowWires.has(source.row) && rowWires.get(source.row) !== wire.id)
        rowWires.set(source.row, undefined);
      else rowWires.set(source.row, wire.id);
    }
  }
  const bareWires = new Set(
    contacts.some(({ label }) => !label)
      ? connectorEndTargets(doc, node.id)
          .find(({ contactId }) => !contactId)
          ?.wires.map(({ id }) => id)
      : [],
  );
  table.rows.forEach((row, index) => {
    const label = cell(row, cavity);
    const wireId = rowWires.get(index);
    if (!label && (!wireId || !bareWires.has(wireId))) return;
    const matching = contacts.filter((contact) => contact.label === label);
    if (matching.length !== 1) return;
    const { terminal, insulator, heatShrink } = matching[0]!;
    const stored = row[termination] ?? "";
    const designation = stored.trim() ? stored : (terminal?.id ?? "");
    const parts = [designation];
    if (insulator) parts.push(componentShortName(insulator.id));
    if (
      heatShrink &&
      (heatShrink.mode === "terminal" || (wireId !== undefined && heatShrink.wireIds.includes(wireId)))
    ) {
      parts.push(componentShortName(heatShrink.productId ?? "heat-shrink"));
    }
    const display = parts.filter(Boolean).join(" + ");
    if (display && display !== stored) labels.set(index, display);
  });
  return labels;
}

/** Derives the table header from the currently applicable parts and contacts. */
export function layoutTableEndProtection(
  doc: HarnessDoc,
  table: Table,
  t: Translate,
): ConnectorEndProtectionTableLayout | undefined {
  if (!isCavityTable(table)) return undefined;
  const node = nodeForTable(doc, table);
  if (!node?.endProtection) return undefined;
  const { boot, contacts } = activeConnectorEndProtection(doc, node);
  const products = new Map<string, { title: string; contacts: Set<string> }>();
  const addProduct = (id: string, title: string, contact = ""): void => {
    let entry = products.get(id);
    if (!entry) {
      entry = { title, contacts: new Set<string>() };
      products.set(id, entry);
    }
    if (contact) entry.contacts.add(contact);
  };
  if (boot) addProduct(boot.id, componentShortName(boot.id, boot.partNumber));

  const shrink = new Map<string, { title: string; productId?: string; contacts: Set<string> }>();
  for (const { label, terminal, insulator, heatShrink } of contacts) {
    if (terminal) addProduct(terminal.id, componentShortName(terminal.id, terminal.partNumber), label);
    if (insulator)
      addProduct(
        insulator.id,
        componentShortName(insulator.id, insulator.partNumber || insulator.terminalId),
        label,
      );
    const scope = heatShrinkLabel(heatShrink, t);
    if (heatShrink && scope) {
      const { productId, mode } = heatShrink;
      const count = mode === "wires" ? heatShrink.wireIds.length : 0;
      // The title describes the scope at each contact. Keep groups with
      // different wire counts apart even when their material is identical.
      const key = JSON.stringify([productId, mode, count]);
      let group = shrink.get(key);
      if (!group) {
        group = { title: scope, productId, contacts: new Set() };
        shrink.set(key, group);
      }
      group.contacts.add(label);
    }
  }

  const items = Array.from(products, ([productId, { title, contacts }]): ProtectionTableItem => {
    const artwork = protectionArtwork(productId);
    const lines = contactLines([...contacts]);
    return {
      title,
      contacts: lines,
      productId,
      artwork,
      h: 2 * CARD_PADDING + (1 + lines.length) * ROW + (artwork ? VIEW_HEIGHT + CARD_GAP : 0),
    };
  });
  for (const { title, productId, contacts } of shrink.values()) {
    const labels = [...contacts];
    const lines =
      labels.length > 1 ? contactLines(labels.map((label) => label || t("connectorEnd.bare"))) : [];
    const artwork = productId ? protectionArtwork(productId) : undefined;
    items.push({
      title: lines.length ? title : [labels[0], title].filter(Boolean).join(" · "),
      contacts: lines,
      productId,
      artwork,
      heatShrink: true,
      h: 2 * CARD_PADDING + (1 + lines.length) * ROW + (artwork ? VIEW_HEIGHT + CARD_GAP : 0),
    });
  }
  if (!items.length) return undefined;

  const w =
    Math.max(
      ...items.map(({ title, contacts, artwork }) =>
        Math.max(
          textWidth(title, FONT, true),
          ...contacts.map((line) => textWidth(line, FONT)),
          artwork ? artwork.length * VIEW_WIDTH + (artwork.length - 1) * VIEW_GAP : 0,
        ),
      ),
    ) +
    2 * (CARD_PADDING + PADDING);
  const h = items.reduce((height, item) => height + item.h, 0) + (items.length - 1) * CARD_GAP + 2 * PADDING;
  const terminations = terminationLabels(doc, table, node, contacts);
  return { w, h, items, ...(terminations.size ? { terminations } : {}) };
}

const artworkTemplates = new Map<string, Element>();

/** Embed the local drawings in the sheet so printing and raster export use the same SVG. */
function drawProtectionArtwork(parent: SVGElement, source: string, x: number, y: number): void {
  let template = artworkTemplates.get(source);
  if (!template) {
    template = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
    if (template.namespaceURI !== SVGNS || template.localName !== "svg") {
      throw new Error("Invalid bundled end protection SVG");
    }
    // Reference drawings carry only unreferenced IDs. Avoid duplicates on the sheet.
    template.removeAttribute("id");
    for (const element of template.querySelectorAll("[id]")) element.removeAttribute("id");
    artworkTemplates.set(source, template);
  }
  el(
    "rect",
    { x, y, width: VIEW_WIDTH, height: VIEW_HEIGHT, fill: "#fff", stroke: palette().tableLine, rx: 3 },
    parent,
  );
  const image = template.cloneNode(true) as Element;
  const width = VIEW_WIDTH - 8;
  const height = VIEW_HEIGHT - 8;
  image.setAttribute("x", String(x + 4));
  image.setAttribute("y", String(y + 4));
  image.setAttribute("width", String(width));
  image.setAttribute("height", String(height));
  image.setAttribute("style", `width: ${width}px; height: ${height}px`);
  image.setAttribute("preserveAspectRatio", "xMidYMid meet");
  parent.appendChild(image);
}

export function drawTableEndProtection(
  parent: SVGElement,
  layout: ConnectorEndProtectionTableLayout,
  x: number,
  y: number,
): void {
  const theme = palette();
  const group = el(
    "g",
    {
      transform: `translate(${x},${y})`,
      "pointer-events": "none",
      "data-table-end-protection": "true",
    },
    parent,
  );
  let top = PADDING;
  const w = layout.w - 2 * PADDING;
  for (const item of layout.items) {
    const card = el(
      "g",
      {
        transform: `translate(${PADDING},${top})`,
        ...(item.productId ? { "data-end-protection-part": item.productId } : {}),
        ...(item.heatShrink ? { "data-end-protection-heat-shrink": "true" } : {}),
      },
      group,
    );
    el(
      "rect",
      { x: 0, y: 0, width: w, height: item.h, fill: theme.tableHeadBg, stroke: theme.tableLine, rx: 4 },
      card,
    );
    text(
      CARD_PADDING,
      CARD_PADDING + FONT,
      item.title,
      { "font-size": FONT, "font-weight": 600, fill: theme.text },
      card,
    );
    item.contacts.forEach((line, i) =>
      text(
        CARD_PADDING,
        CARD_PADDING + FONT + (i + 1) * ROW,
        line,
        { "font-size": FONT, fill: theme.text },
        card,
      ),
    );
    if (item.artwork) {
      const viewY = CARD_PADDING + (1 + item.contacts.length) * ROW + CARD_GAP;
      const viewX = (w - item.artwork.length * VIEW_WIDTH - (item.artwork.length - 1) * VIEW_GAP) / 2;
      item.artwork.forEach((source, i) =>
        drawProtectionArtwork(card, source, viewX + i * (VIEW_WIDTH + VIEW_GAP), viewY),
      );
    }
    top += item.h + CARD_GAP;
  }
}

export interface ConnectorEndAnchor {
  node: HNode;
  angle: number;
  tip: number;
  nameBounds: readonly Rect[];
}

interface EndAnnotation {
  anchor: ConnectorEndAnchor;
  boot: boolean;
  rows: string[];
  box: Rect;
  leader: { from: Point; to: Point };
  bounds: Rect;
}

function bodyBounds({ node, angle, tip }: ConnectorEndAnchor): Rect {
  const width = tip + 12;
  const axis = { x: Math.cos(angle), y: Math.sin(angle) };
  const center = { x: node.x - (axis.x * tip) / 2, y: node.y - (axis.y * tip) / 2 };
  const w = Math.abs(axis.x) * width + Math.abs(axis.y) * CONNECTOR_HALF * 2;
  const h = Math.abs(axis.y) * width + Math.abs(axis.x) * CONNECTOR_HALF * 2;
  return { x: center.x - w / 2, y: center.y - h / 2, w, h };
}

export function layoutConnectorEndProtection(
  doc: HarnessDoc,
  t: Translate,
  anchors: readonly ConnectorEndAnchor[],
  reserved: readonly Rect[],
): EndAnnotation[] {
  const annotations: EndAnnotation[] = [];
  const occupied = [...reserved, ...anchors.flatMap((anchor) => [bodyBounds(anchor), ...anchor.nameBounds])];
  for (const anchor of anchors) {
    const { node, angle } = anchor;
    if (!node.endProtection) continue;

    const { boot, contacts } = activeConnectorEndProtection(doc, node);
    const rows: string[] = [];
    if (boot) rows.push(componentShortName(boot.id, boot.partNumber));
    for (const { label, terminal, insulator, heatShrink } of contacts) {
      const parts: string[] = [];
      if (terminal) parts.push(componentShortName(terminal.id, terminal.partNumber));
      if (insulator)
        parts.push(componentShortName(insulator.id, insulator.partNumber || insulator.terminalId));
      const scope = heatShrinkLabel(heatShrink, t);
      if (scope) parts.push(scope);
      if (parts.length) rows.push([label, ...parts].filter(Boolean).join(" · "));
    }
    if (!rows.length) continue;

    const body = bodyBounds(anchor);
    const center = { x: body.x + body.w / 2, y: body.y + body.h / 2 };
    const normal = { x: -Math.sin(angle), y: Math.cos(angle) };
    const side = normal.y < 0 ? -1 : 1;
    const w = Math.max(...rows.map((row) => textWidth(row, FONT)));
    const h = rows.length * ROW;
    const distance = CONNECTOR_HALF + 10 + (Math.abs(normal.x) * w + Math.abs(normal.y) * h) / 2;
    const preferred = {
      x: center.x + normal.x * side * distance - w / 2,
      y: center.y + normal.y * side * distance - h / 2,
      w,
      h,
    };
    const vicinity = inflate(preferred, Math.max(50, h / 2));
    const nearby = occupied.filter((rect) => overlaps(rect, vicinity));
    const box = { ...preferred, ...freeSpot(preferred, nearby, { gap: 5 }) };
    const to = { x: clamp(center.x, box.x, box.x + box.w), y: clamp(center.y, box.y, box.y + box.h) };
    const dx = to.x - center.x;
    const dy = to.y - center.y;
    const ratio = Math.min(body.w / 2 / Math.abs(dx), body.h / 2 / Math.abs(dy));
    const from = { x: center.x + dx * ratio, y: center.y + dy * ratio };
    annotations.push({ anchor, boot: !!boot, rows, box, leader: { from, to }, bounds: rectUnion(body, box) });
    occupied.push(box);
  }
  return annotations;
}

export function drawConnectorEndProtection(annotation: EndAnnotation, parent: SVGGElement): void {
  const {
    anchor: { node, angle, tip },
    boot,
    rows,
    box,
    leader,
  } = annotation;
  const group = el("g", { "data-end-protection": node.id, "pointer-events": "none" }, parent);
  const theme = palette();
  if (boot) {
    // Indicative outline around the existing symbol, without covering its pins or wire.
    el(
      "rect",
      {
        x: -tip - 5,
        y: -CONNECTOR_HALF + 1,
        width: tip + 10,
        height: (CONNECTOR_HALF - 1) * 2,
        rx: 5,
        transform: `translate(${node.x},${node.y}) rotate(${(angle * 180) / Math.PI})`,
        fill: "none",
        stroke: theme.textDim,
        "stroke-width": 1.2,
        "stroke-dasharray": "3 2",
        "data-end-protection-boot": node.endProtection?.bootId ?? "",
      },
      group,
    );
  }

  el(
    "line",
    {
      x1: leader.from.x,
      y1: leader.from.y,
      x2: leader.to.x,
      y2: leader.to.y,
      stroke: theme.textDim,
      "stroke-width": 1,
    },
    group,
  );
  rows.forEach((row, i) =>
    text(box.x, box.y + i * ROW + FONT + 1, row, { "font-size": FONT, fill: theme.text }, group),
  );
}
