import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import { componentShortName, setLibraryComponents } from "@/core/component-library";
import { emptyDoc, splitSegment } from "@/core/doc";
import type { HarnessDoc, HNode } from "@/core/types";
import { t } from "@/i18n";
import { setRouteProtection } from "@/core/protection";
import { Store } from "@/core/store";
import { routeProtectionLabels } from "@/render/route-protection";

const node = (id: string, x: number, y: number, kind: HNode["kind"] = "junction"): HNode => ({
  id,
  name: id,
  x,
  y,
  kind,
  style: "plug",
  refs: "",
});

function bend(): HarnessDoc {
  const doc = emptyDoc();
  doc.nodes = [node("C1", 0, 0, "connector"), node("J1", 90, 0), node("C2", 320, 100, "connector")];
  doc.segments = [
    { id: "short", a: "C1", b: "J1", len: "150 mm", refs: "", protection: ["4P907", "tape"] },
    {
      id: "long",
      a: "C2",
      b: "J1",
      len: "350 mm",
      refs: "",
      points: [{ x: 90, y: 100 }],
      protection: ["4P907", "tape"],
    },
  ];
  return doc;
}

describe("protection labels on the formboard", () => {
  it("labels a whole bent physical route once beside its longest straight span", () => {
    const doc = bend();
    const [label, ...otherLabels] = routeProtectionLabels(doc, t);
    expect(otherLabels).toEqual([]);
    expect(label).toMatchObject({
      segmentId: "long",
      caption: `${componentShortName("4P907")} + ${componentShortName("tape")}`,
    });
    expect(label?.point.x).toBeCloseTo(205);
    expect(label?.angle).toBeCloseTo(0);
    expect(label?.bounds.y).toBeGreaterThan(100);
    expect(label?.leader).toBeUndefined();
  });

  it("keeps an unresolved assigned route label until the user confirms an available product", async () => {
    const { components } = await readLibrarySource(
      fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
    );
    const store = new Store();
    try {
      setLibraryComponents([]);
      store.load(bend());
      const before = routeProtectionLabels(store.doc, t);
      expect(before[0]?.caption).toBe("4P907 + tape");
      setLibraryComponents(components);
      expect(routeProtectionLabels(store.doc, t)).toEqual(before);
      store.edit((doc) => void setRouteProtection(doc, "long", ["4P907", "tape"]), "route-protection");
      expect(routeProtectionLabels(store.doc, t)[0]?.caption).toBe(
        `${componentShortName("4P907")} + ${componentShortName("tape")}`,
      );
    } finally {
      setLibraryComponents(components);
    }
  });

  it("keeps both protection labels clear at a short T junction", () => {
    const doc = emptyDoc();
    doc.nodes = [
      node("J1", 0, 0),
      node("C1", -30, 0, "connector"),
      node("C2", 30, 0, "connector"),
      node("C3", 0, 90, "connector"),
    ];
    doc.segments = [
      { id: "left", a: "C1", b: "J1", len: "30 mm", refs: "", protection: ["4P904", "tape"] },
      { id: "right", a: "J1", b: "C2", len: "30 mm", refs: "", protection: ["4P910", "tape"] },
      { id: "stem", a: "J1", b: "C3", len: "90 mm", refs: "" },
    ];
    const labels = routeProtectionLabels(doc, t);
    const [left, right] = labels;
    expect(labels.map(({ segmentId }) => segmentId)).toEqual(["left", "right"]);
    expect(left!.bounds.x + left!.bounds.w).toBeLessThan(0);
    expect(right!.bounds.x).toBeGreaterThan(0);
    expect(left!.bounds.y).toBeGreaterThan(0);
    expect(right!.bounds.y).toBeGreaterThan(0);
    expect(left?.leader?.from.x).toBeCloseTo(-15);
    expect(right?.leader?.from.x).toBeCloseTo(15);
    expect(routeProtectionLabels(doc, t)).toEqual(labels);
  });

  it("draws different layer orders and unknown ids, leaving other segments unmarked", () => {
    const doc = bend();
    doc.segments[0]!.protection = ["tape", "4P907"];
    doc.segments[1]!.protection = ["4P907", "tape", "CUSTOM", "G155"];
    doc.nodes.push(node("C3", 320, -140, "connector"));
    doc.segments.push({ id: "plain", a: "C2", b: "C3", len: "140 mm", refs: "" });
    const labels = routeProtectionLabels(doc, t);
    expect(labels.map(({ segmentId, caption }) => [segmentId, caption])).toEqual([
      ["short", `${componentShortName("tape")} + ${componentShortName("4P907")}`],
      ["long", `${componentShortName("4P907")} + ${componentShortName("tape")} + CUSTOM + G155`],
    ]);
  });

  it("joins runs across an arbitrary ring start but keeps them separate after an explicit split", () => {
    const doc = emptyDoc();
    doc.nodes = [node("J1", 0, 0), node("J2", 100, 0), node("J3", 100, 100)];
    doc.segments = [
      { id: "c", a: "J3", b: "J1", len: "", refs: "", protection: ["tape"] },
      { id: "a", a: "J1", b: "J2", len: "", refs: "", protection: ["tape"] },
      { id: "b", a: "J2", b: "J3", len: "", refs: "", protection: ["4P904"] },
    ];
    const captions = () =>
      routeProtectionLabels(doc, t)
        .map(({ caption }) => caption)
        .sort();
    const tape = componentShortName("tape");
    const conduit = componentShortName("4P904");
    expect(captions()).toEqual([conduit, tape].sort());

    expect(splitSegment(doc, doc.segments[1]!, 0.5, "both")?.protectionBoundary).toBe(true);
    expect(captions()).toEqual([conduit, tape, tape].sort());
  });
});
