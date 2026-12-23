import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { emptyDoc } from "@/core/doc";
import { documentConnectorTypes } from "@/core/document-components";
import { productionReportPayload as nativePayload } from "@/production/production-payload";
import type { DocumentComponent, HarnessDoc } from "@/core/types";
import { exportProductionReport, productionReportPayload } from "@/io/production-export";
import { setDrawingTheme } from "@/render/palette";
import type { Translate } from "@/i18n";
import { assertSafeComponentSvg } from "../shared/component-svg.mjs";

const bridge = vi.hoisted(() => ({ exportReport: vi.fn() }));
vi.mock("@/app/desktop", () => ({ desktopBridge: { production: bridge } }));

const t: Translate = (key, params) => (params?.error ? `${key}: ${params.error}` : key);

const face = {
  outlines: [
    [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ],
  ],
  contacts: [{ label: "1", x: 20, y: 20 }],
};

function drawing(): HarnessDoc {
  const savedSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100" aria-labelledby="caption"><title id="caption">Saved view</title><defs><path id="edge" d="M1 1L80 80"/></defs><use xlink:href="#edge" stroke="#123456"/></svg>';
  const housing: DocumentComponent = {
    id: "saved-housing",
    type: "connector",
    partNumber: "C1-ART",
    schemaVersion: 1,
    unit: "piece",
    name: { it: "Saved housing", en: "Saved housing", ru: "Saved housing" },
    shortName: { it: "Salvato", en: "Saved", ru: "Снимок" },
    properties: { catalogName: "Saved", pins: ["1"], wireSide: face, latchSide: face },
    views: {},
    artwork: { wireSide: savedSvg, latchSide: savedSvg },
  };
  const doc = emptyDoc();
  doc.componentAssignments = true;
  doc.components = [housing];
  doc.connectorTypes = documentConnectorTypes([housing], undefined);
  doc.nodes = [{ id: "c1", x: 0, y: 0, kind: "connector", name: "C1", style: "plug", refs: "" }];
  doc.tables = [
    {
      id: "c1-table",
      title: "C1",
      x: 0,
      y: 30,
      kind: "table",
      node: "c1",
      connectorTypeId: housing.id,
      head: ["Cavity", "Dest", "Color", "Section"],
      rows: [["1", "", "", ""]],
    },
  ];
  doc.contacts = [{ id: "c1.1", nodeId: "c1", tableId: "c1-table", owner: "C1", cavity: "1" }];
  doc.wires = [];
  return doc;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  setDrawingTheme("light");
});

describe("production report payload", () => {
  it("uses passive and deterministic saved artwork in Node and the renderer without browser globals", () => {
    const doc = drawing();
    const snapshot = structuredClone(doc);
    const getGraphic = () =>
      nativePayload(doc, t, "ru").reports.find(({ id }) => id === "assembly")?.tables[0]?.graphicSvg;
    const expected = nativePayload(doc, t, "ru");
    const first = getGraphic();
    expect(first).toContain("#123456");
    expect(first).toContain('xlink:href="#component-artwork-1-edge"');
    expect(first).toContain('xlink:href="#component-artwork-2-edge"');
    expect(first).toContain('aria-labelledby="component-artwork-1-caption"');
    expect(first).toContain('aria-labelledby="component-artwork-2-caption"');
    expect(first).toContain("Снимок");
    expect(first).toContain('fill="#fff"');
    expect(first).not.toContain("pointer-events");
    expect(first).not.toContain("data-connector-view");
    expect(first).not.toContain("width: ");
    expect(() => assertSafeComponentSvg(first!)).not.toThrow();

    // The browser's DOM, canvas, parsing and serialization must not affect
    // the bytes of a production projection or the surrounding payload.
    const unavailable = () => {
      throw new Error("Browser DOM accessed");
    };
    vi.stubGlobal("document", { createElementNS: unavailable, createElement: unavailable });
    vi.stubGlobal("DOMParser", unavailable);
    vi.stubGlobal("XMLSerializer", unavailable);
    setDrawingTheme("dark");
    expect(getGraphic()).toBe(first);
    expect(productionReportPayload(doc, t, "ru")).toEqual(expected);
    expect(doc).toEqual(snapshot);
  });

  it("renders the saved geometry when there is no artwork, independently of browser text measurement", () => {
    const doc = drawing();
    delete doc.components![0]!.artwork;
    const getGraphic = () =>
      nativePayload(doc, t, "it").reports.find(({ id }) => id === "assembly")?.tables[0]?.graphicSvg;
    const first = getGraphic();
    expect(first).toContain("<polyline");
    expect(first).toContain('aria-label="1"');
    expect(first).toContain("Salvato");
    expect(first).not.toContain("data-connector-contact");
    expect(() => assertSafeComponentSvg(first!)).not.toThrow();
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 9999 }) }) }),
    });
    setDrawingTheme("dark");
    expect(getGraphic()).toBe(first);
  });
});

describe("production export bridge", () => {
  it("passes the prepared report set unchanged, and distinguishes success, cancel and errors", async () => {
    const app = { t, toast: { show: vi.fn(), error: vi.fn() } } as unknown as AppContext;
    const data = productionReportPayload(emptyDoc(), t, "en");
    bridge.exportReport.mockResolvedValueOnce({ ok: true, value: "done" });
    await exportProductionReport(app, data, "pdf", "marking");
    expect(bridge.exportReport).toHaveBeenLastCalledWith({ data, format: "pdf", reportId: "marking" });
    expect(app.toast.show).toHaveBeenCalledExactlyOnceWith("toast.exported");
    bridge.exportReport.mockResolvedValueOnce({ ok: true, value: "cancelled" });
    await exportProductionReport(app, data, "csv");
    expect(bridge.exportReport).toHaveBeenLastCalledWith({ data, format: "csv" });
    expect(app.toast.show).toHaveBeenCalledTimes(1);
    expect(app.toast.error).not.toHaveBeenCalled();
    bridge.exportReport.mockResolvedValueOnce({ ok: false, code: "permission", message: "Denied" });
    await exportProductionReport(app, data, "xlsx");
    expect(app.toast.error).toHaveBeenCalledExactlyOnceWith("production.export.failed: Denied");
  });
});
