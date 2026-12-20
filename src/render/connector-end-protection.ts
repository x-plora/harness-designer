import { componentById, type LibraryComponentType } from "@/core/component-library";
import {
  assignedComponentSnapshot,
  assignedComponentLabel,
  findComponentChoice,
} from "@/core/document-components";
import { activeConnectorEndProtection, connectorEndTargets } from "@/core/connector-end-protection";
import { cell, isCavityTable, nodeForTable, tableColumns } from "@/core/doc";
import type { HarnessDoc, HNode, Rect, Table } from "@/core/types";
import type { ActiveEndContactProtection } from "@/core/connector-end-protection";
import type { Translate } from "@/i18n";
import { artworkUrl, componentArtwork, inlineComponentArtwork } from "./component-artwork";
import { palette } from "./palette";
import { el, text, textWidth } from "./svg";

type ProtectionArtwork = readonly [string] | readonly [string, string];

type ProtectionType = "terminal" | "boot" | "insulator" | "heat-shrink";
const protectionTypes: readonly ProtectionType[] = ["terminal", "boot", "insulator", "heat-shrink"];

/** Use the paired projections when available, or a single schematic preview. */
function protectionArtwork(
  productId: string,
  doc?: HarnessDoc,
  type?: ProtectionType,
  choice = false,
): ProtectionArtwork | undefined {
  const component =
    doc && type
      ? (choice ? findComponentChoice : assignedComponentSnapshot)(doc, productId, type)
      : undefined;
  if (doc && type && !component) return undefined;
  const kind = component?.type ?? componentById(productId)?.type;
  if (!protectionTypes.some((type) => type === kind)) return undefined;
  const read = (role: string) =>
    componentArtwork(productId, role, component, doc?.componentAssignments !== true);
  const sideImage = read("side");
  const otherImage = read("opening") ?? read("top");
  if (sideImage && otherImage) return [sideImage, otherImage];
  const preview = read("preview");
  return preview ? [preview] : undefined;
}

export function connectorEndProtectionPreview(
  productId: string,
  doc?: HarnessDoc,
  type?: ProtectionType,
): ProtectionArtwork | undefined {
  const artwork = protectionArtwork(productId, doc, type, true);
  if (!artwork) return undefined;
  return artwork.length === 1 ? [artworkUrl(artwork[0])] : [artworkUrl(artwork[0]), artworkUrl(artwork[1])];
}

const partLabel = (doc: HarnessDoc, id: string, type: LibraryComponentType, fallback = id): string =>
  assignedComponentLabel(doc, id, type, "shortName") ?? fallback;

const FONT = 11;
const ROW = 15;

