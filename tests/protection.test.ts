import { describe, expect, it } from "vitest";
import { findSegment, mergeNodes, normalizeDoc, splitSegment } from "@/core/doc";
import {
  hasRouteProtectionMergeConflict,
  physicalRouteLookup,
  protectedRouteSegments,
  routeProtectionMergeState,
  routeProtectionSplitState,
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
      nodes: [{ id: "j1" }, { id: "j2", x: 100 }, { id: "j3", y: 100 }],
      segments: [
        { id: "s1", a: "j1", b: "j2" },
        { id: "s2", a: "j2", b: "j3" },
        { id: "s3", a: "j3", b: "j1" },
      ],
    });
    expect(protectedRouteSegments(doc, "s1").map(({ id }) => id)).toEqual(["s2", "s3", "s1"]);
    expect(setRouteProtection(doc, "s1", ["tape"])).toBe(true);
    expect(routeProtectionSplitState(doc, "s1")?.closed).toBe(true);
    const before = JSON.stringify(doc);
    const segment = findSegment(doc, "s1")!;
    expect(splitSegment(doc, segment, 0.5, "a")).toBeNull();
    expect(JSON.stringify(doc)).toBe(before);
    expect(splitSegment(doc, segment, 0.5, "both")?.protectionBoundary).toBe(true);
    expect(protectedRouteSegments(doc, "s1")).toHaveLength(4);
    expect(doc.segments.every(({ protection }) => protection?.[0] === "tape")).toBe(true);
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
    expect(created?.protectionBoundary).toBeUndefined();
    const tail = doc.segments.find(({ a }) => a === created?.id)!;
    expect(tail.protection).toEqual(head.protection);
    expect(tail.protection).not.toBe(head.protection);
    expect(protectedRouteSegments(doc, head.id)).toContain(tail);
  });

  it.each(["both", "a", "b"] as const)(
    "keeps protection on %s and saves a boundary between the two routes",
    (choice) => {
      const store = new Store();
      const doc = branchedDoc();
      const layers = ["4P904", "tape"];
      setRouteProtection(doc, "s1", layers);
      setRouteProtection(doc, "s4", ["4P910"]);
      store.load(doc);
      const before = store.snapshot();
      expect(routeProtectionSplitState(before, "s2")).toEqual({
        a: "A",
        b: "branch",
        closed: false,
        hasProtection: true,
      });

      expect(store.edit((draft) => splitSegment(draft, findSegment(draft, "s2")!, 0.5, choice))).toBe(true);
      const reopened = normalizeDoc(JSON.parse(JSON.stringify(store.doc)));
      const head = findSegment(reopened, "s2")!;
      const tail = reopened.segments.find(({ a }) => a === head.b)!;
      const a = protectedRouteSegments(reopened, head.id);
      const b = protectedRouteSegments(reopened, tail.id);
      expect(reopened.nodes.find(({ id }) => id === head.b)?.protectionBoundary).toBe(true);
      expect(a.map(({ id }) => id)).toEqual(["s1", "s2"]);
      expect(b.map(({ id }) => id)).toEqual([tail.id, "s3"]);
      expect(a.map(({ protection }) => protection)).toEqual(
        choice === "b" ? [undefined, undefined] : [layers, layers],
      );
      expect(b.map(({ protection }) => protection)).toEqual(
        choice === "a" ? [undefined, undefined] : [layers, layers],
      );
      const bBefore = b.map(({ protection }) => protection);
      expect(setRouteProtection(reopened, head.id, ["4P907"])).toBe(true);
      expect(b.map(({ protection }) => protection)).toEqual(bBefore);
      expect(findSegment(reopened, "s4")?.protection).toEqual(["4P910"]);
      expect(store.undo()).toBe(true);
      expect(store.doc).toEqual(before);
      expect(store.canUndo).toBe(false);
    },
  );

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
    expect(setRouteProtection(doc, "s1", layers)).toBe(true);
    expect(hasRouteProtectionMergeConflict(doc, ["B", "C"], "B")).toBe(false);
    expect(mergeNodes(doc, ["B", "C"], "B")).toBe(1);
    expect(findSegment(doc, "s4")?.protection).toEqual(layers);
    expect(findSegment(doc, "s5")).toBeUndefined();
  });

  it("resolves a new route through a neighbouring junction when equal parallel edges collapse", () => {
    const doc = normalizeDoc({
      nodes: ["a", "b", "j", "branch", "c", "d"].map((id) => ({ id })),
      segments: [
        { id: "aj", a: "a", b: "j", protection: ["tape"] },
        { id: "bj", a: "b", b: "j", protection: ["tape"] },
        { id: "jq", a: "j", b: "branch", protection: ["4P904"] },
        { id: "qc", a: "branch", b: "c", protection: ["4P907"] },
        { id: "qd", a: "branch", b: "d", protection: ["4P910"] },
      ],
    });
    const ids = ["a", "b"];
    const state = routeProtectionMergeState(doc, ids, "a");
    expect(state?.groups).toHaveLength(1);
    const group = state!.groups[0]!;
    expect(group.segmentIds).toEqual(["aj", "bj", "jq"]);
    expect(group.stacks).toEqual([["tape"], ["4P904"]]);
    const before = JSON.stringify(doc);
    expect(mergeNodes(doc, ids, "a")).toBe(0);
    expect(JSON.stringify(doc)).toBe(before);
    expect(mergeNodes(doc, ids, "a", new Map([[group.id, ["4P904"]]]))).toBe(1);
    expect(doc.segments.map(({ id, protection }) => [id, protection])).toEqual([
      ["aj", ["4P904"]],
      ["jq", ["4P904"]],
      ["qc", ["4P907"]],
      ["qd", ["4P910"]],
    ]);
  });

  it("resolves the stacks on both legs when joining two routes, preserving the other branches", () => {
    const doc = branchedDoc();
    doc.nodes.push({ ...doc.nodes.find(({ id }) => id === "j1")!, id: "loose" });
    findSegment(doc, "s1")!.b = "loose";
    setRouteProtection(doc, "s1", ["4P904"]);
    setRouteProtection(doc, "s2", ["4P907", "tape"]);
    setRouteProtection(doc, "s4", ["4P910"]);
    const ids = ["j1", "loose"];
    const store = new Store();
    store.load(doc);
    const before = store.snapshot();
    const group = routeProtectionMergeState(store.doc, ids, "j1")!.groups[0]!;
    expect(group.segmentIds).toEqual(["s1", "s2", "s3"]);
    expect(group.stacks).toEqual([["4P904"], ["4P907", "tape"]]);
    expect(store.edit((draft) => mergeNodes(draft, ids, "j1"))).toBe(false);
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect(
      store.edit((draft) => mergeNodes(draft, ids, "j1", new Map([[group.id, ["tape", "4P910"]]]))),
    ).toBe(true);
    expect(store.doc.segments.map(({ protection }) => protection)).toEqual([
      ["tape", "4P910"],
      ["tape", "4P910"],
      ["tape", "4P910"],
      ["4P910"],
      undefined,
    ]);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("requires a separate valid choice for each independent pair of collapsed segments", () => {
    const doc = normalizeDoc({
      nodes: ["a", "b", "one", "two", "three"].map((id) => ({ id })),
      segments: [
        { id: "one-a", a: "a", b: "one", protection: ["4P904"] },
        { id: "one-b", a: "one", b: "b", protection: ["future-sleeve"] },
        { id: "two-a", a: "two", b: "a", protection: ["4P907"] },
        { id: "two-b", a: "b", b: "two", protection: ["4P910"] },
        { id: "spare", a: "a", b: "three", protection: ["tape"] },
      ],
    });
    const ids = ["a", "b"];
    const [one, two] = routeProtectionMergeState(doc, ids, "a")!.groups;
    expect(one?.segmentIds).toEqual(["one-a", "one-b"]);
    expect(two?.segmentIds).toEqual(["two-a", "two-b"]);
    const before = JSON.stringify(doc);
    const choices = new Map<string, readonly string[]>([[one!.id, ["future-sleeve"]]]);
    expect(mergeNodes(doc, ids, "a", choices)).toBe(0);
    choices.set(two!.id, ["future-sleeve"]);
    expect(mergeNodes(doc, ids, "a", choices)).toBe(0);
    expect(JSON.stringify(doc)).toBe(before);
    choices.set(two!.id, []);
    expect(mergeNodes(doc, ids, "a", choices)).toBe(1);
    expect(doc.segments.map(({ id, protection }) => [id, protection])).toEqual([
      ["one-a", ["future-sleeve"]],
      ["two-a", undefined],
      ["spare", ["tape"]],
    ]);
  });
});
