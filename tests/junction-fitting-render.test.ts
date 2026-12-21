import { describe, expect, it, vi } from "vitest";
import { componentShortName, componentSnapshot } from "@/core/component-library";
import { emptyDoc } from "@/core/doc";
import { JUNCTION_FITTING_CATALOGUE } from "@/core/junction-fittings";
import { overlapsAny } from "@/core/overlap";
import type { HNode } from "@/core/types";
import { getLocale, setLocale, t } from "@/i18n";
import {
  drawJunctionFittingBranches,
  junctionFittingBranches,
  junctionFittingPreview,
  layoutJunctionFittingBranches,
  layoutJunctionFittings,
} from "@/render/junction-fittings";

const junction = (id: string, x: number, y: number): HNode => ({
  id,
  x,
  y,
  kind: "junction",
  name: "",
  style: "none",
  refs: "",
});

describe("junction fitting artwork", () => {
  it("embeds the front and end references for all catalogue products", () => {
    for (const { id, outlets } of JUNCTION_FITTING_CATALOGUE) {
      const urls = junctionFittingPreview(id);
      expect(urls).toHaveLength(2);
      expect(urls?.[0]).not.toBe(urls?.[1]);
      expect(
        urls?.every(
          (url) => url.startsWith("data:image/svg+xml") && decodeURIComponent(url).includes("<svg"),
        ),
      ).toBe(true);
      for (const { id: outlet, nw } of outlets) {
        expect(decodeURIComponent(urls![0])).toContain(`${outlet} · NW ${nw}`);
      }
    }
    expect(junctionFittingPreview("unknown")).toBeUndefined();
  });

  it("keeps outlet labels tied to their branches and inside the fitting bounds", () => {
    const doc = emptyDoc();
    const body = junction("body", 0, 0);
    body.junctionProtection = {
      productId: "9806105",
      outletSegments: { A: "left", B: "branch", C: "right" },
    };
    doc.nodes = [
      body,
      junction("leftEnd", -100, 0),
      junction("rightEnd", 100, 0),
      junction("branchEnd", 0, 15),
    ];
    doc.segments = [
      { id: "left", a: "leftEnd", b: "body", len: "", refs: "" },
      { id: "right", a: "body", b: "rightEnd", len: "", refs: "" },
      { id: "branch", a: "body", b: "branchEnd", len: "", refs: "" },
    ];
    const model = layoutJunctionFittings(doc, []).get(body.id)!;
    expect(model.kind).toBe("T");
    expect(model.mouths.map(({ segmentId, direction }) => [segmentId, direction])).toEqual([
      ["left", { x: -1, y: 0 }],
      ["right", { x: 1, y: 0 }],
      ["branch", { x: 0, y: 1 }],
    ]);
    expect(model.mouths.find(({ segmentId }) => segmentId === "branch")?.reach).toBeCloseTo(7.2);
    expect(model.labels.map(({ value, segmentId }) => [value, segmentId])).toEqual([
      ["A · NW 10", "left"],
      ["C · NW 10", "right"],
      ["B", "branch"],
      [componentShortName("9806105"), undefined],
    ]);
    for (const { bounds } of model.labels) {
      expect(bounds.x).toBeGreaterThanOrEqual(model.bounds.x);
      expect(bounds.y).toBeGreaterThanOrEqual(model.bounds.y);
      expect(bounds.x + bounds.w).toBeLessThanOrEqual(model.bounds.x + model.bounds.w + 1e-8);
      expect(bounds.y + bounds.h).toBeLessThanOrEqual(model.bounds.y + model.bounds.h + 1e-8);
    }

    // A three-way still shows its fitting when an outlet needs to be assigned.
    delete body.junctionProtection.outletSegments.B;
    expect(layoutJunctionFittings(doc, []).has(body.id)).toBe(true);
    body.junctionProtection.outletSegments.B = "branch";

    body.kind = "connector";
    expect(layoutJunctionFittings(doc, []).has(body.id)).toBe(false);
    body.kind = "junction";

    doc.segments.pop();
    expect(layoutJunctionFittings(doc, []).has(body.id)).toBe(false);
    expect(body.junctionProtection.outletSegments.B).toBe("branch");
  });

  it("uses the assigned component snapshot for the preview and drawing label", () => {
    const doc = emptyDoc();
    const component = componentSnapshot("9806105")!;
    component.id = "9806105~2";
    component.sourceComponentId = "9806105";
    component.shortName = { en: "Saved fitting", it: "Saved fitting", ru: "Saved fitting" };
    component.artwork!.front = component.artwork!.front!.replace("</svg>", "<!--saved artwork--></svg>");
    doc.components = [component];
    doc.componentAssignments = true;
    const body = junction("body", 0, 0);
    body.junctionProtection = {
      productId: component.id,
      outletSegments: { A: "left", B: "branch", C: "right" },
    };
    doc.nodes = [
      body,
      junction("leftEnd", -100, 0),
      junction("rightEnd", 100, 0),
      junction("branchEnd", 0, 100),
    ];
    doc.segments = [
      { id: "left", a: "leftEnd", b: "body", len: "", refs: "" },
      { id: "right", a: "body", b: "rightEnd", len: "", refs: "" },
      { id: "branch", a: "body", b: "branchEnd", len: "", refs: "" },
    ];
    expect(decodeURIComponent(junctionFittingPreview(component.id, doc)![0])).toContain(
      "<!--saved artwork-->",
    );
    expect(layoutJunctionFittings(doc, []).get(body.id)?.labels.at(-1)?.value).toBe("Saved fitting");
  });
});