function heatShrinkLabel(
  doc: HarnessDoc,
  heatShrink: ActiveEndContactProtection["heatShrink"],
  t: Translate,
): string {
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
  return heatShrink.productId ? `${partLabel(doc, heatShrink.productId, "heat-shrink")} · ${scope}` : scope;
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
  /** Derived display text: the stored termination designation stays intact. */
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
  t: Translate,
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
    const designation = stored.trim() ? stored : (terminal?.name ?? terminal?.id ?? "");
    const parts = [designation];
    if (insulator)
      parts.push(partLabel(doc, insulator.id, "insulator", insulator.partNumber || insulator.terminalId));
    if (
      heatShrink &&
      (heatShrink.mode === "terminal" || (wireId !== undefined && heatShrink.wireIds.includes(wireId)))
    ) {
      parts.push(
        partLabel(
          doc,
          heatShrink.productId ?? "heat-shrink",
          "heat-shrink",
          heatShrink.productId ?? t("connectorEnd.heatShrink"),
        ),
      );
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
  const products = new Map<
    string,
    { id: string; type: ProtectionType; title: string; contacts: Set<string> }
  >();
  const addProduct = (id: string, type: ProtectionType, title: string, contact = ""): void => {
    const key = `${type}:${id}`;
    let entry = products.get(key);
    if (!entry) {
      entry = { id, type, title, contacts: new Set<string>() };
      products.set(key, entry);
    }
    if (contact) entry.contacts.add(contact);
  };
  if (boot) addProduct(boot.id, "boot", partLabel(doc, boot.id, "boot", boot.partNumber));

  const shrink = new Map<string, { title: string; productId?: string; contacts: Set<string> }>();
  for (const { label, terminal, insulator, heatShrink } of contacts) {
    if (terminal)
      addProduct(
        terminal.id,
        "terminal",
        partLabel(doc, terminal.id, "terminal", terminal.name ?? terminal.partNumber),
        label,
      );
    if (insulator)
      addProduct(
        insulator.id,
        "insulator",
        partLabel(doc, insulator.id, "insulator", insulator.partNumber || insulator.terminalId),
        label,
      );
    const scope = heatShrinkLabel(doc, heatShrink, t);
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

  const items = Array.from(
    products.values(),
    ({ id: productId, type, title, contacts }): ProtectionTableItem => {
      const artwork = protectionArtwork(productId, doc, type);
      const lines = contactLines([...contacts]);
      return {
        title,
        contacts: lines,
        productId,
        artwork,
        h: 2 * CARD_PADDING + (1 + lines.length) * ROW + (artwork ? VIEW_HEIGHT + CARD_GAP : 0),
      };
    },
  );
  for (const { title, productId, contacts } of shrink.values()) {
    const labels = [...contacts];
    const lines =
      labels.length > 1 ? contactLines(labels.map((label) => label || t("connectorEnd.bare"))) : [];
    const artwork = productId ? protectionArtwork(productId, doc, "heat-shrink") : undefined;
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
  const terminations = terminationLabels(doc, table, node, contacts, t);
  return { w, h, items, ...(terminations.size ? { terminations } : {}) };
}

/** Embed the local drawings in the sheet so printing and raster export use the same SVG. */
function drawProtectionArtwork(parent: SVGElement, source: string, x: number, y: number): void {
  const image = inlineComponentArtwork(source);
  if (!image) return;
  el(
    "rect",
    { x, y, width: VIEW_WIDTH, height: VIEW_HEIGHT, fill: "#fff", stroke: palette().tableLine, rx: 3 },
    parent,
  );
  const width = VIEW_WIDTH - 8;
  const height = VIEW_HEIGHT - 8;
  image.setAttribute("x", String(x + 4));
  image.setAttribute("y", String(y + 4));
  image.setAttribute("width", String(width));
  image.setAttribute("height", String(height));
  image.setAttribute("style", `${image.getAttribute("style") ?? ""}; width: ${width}px; height: ${height}px`);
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
}

interface ConnectorEndBoot {
  anchor: ConnectorEndAnchor;
  bootId: string;
  rect: Rect;
  bounds: Rect;
}

const BOOT_HALF_HEIGHT = 13;
const BOOT_RADIUS = 5;
const BOOT_STROKE = 1.2;

/** The dashed boot outline is the only end-protection artwork next to the symbol. */
export function layoutConnectorEndBoot(
  doc: HarnessDoc,
  anchor: ConnectorEndAnchor,
): ConnectorEndBoot | undefined {
  const { node, angle, tip } = anchor;
  if (!node.endProtection?.bootId) return undefined;
  const { boot } = activeConnectorEndProtection(doc, node);
  if (!boot) return undefined;

  const rect: Rect = { x: -tip - 5, y: -BOOT_HALF_HEIGHT, w: tip + 10, h: BOOT_HALF_HEIGHT * 2 };
  // The rounded rectangle is the inner rectangle expanded by its corner radius.
  // Rotate the inner rectangle, then add the radius and stroke for the outer bounds.
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const centerX = node.x + cos * (rect.x + rect.w / 2);
  const centerY = node.y + sin * (rect.x + rect.w / 2);
  const innerW = rect.w - BOOT_RADIUS * 2;
  const innerH = rect.h - BOOT_RADIUS * 2;
  const w = Math.abs(cos) * innerW + Math.abs(sin) * innerH + BOOT_RADIUS * 2 + BOOT_STROKE;
  const h = Math.abs(sin) * innerW + Math.abs(cos) * innerH + BOOT_RADIUS * 2 + BOOT_STROKE;
  const bounds = { x: centerX - w / 2, y: centerY - h / 2, w, h };
  return { anchor, bootId: boot.id, rect, bounds };
}

export function drawConnectorEndBoot(boot: ConnectorEndBoot, parent: SVGGElement): void {
  const {
    anchor: { node, angle },
    bootId,
    rect,
  } = boot;
  const group = el("g", { "data-end-protection": node.id, "pointer-events": "none" }, parent);
  el(
    "rect",
    {
      x: rect.x,
      y: rect.y,
      width: rect.w,
      height: rect.h,
      rx: BOOT_RADIUS,
      transform: `translate(${node.x},${node.y}) rotate(${(angle * 180) / Math.PI})`,
      fill: "none",
      stroke: palette().textDim,
      "stroke-width": BOOT_STROKE,
      "stroke-dasharray": "3 2",
      "data-end-protection-boot": bootId,
    },
    group,
  );
}
