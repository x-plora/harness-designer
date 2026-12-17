import { branchDirection, segmentPath, segmentsOf } from "@/core/doc";
import { dist, inflate, readableAngle, rectUnion } from "@/core/geometry";
import { JUNCTION_FITTING_CATALOGUE } from "@/core/junction-fittings";
import { freeSpot } from "@/core/overlap";
import type { HarnessDoc, HNode, Point, Rect } from "@/core/types";
import t6092Front from "../../housings/Schlemmer_9806092_front.svg?raw";
import t6092End from "../../housings/Schlemmer_9806092_end.svg?raw";
import t6105Front from "../../housings/Schlemmer_9806105_front.svg?raw";
import t6105End from "../../housings/Schlemmer_9806105_end.svg?raw";
import t6131Front from "../../housings/Schlemmer_9806131_front.svg?raw";
import t6131End from "../../housings/Schlemmer_9806131_end.svg?raw";
import t6138Front from "../../housings/Schlemmer_9806138_front.svg?raw";
import t6138End from "../../housings/Schlemmer_9806138_end.svg?raw";
import y7050Front from "../../housings/Schlemmer_9817050_front.svg?raw";
import y7050End from "../../housings/Schlemmer_9817050_end.svg?raw";
import y7080Front from "../../housings/Schlemmer_9817080_front.svg?raw";
import y7080End from "../../housings/Schlemmer_9817080_end.svg?raw";
import { palette } from "./palette";
import { el, text, textWidth } from "./svg";

