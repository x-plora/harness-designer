import { componentArtwork, inlineComponentArtwork } from "./component-artwork";
import { el } from "./svg";
import type { DocumentComponent, Rect } from "@/core/types";

/** Reuse the saved, validated artwork for both drawing views. */
export function drawEquipmentArtwork(
  parent: SVGElement,
  component: DocumentComponent,
  rect: Rect,
  align = "xMidYMid",
  inlineArtwork?: (source: string) => Element | undefined,
): boolean {
  const source = componentArtwork(component.id, "body", component, false);
  const artwork = source && (inlineArtwork ?? inlineComponentArtwork)(source);
  if (!artwork) return false;
  const { x, y, w, h } = rect;
  // Library drawings have their own colours. A white ground keeps their fine
  // dark strokes visible in the dark drawing theme as well as on paper.
  el("rect", { x, y, width: w, height: h, fill: "#fff", rx: 2 }, parent);
  artwork.setAttribute("x", String(x));
  artwork.setAttribute("y", String(y));
  artwork.setAttribute("width", String(w));
  artwork.setAttribute("height", String(h));
  artwork.setAttribute("preserveAspectRatio", `${align} meet`);
  if (!inlineArtwork)
    artwork.setAttribute("style", `${artwork.getAttribute("style") ?? ""}; width: ${w}px; height: ${h}px`);
  parent.appendChild(artwork);
  return true;
}
