import { DOMImplementation, DOMParser, XMLSerializer } from "@xmldom/xmldom";
import type { Locale, Translate } from "@/i18n";
import { inlineComponentArtwork } from "@/render/component-artwork";
import { drawAssemblyEquipment } from "@/render/assembly-equipment";
import { drawConnectorProjections } from "@/render/connector-projections";
import { withPaper } from "@/render/palette";
import { el, SVGNS } from "@/render/svg";
import { tableForNode } from "@/core/doc";
import { buildProductionReports } from "@/core/production";
import type { ProductionReportSet } from "@/core/production-types";
import { connectorProjectionsSize } from "@/core/schematic";
import type { HarnessDoc } from "@/core/types";

function connectorGraphic(doc: HarnessDoc, nodeId: string, t: Translate, locale: Locale): string | undefined {
  const table = tableForNode(doc, nodeId);
  // The assembly report already checked that this adapter matches the exact
  // housing snapshot. Keep the saved projection visible even in a draft with
  // cavity assignment conflicts.
  const type = table && doc.connectorTypes?.find(({ id }) => id === table.connectorTypeId);
  if (!type) return undefined;
  const projections = connectorProjectionsSize(type);
  // Use the same XML implementation for native publication and browser preview.
  // The projection renderer uses the parent element's ownerDocument.
  const xml = new DOMImplementation().createDocument(SVGNS, "svg", null);
  const root = xml.documentElement!;
  const svg = root as unknown as SVGSVGElement;
  svg.setAttribute("width", String(projections.w));
  svg.setAttribute("height", String(projections.h));
  svg.setAttribute("viewBox", `0 0 ${projections.w} ${projections.h}`);
  const background = el("rect", { width: projections.w, height: projections.h, fill: "#fff" }, svg);
  let artworkIndex = 0;
  const inlineArtwork = (source: string): Element | undefined =>
    inlineComponentArtwork(source, {
      parse: (value) => new DOMParser().parseFromString(value, "image/svg+xml") as unknown as Document,
      prefix: `component-artwork-${++artworkIndex}-`,
    });
  withPaper(() => {
    drawConnectorProjections(svg, type, t, {
      components: doc.components,
      componentAssignments: true,
      standalone: {
        locale,
        inlineArtwork,
      },
    });
    const equipment = drawAssemblyEquipment(svg, doc, nodeId, type.pins, t, locale, {
      y: projections.h,
      minWidth: projections.w,
      inlineArtwork,
    });
    const w = equipment?.w ?? projections.w;
    const h = projections.h + (equipment?.h ?? 0);
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    background.setAttribute("width", String(w));
    background.setAttribute("height", String(h));
  });
  return new XMLSerializer().serializeToString(root);
}

/** Build the same deterministic preview, export and release payload without
 * the browser DOM, canvas, current theme or current interface locale. */
export function productionReportPayload(doc: HarnessDoc, t: Translate, locale: Locale): ProductionReportSet {
  const data = buildProductionReports(doc, t, locale);
  for (const report of data.reports) {
    for (const table of report.tables) {
      if (!table.connectorNodeId) continue;
      const graphic = connectorGraphic(doc, table.connectorNodeId, t, locale);
      if (graphic !== undefined) table.graphicSvg = graphic;
    }
  }
  return data;
}