describe("junction fitting branch preview", () => {
  const drawing = () => {
    const doc = emptyDoc();
    doc.nodes = [
      junction("body", 0, 0),
      { ...junction("end1", 100, -80), name: "E31" },
      { ...junction("end2", 100, 80), name: "E31" },
      junction("end3", -100.125, 0),
    ];
    doc.segments = [
      { id: "route1", a: "body", b: "end1", points: [{ x: 30, y: 0 }], len: "", refs: "" },
      { id: "route2", a: "end2", b: "body", points: [{ x: 40, y: 0 }], len: "", refs: "" },
      { id: "route3", a: "body", b: "end3", len: "", refs: "" },
    ];
    const routes = [
      { segmentId: "route1", endId: "end1", conduitNw: 10 },
      { segmentId: "route2", endId: "end2", conduitNw: 10 },
      { segmentId: "route3", endId: "end3" },
    ];
    return { doc, routes };
  };

  it("numbers real segment directions and identifies unnamed and duplicate ends in every locale", () => {
    const { doc, routes } = drawing();
    const locale = getLocale();
    const before = JSON.stringify(doc);
    try {
      for (const language of ["ru", "en", "it"] as const) {
        setLocale(language);
        const branches = junctionFittingBranches(doc, "body", routes, t);
        expect(branches.map(({ number, segmentId, direction }) => [number, segmentId, direction])).toEqual([
          [1, "route1", { x: 1, y: 0 }],
          [2, "route2", { x: 1, y: 0 }],
          [3, "route3", { x: -1, y: 0 }],
        ]);
        const named = [1, 2].map((number) =>
          t("junctionFitting.route", { end: t("junctionFitting.branch", { number, end: "E31" }), nw: 10 }),
        );
        const unnamed = t("junctionFitting.routeUnknown", {
          end: t("junctionFitting.branch", { number: 3, end: t("junctionFitting.unnamedJunction") }),
        });
        expect(branches.map(({ label }) => label)).toEqual([...named, unnamed]);
        expect(named[0]).not.toBe(named[1]);
        expect(unnamed).not.toContain("100.125");
        expect(JSON.stringify(doc)).toBe(before);
      }
    } finally {
      setLocale(locale);
    }
  });

  it("fans out overlapping branch badges without changing their initial directions", () => {
    const { doc, routes } = drawing();
    const { items, bounds } = layoutJunctionFittingBranches(junctionFittingBranches(doc, "body", routes, t));
    expect(items.map(({ lead }) => lead)).toEqual([
      { x: 20, y: 0 },
      { x: 20, y: 0 },
      { x: -20, y: 0 },
    ]);
    for (const item of items) {
      expect(
        overlapsAny(
          item.badge,
          items.filter((other) => other !== item).map(({ badge }) => badge),
        ),
      ).toBe(false);
      expect(item.badge.x).toBeGreaterThanOrEqual(bounds.x);
      expect(item.badge.y).toBeGreaterThanOrEqual(bounds.y);
      expect(item.badge.x + item.badge.w).toBeLessThanOrEqual(bounds.x + bounds.w);
      expect(item.badge.y + item.badge.h).toBeLessThanOrEqual(bounds.y + bounds.h);
    }
  });

  it("updates assigned outlet annotations on the same numbered branches", () => {
    class SvgStub {
      children: SvgStub[] = [];
      attributes = new Map<string, string>();
      textContent = "";

      constructor(readonly tag: string) {}

      setAttribute(key: string, value: string) {
        this.attributes.set(key, value);
      }

      appendChild(child: SvgStub) {
        this.children.push(child);
      }

      replaceChildren() {
        this.children = [];
      }
    }
    const { doc, routes } = drawing();
    const layout = layoutJunctionFittingBranches(junctionFittingBranches(doc, "body", routes, t));
    const parent = new SvgStub("svg");
    vi.stubGlobal("document", { createElementNS: (_namespace: string, tag: string) => new SvgStub(tag) });
    try {
      const readLabels = () =>
        parent.children
          .filter(({ attributes }) => attributes.has("data-fitting-branch"))
          .map(({ attributes, children }) => [
            attributes.get("data-fitting-segment"),
            children.find(({ tag }) => tag === "text")?.textContent,
          ]);
      drawJunctionFittingBranches(parent as unknown as SVGSVGElement, layout, { A: "route1", B: "route2" });
      expect(readLabels()).toEqual([
        ["route1", "1 · A"],
        ["route2", "2 · B"],
        ["route3", "3"],
      ]);
      drawJunctionFittingBranches(parent as unknown as SVGSVGElement, layout, { A: "route3", C: "route2" });
      expect(readLabels()).toEqual([
        ["route1", "1"],
        ["route2", "2 · C"],
        ["route3", "3 · A"],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
