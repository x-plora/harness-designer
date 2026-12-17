import { describe, expect, it } from "vitest";
import { findSegment, mergeNodes, normalizeDoc, splitSegment } from "@/core/doc";
import {
  hasRouteProtectionMergeConflict,
  physicalRouteLookup,
  protectedRouteSegments,
  setRouteProtection,
} from "@/core/protection";
import { Store } from "@/core/store";

function branchedDoc() {
  return normalizeDoc({
    nodes: [
      { id: "A", kind: "connector", name: "C1", x: 0, y: 0 },
      { id: "B", kind: "connector", name: "C2", x: 400, y: 100 },
      { id: "C", kind: "connector", name: "C3", x: 400, y: -100 },
      { id: "j1", x: 100, y: 0 },
      { id: "j2", x: 200, y: 0 },
      { id: "branch", x: 300, y: 0 },
    ],
    segments: [
      { id: "s1", a: "A", b: "j1", len: "180 mm", refs: "[1]", points: [{ x: 40, y: 40 }] },
      { id: "s2", a: "j1", b: "j2" },
      { id: "s3", a: "branch", b: "j2" },
      { id: "s4", a: "branch", b: "B" },
      { id: "s5", a: "C", b: "branch" },
    ],
  });
}

describe("physical route protection", () => {
  it("uses physical segment order and stops at branch points and dangling junctions", () => {
    const doc = branchedDoc();
    const lookup = physicalRouteLookup(doc);
    expect(lookup("s2").map(({ id }) => id)).toEqual(["s1", "s2", "s3"]);
    expect(lookup("s3").map(({ id }) => id)).toEqual(["s3", "s2", "s1"]);
    expect(lookup("s4").map(({ id }) => id)).toEqual(["s4"]);
    expect(lookup("missing")).toEqual([]);

    doc.segments = doc.segments.filter(({ id }) => id !== "s1");
    expect(protectedRouteSegments(doc, "s2").map(({ id }) => id)).toEqual(["s2", "s3"]);
  });

  it("visits a ring of degree-two junctions once", () => {
    const doc = normalizeDoc({
      nodes: [{ id: "j1" }, { id: "j2" }, { id: "j3" }],
      segments: [
        { id: "s1", a: "j1", b: "j2" },
        { id: "s2", a: "j2", b: "j3" },
        { id: "s3", a: "j3", b: "j1" },
      ],
    });
    expect(protectedRouteSegments(doc, "s1").map(({ id }) => id)).toEqual(["s2", "s3", "s1"]);
  });

  it("applies and clears an ordered stack as one edit without changing geometry", () => {
    const store = new Store();
    store.load(branchedDoc());
    const before = store.snapshot();
    const layers = ["tape", "4P904", "tape"];
    expect(store.edit((doc) => void expect(setRouteProtection(doc, "s2", layers)).toBe(true))).toBe(true);
    const expected = before.segments.map((segment, i) =>
      i < 3 ? { ...segment, protection: layers } : segment,
    );
    expect(store.doc.segments).toEqual(expected);

    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(store.doc)));
    expect(reopened.doc.segments).toEqual(expected);
    expect(store.edit((doc) => void expect(setRouteProtection(doc, "s1", layers)).toBe(false))).toBe(false);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);

    expect(store.edit((doc) => void expect(setRouteProtection(doc, "s3", [])).toBe(true))).toBe(true);
    expect(store.doc.segments).toEqual(before.segments);
  });

  it("round-trips an unknown product and permits keeping it without introducing a different unknown ID", () => {
    const input = branchedDoc();
    const doc = normalizeDoc({
      ...input,
      segments: input.segments.map((segment, i) =>
        i === 1 ? { ...segment, protection: ["4P907", "future-sleeve", 4, ""] } : segment,
      ),
    });
    const segment = findSegment(doc, "s2")!;
    expect(segment.protection).toEqual(["4P907", "future-sleeve"]);
    const before = JSON.stringify(doc);
    expect(setRouteProtection(doc, "s2", ["4P910", "other-unknown"])).toBe(false);
    expect(JSON.stringify(doc)).toBe(before);
    expect(setRouteProtection(doc, "s1", ["future-sleeve", "tape"])).toBe(true);
    expect(findSegment(doc, "s1")?.protection).toEqual(["future-sleeve", "tape"]);
    expect(normalizeDoc(JSON.parse(JSON.stringify(doc))).segments[1]?.protection).toEqual([
      "future-sleeve",
      "tape",
    ]);
  });

  it("copies every layer to both sides of a low-level split", () => {
    const doc = branchedDoc();
    const head = findSegment(doc, "s2")!;
    head.protection = ["4P910", "tape", "future-sleeve"];
    const created = splitSegment(doc, head, 0.5);
    expect(created).not.toBeNull();
    const tail = doc.segments.find(({ a }) => a === created?.id)!;
    expect(tail.protection).toEqual(head.protection);
    expect(tail.protection).not.toBe(head.protection);
    expect(protectedRouteSegments(doc, head.id)).toContain(tail);
  });

  it("blocks merging segments with different protection and retains equal stacks when merging", () => {
    const doc = branchedDoc();
    const layers = ["4P907", "tape"];
    expect(setRouteProtection(doc, "s4", layers)).toBe(true);
    expect(hasRouteProtectionMergeConflict(doc, ["B", "C"], "B")).toBe(true);
    expect(setRouteProtection(doc, "s5", [...layers].reverse())).toBe(true);
    const before = JSON.stringify(doc);
    expect(mergeNodes(doc, ["B", "C"], "B")).toBe(0);
    expect(JSON.stringify(doc)).toBe(before);

    expect(setRouteProtection(doc, "s5", layers)).toBe(true);
    expect(hasRouteProtectionMergeConflict(doc, ["B", "C"], "B")).toBe(false);
    expect(mergeNodes(doc, ["B", "C"], "B")).toBe(1);
    expect(findSegment(doc, "s4")?.protection).toEqual(layers);
    expect(findSegment(doc, "s5")).toBeUndefined();
  });
});
