import { componentShortName } from "@/core/component-library";
import { findNode, nodeDegree, segmentPath } from "@/core/doc";
import { clamp, dist, inflate, lerpPoint, readableAngle } from "@/core/geometry";
import { overlaps } from "@/core/overlap";
import { ROUTE_PROTECTION_CATALOGUE, physicalRouteLookup } from "@/core/protection";
import type { HarnessDoc, Point, Rect, Segment } from "@/core/types";
import type { Translate } from "@/i18n";
import { palette } from "./palette";
import { el, text, textWidth } from "./svg";

const LABEL_FONT = 11;
const LABEL_OFFSET = 23;
const LABEL_HEIGHT = LABEL_FONT + 3;
const LABEL_GAP = 4;
const BUNDLE_CLEARANCE = 6;
const products = new Map(ROUTE_PROTECTION_CATALOGUE.map((product) => [product.id, product]));

interface Span {
  from: Point;
  to: Point;
  length: number;
}

interface ProtectionLabel {
  segmentId: string;
  caption: string;
  point: Point;
  angle: number;
  bounds: Rect;
  leader?: { from: Point; to: Point };
}

function sameLayers(a: Segment, b: Segment): boolean {
  const first = a.protection ?? [];
  const second = b.protection ?? [];
  return first.length === second.length && first.every((id, i) => id === second[i]);
}

/** Clip a straight span against a padded box, including horizontal and vertical spans. */
function crossesBox(from: Point, to: Point, box: Rect): boolean {
  let enter = 0;
  let exit = 1;
  for (const [axis, size] of [
    ["x", "w"],
    ["y", "h"],
  ] as const) {
    const min = box[axis];
    const max = min + box[size];
    const start = from[axis];
    const delta = to[axis] - start;
    if (!delta) {
      if (start < min || start > max) return false;
      continue;
    }
    const a = (min - start) / delta;
    const b = (max - start) / delta;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return false;
  }
  return true;
}

function labelFor(
  paths: ReadonlyMap<string, Span[]>,
  allSpans: readonly Span[],
  run: readonly Segment[],
  placed: readonly ProtectionLabel[],
  t: Translate,
): ProtectionLabel | undefined {
  const layers = run[0]?.protection;
  if (!layers?.length) return undefined;

  // Use one straight span of the route, with room between the label and the nearest turn.
  let span: Span | undefined;
  let segmentId = "";
  for (const segment of run) {
    for (const candidate of paths.get(segment.id) ?? []) {
      if (!span || candidate.length > span.length) {
        span = candidate;
        segmentId = segment.id;
      }
    }
  }
  if (!span) return undefined;

  const caption = layers
    .map((id) => {
      const product = products.get(id);
      if (!product) return id;
      return componentShortName(
        id,
        product.kind === "tape" ? t("routeProtection.tape") : product.partNumber || id,
      );
    })
    .join(" + ");

  const angle = Math.atan2(span.to.y - span.from.y, span.to.x - span.from.x);
  const axis = { x: Math.cos(angle), y: Math.sin(angle) };
  const side = axis.x < 0 ? -1 : 1;
  const normal = { x: -axis.y * side, y: axis.x * side };
  const middle = lerpPoint(span.from, span.to, 0.5);
  const width = textWidth(caption, LABEL_FONT, true);
  const w = Math.abs(axis.x) * width + Math.abs(axis.y) * LABEL_HEIGHT;
  const h = Math.abs(axis.y) * width + Math.abs(axis.x) * LABEL_HEIGHT;
  const bundleClearance = inflate(
    { x: -width / 2, y: -LABEL_HEIGHT / 2, w: width, h: LABEL_HEIGHT },
    BUNDLE_CLEARANCE,
  );

  const at = (out: number, along: number): ProtectionLabel | undefined => {
    const point = {
      x: middle.x + normal.x * out + axis.x * along,
      y: middle.y + normal.y * out + axis.y * along,
    };
    const bounds = { x: point.x - w / 2, y: point.y - h / 2, w, h };
    const labelClearance = inflate(bounds, LABEL_GAP);
    if (placed.some((label) => overlaps(labelClearance, label.bounds))) return undefined;
    const local = (p: Point): Point => ({
      x: (p.x - point.x) * axis.x + (p.y - point.y) * axis.y,
      y: (p.x - point.x) * normal.x + (p.y - point.y) * normal.y,
    });
    if (allSpans.some(({ from, to }) => crossesBox(local(from), local(to), bundleClearance)))
      return undefined;
    const label: ProtectionLabel = { segmentId, caption, point, angle: readableAngle(angle), bounds };
    if (out !== LABEL_OFFSET || along !== 0) {
      // Lead from the edge of the bundle to the nearest point of the label's facing edge.
      const endAlong = clamp(along, -width / 2, width / 2);
      label.leader = {
        from: { x: middle.x + normal.x * BUNDLE_CLEARANCE, y: middle.y + normal.y * BUNDLE_CLEARANCE },
        to: {
          x: point.x - axis.x * endAlong - normal.x * (LABEL_HEIGHT / 2 + 2),
          y: point.y - axis.y * endAlong - normal.y * (LABEL_HEIGHT / 2 + 2),
        },
      };
    }
    return label;
  };

  // Keep the dimension side free. Try moving by one row before moving along a span.
  const row = LABEL_HEIGHT + LABEL_GAP;
  const offset = width / 2 + 2 * BUNDLE_CLEARANCE;
  let out = LABEL_OFFSET;
  let label = at(out, 0) ?? at(out + row, 0);
  while (!label) {
    label = at(out, offset) ?? at(out, -offset) ?? at(out + 2 * row, 0);
    out += Math.max(row, (out - LABEL_OFFSET) / 2);
  }
  return label;
}

