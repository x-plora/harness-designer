import { describe, expect, it } from "vitest";
import { componentShortName } from "@/core/component-library";
import { emptyDoc } from "@/core/doc";
import { JUNCTION_FITTING_CATALOGUE } from "@/core/junction-fittings";
import type { HNode } from "@/core/types";
import { junctionFittingPreview, layoutJunctionFittings } from "@/render/junction-fittings";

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
    for (const { id } of JUNCTION_FITTING_CATALOGUE) {
      const urls = junctionFittingPreview(id);
      expect(urls).toHaveLength(2);
      expect(urls?.[0]).not.toBe(urls?.[1]);
      expect(
        urls?.every(
          (url) => url.startsWith("data:image/svg+xml") && decodeURIComponent(url).includes("<svg"),
        ),
      ).toBe(true);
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
});