const svgUrl = (image: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(image)}`;

const previews = new Map<string, readonly [string, string]>([
  ["9806092", [svgUrl(t6092Front), svgUrl(t6092End)]],
  ["9806105", [svgUrl(t6105Front), svgUrl(t6105End)]],
  ["9806131", [svgUrl(t6131Front), svgUrl(t6131End)]],
  ["9806138", [svgUrl(t6138Front), svgUrl(t6138End)]],
  ["9817050", [svgUrl(y7050Front), svgUrl(y7050End)]],
  ["9817080", [svgUrl(y7080Front), svgUrl(y7080End)]],
]);

export function junctionFittingPreview(productId: string): readonly [string, string] | undefined {
  return previews.get(productId);
}

const products = new Map(JUNCTION_FITTING_CATALOGUE.map((product) => [product.id, product]));
const BODY_RADIUS = 9;
const OUTLET_FONT = 10;
const ARTICLE_FONT = 11;

interface Mouth {
  segmentId: string;
  direction: Point;
  straight: number;
  reach: number;
  width: number;
  outlet?: { id: string; nw: number };
}

interface FittingLabel {
  value: string;
  at: Point;
  angle: number;
  font: number;
  bounds: Rect;
  outletId?: string;
  segmentId?: string;
}

interface FittingLayout {
  node: HNode;
  productId: string;
  kind: "T" | "Y";
  mouths: Mouth[];
  labels: FittingLabel[];
  bounds: Rect;
}

const offset = (from: Point, direction: Point, amount: number): Point => ({
  x: from.x + direction.x * amount,
  y: from.y + direction.y * amount,
});

function fittingLabel(
  value: string,
  at: Point,
  radians: number,
  font: number,
  occupied: readonly Rect[],
): FittingLabel {
  const width = textWidth(value, font, true);
  const height = font + 2;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const w = width * cos + height * sin;
  const h = width * sin + height * cos;
  const spot = freeSpot({ x: at.x - w / 2, y: at.y - h / 2, w, h }, occupied, { gap: 4 });
  return {
    value,
    at: { x: spot.x + w / 2, y: spot.y + h / 2 },
    angle: readableAngle(radians),
    font,
    bounds: { ...spot, w, h },
  };
}

/** Use the widest space between branches for the unrotated article number. */
function articleDirection(mouths: readonly Mouth[]): Point {
  const angles = mouths.map(({ direction }) => Math.atan2(direction.y, direction.x)).sort((a, b) => a - b);
  let largest = 0;
  let middle = -Math.PI / 2;
  angles.forEach((start, i) => {
    const end = angles[i + 1] ?? angles[0]! + 2 * Math.PI;
    if (end - start > largest) {
      largest = end - start;
      middle = (start + end) / 2;
    }
  });
  return { x: Math.cos(middle), y: Math.sin(middle) };
}

/** Compute both the artwork's placement and the bounds used by fit and export. */
export function layoutJunctionFittings(
  doc: HarnessDoc,
  reserved: readonly Rect[],
): Map<string, FittingLayout> {
  const layouts = new Map<string, FittingLayout>();
  const occupied = [...reserved];
  for (const node of doc.nodes) {
    const assignment = node.junctionProtection;
    const product = assignment && products.get(assignment.productId);
    if (node.kind !== "junction" || !assignment || !product) continue;
    const segments = segmentsOf(doc, node.id);
    if (segments.length !== 3) continue;

    const mouths: Mouth[] = [];
    for (const segment of segments) {
      const direction = branchDirection(doc, segment, node.id);
      const path = segmentPath(doc, segment);
      if (!direction || !path) continue;
      if (segment.b === node.id) path.reverse();
      const next = path.find((point) => dist(node, point) > 0);
      if (!next) continue;
      const straight = dist(node, next);
      const outlet = product.outlets.find(({ id }) => assignment.outletSegments[id] === segment.id);
      mouths.push({
        segmentId: segment.id,
        direction,
        straight,
        reach: Math.min(20, straight * 0.48),
        width: outlet ? Math.min(13, 6 + outlet.nw / 2) : 9,
        outlet,
      });
    }

    const body = inflate({ x: node.x, y: node.y, w: 0, h: 0 }, BODY_RADIUS + 2);
    let bounds = body;
    const labels: FittingLabel[] = [];
    const blocked = [...occupied, body];
    for (const mouth of mouths) {
      const lip = offset(node, mouth.direction, mouth.reach);
      bounds = rectUnion(bounds, inflate({ ...lip, w: 0, h: 0 }, mouth.width / 2 + 2));
      if (!mouth.outlet) continue;
      const { id, nw } = mouth.outlet;
      const full = `${id} · NW ${nw}`;
      const caption = mouth.straight - mouth.reach > textWidth(full, OUTLET_FONT, true) + 6 ? full : id;
      const tail = Math.min(
        mouth.straight * 0.8,
        mouth.reach + textWidth(caption, OUTLET_FONT, true) / 2 + 4,
      );
      const { x, y } = mouth.direction;
      const side = x < 0 ? -1 : 1;
      const normal = { x: -y * side, y: x * side };
      const at = offset(offset(node, mouth.direction, tail), normal, 13);
      const label = fittingLabel(caption, at, Math.atan2(y, x), OUTLET_FONT, blocked);
      labels.push({ ...label, outletId: id, segmentId: mouth.segmentId });
      blocked.push(label.bounds);
      bounds = rectUnion(bounds, label.bounds);
    }

    const article = `${product.kind} ${product.id}`;
    const space = articleDirection(mouths);
    const clearance = BODY_RADIUS + 9 + (Math.abs(space.x) * textWidth(article, ARTICLE_FONT, true)) / 2;
    const caption = fittingLabel(article, offset(node, space, clearance), 0, ARTICLE_FONT, blocked);
    labels.push(caption);
    bounds = rectUnion(bounds, caption.bounds);
    occupied.push(body, ...labels.map((label) => label.bounds));
    layouts.set(node.id, { node, productId: product.id, kind: product.kind, mouths, labels, bounds });
  }
  return layouts;
}

export function drawJunctionFitting(layout: FittingLayout, parent: SVGGElement): void {
  const { node, kind, productId, mouths, labels } = layout;
  const g = el(
    "g",
    { "data-junction-fitting": node.id, "data-fitting-product": productId, "pointer-events": "none" },
    parent,
  );
  const theme = palette();
  const sleeves = mouths.map((mouth) => ({ mouth, lip: offset(node, mouth.direction, mouth.reach) }));
  for (const { mouth, lip } of sleeves) {
    el(
      "line",
      { x1: node.x, y1: node.y, x2: lip.x, y2: lip.y, stroke: theme.text, "stroke-width": mouth.width + 2 },
      g,
    );
  }

  const body = (radius: number, fill: string): void => {
    if (kind === "T") {
      el(
        "rect",
        { x: node.x - radius, y: node.y - radius, width: radius * 2, height: radius * 2, rx: 4, fill },
        g,
      );
    } else {
      el("circle", { cx: node.x, cy: node.y, r: radius, fill }, g);
    }
  };
  body(BODY_RADIUS, theme.text);
  for (const { mouth, lip } of sleeves) {
    el(
      "line",
      {
        x1: node.x,
        y1: node.y,
        x2: lip.x,
        y2: lip.y,
        stroke: theme.tableHeadBg,
        "stroke-width": mouth.width,
      },
      g,
    );
  }
  body(BODY_RADIUS - 1.5, theme.tableHeadBg);
  for (const { mouth, lip } of sleeves) {
    const side = { x: -mouth.direction.y, y: mouth.direction.x };
    const a = offset(lip, side, mouth.width / 2 + 1);
    const b = offset(lip, side, -mouth.width / 2 - 1);
    el("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: theme.text, "stroke-width": 1.4 }, g);
  }

  for (const label of labels) {
    const { x, y } = label.at;
    text(
      x,
      y,
      label.value,
      {
        "font-size": label.font,
        "font-weight": 600,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        fill: theme.text,
        transform: `rotate(${label.angle} ${x} ${y})`,
        ...(label.outletId
          ? { "data-fitting-outlet": label.outletId, "data-fitting-segment": label.segmentId! }
          : {}),
      },
      g,
    );
  }
}
