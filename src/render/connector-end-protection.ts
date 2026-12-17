import {
  END_BOOT_CATALOGUE,
  END_INSULATOR_CATALOGUE,
  END_TERMINAL_CATALOGUE,
  connectorEndCanAssignTerminal,
  connectorEndTargets,
} from "@/core/connector-end-protection";
import { clamp, inflate, rectUnion } from "@/core/geometry";
import { freeSpot, overlaps } from "@/core/overlap";
import type { HarnessDoc, HNode, Point, Rect } from "@/core/types";
import type { Translate } from "@/i18n";
import { palette } from "./palette";
import { el, text, textWidth } from "./svg";

const terminals = new Map(END_TERMINAL_CATALOGUE.map((product) => [product.id, product]));
const boots = new Map(END_BOOT_CATALOGUE.map((product) => [product.id, product]));
const insulators = new Map(END_INSULATOR_CATALOGUE.map((product) => [product.id, product]));

const referenceImages = import.meta.glob<string>(
  [
    "../../terminals/*.svg",
    "../../housings/5903-3724242-01_{side,opening}.svg",
    "../../housings/RTI-102M_{side,top}.svg",
    "../../housings/G15[56]_insulator_{side,opening}.svg",
  ],
  { eager: true, import: "default", query: "?raw" },
);
const previewCache = new Map<string, readonly [string, string]>();

/** Local front-opening or top projection after the side projection. */
export function connectorEndProtectionPreview(productId: string): readonly [string, string] | undefined {
  const cached = previewCache.get(productId);
  if (cached) return cached;

  let base: string;
  let other = "top";
  const insulator = insulators.get(productId);
  if (insulator) {
    base = `../../housings/${insulator.terminalId}_insulator`;
    other = "opening";
  } else if (boots.has(productId)) {
    base = `../../housings/${productId}`;
    if (productId === "5903-3724242-01") other = "opening";
  } else {
    const terminal = terminals.get(productId);
    if (!terminal) return undefined;
    const stem =
      productId === "G155" || productId === "G156"
        ? `${productId}_${terminal.partNumber}`
        : productId.replaceAll("/", "-");
    base = `../../terminals/${stem}`;
  }

  const sideImage = referenceImages[`${base}_side.svg`];
  const otherImage = referenceImages[`${base}_${other}.svg`];
  if (!sideImage || !otherImage) return undefined;
  const url = (source: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
  const preview = [url(sideImage), url(otherImage)] as const;
  previewCache.set(productId, preview);
  return preview;
}

const FONT = 11;
const ROW = 15;
const CONNECTOR_HALF = 14;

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
    const protection = node.endProtection;
    if (!protection) continue;

    const rows: string[] = [];
    const boot = protection.bootId ? boots.get(protection.bootId) : undefined;
    if (boot) rows.push(`${t("connectorEnd.boot")} ${boot.partNumber}`);
    const targets = new Map(
      protection.contacts.length
        ? connectorEndTargets(doc, node.id).map((target) => [target.contactId, target])
        : [],
    );
    const assignments = new Map<string, number>();
    for (const { contactId } of protection.contacts) {
      assignments.set(contactId, (assignments.get(contactId) ?? 0) + 1);
    }
    const canAssignTerminal = protection.contacts.length > 0 && connectorEndCanAssignTerminal(doc, node.id);
    for (const item of protection.contacts) {
      const target = targets.get(item.contactId);
      if (!target || assignments.get(item.contactId) !== 1) continue;
      const parts: string[] = [];
      const terminal = canAssignTerminal && item.terminalId ? terminals.get(item.terminalId) : undefined;
      if (terminal) parts.push(terminal.partNumber);
      const insulator = terminal && item.insulatorId ? insulators.get(item.insulatorId) : undefined;
      if (insulator && insulator.terminalId === terminal?.id)
        parts.push(`${t("connectorEnd.insulator")} ${insulator.partNumber || insulator.terminalId}`);
      if (item.heatShrink?.mode === "terminal")
        parts.push(t("connectorEndProtection.sheet.heatShrinkTerminal"));
      if (item.heatShrink?.mode === "wires") {
        const live = new Set(target.wires.map(({ id }) => id));
        const count = new Set(item.heatShrink.wireIds.filter((id) => live.has(id))).size;
        if (count > 0) {
          parts.push(
            t(
              count === 1
                ? "connectorEndProtection.sheet.heatShrinkWire"
                : "connectorEndProtection.sheet.heatShrinkWires",
              { count },
            ),
          );
        }
      }
      if (parts.length) rows.push([target.label, ...parts].filter(Boolean).join(" · "));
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