/** One label per continuous run with the same ordered layers. */
export function routeProtectionLabels(doc: HarnessDoc, t: Translate): ProtectionLabel[] {
  const labels: ProtectionLabel[] = [];
  if (!doc.segments.some((segment) => segment.protection?.length)) return labels;

  const paths = new Map<string, Span[]>();
  const allSpans: Span[] = [];
  for (const segment of doc.segments) {
    const points = segmentPath(doc, segment) ?? [];
    const spans: Span[] = [];
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1]!;
      const to = points[i]!;
      spans.push({ from, to, length: dist(from, to) });
    }
    paths.set(segment.id, spans);
    allSpans.push(...spans);
  }

  const routeOf = physicalRouteLookup(doc);
  const visited = new Set<string>();
  for (const seed of doc.segments) {
    if (!seed.protection?.length || visited.has(seed.id)) continue;
    const runs: Segment[][] = [];
    for (const segment of routeOf(seed.id)) {
      visited.add(segment.id);
      const last = runs.at(-1);
      if (last && sameLayers(last[0]!, segment)) last.push(segment);
      else runs.push([segment]);
    }

    // The lookup has to choose a start for a closed ring. Merge equal stacks at that seam.
    if (runs.length > 1) {
      const first = runs[0]![0]!;
      const last = runs.at(-1)!.at(-1)!;
      const seam = [first.a, first.b].find((id) => id === last.a || id === last.b);
      const seamNode = seam ? findNode(doc, seam) : undefined;
      if (
        sameLayers(first, last) &&
        seamNode?.kind === "junction" &&
        !seamNode.protectionBoundary &&
        nodeDegree(doc, seamNode.id) === 2
      ) {
        runs[0] = [...runs.pop()!, ...runs[0]!];
      }
    }

    for (const run of runs) {
      const label = labelFor(paths, allSpans, run, labels, t);
      if (label) labels.push(label);
    }
  }
  return labels;
}

export function drawRouteProtectionLabels(labels: readonly ProtectionLabel[], parent: SVGGElement): void {
  for (const { leader } of labels) {
    if (!leader) continue;
    el(
      "line",
      {
        x1: leader.from.x,
        y1: leader.from.y,
        x2: leader.to.x,
        y2: leader.to.y,
        stroke: palette().textDim,
        "stroke-width": 1,
        "pointer-events": "none",
      },
      parent,
    );
  }
  for (const {
    segmentId,
    caption,
    point: { x, y },
    angle,
  } of labels) {
    text(
      x,
      y,
      caption,
      {
        "font-size": LABEL_FONT,
        "font-weight": 600,
        fill: palette().text,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        transform: `rotate(${angle} ${x} ${y})`,
        "data-route-protection": segmentId,
        "pointer-events": "none",
      },
      parent,
    );
  }
}
