import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { setLibraryComponents } from "@/core/component-library";
import { deleteEntity, findNode, findSegment, mergeNodes, normalizeDoc, splitSegment } from "@/core/doc";
import {
  hasJunctionFittingMergeConflict,
  inferJunctionOutlets,
  JUNCTION_FITTING_CATALOGUE,
  junctionFittingChoices,
  junctionFittingProblems,
  junctionRoutes,
  setJunctionProtection,
} from "@/core/junction-fittings";
import { Store } from "@/core/store";
import type { HarnessDoc, JunctionFittingAssignment } from "@/core/types";
import { validateDoc } from "@/core/validate";

function fork() {
  return normalizeDoc({
    nodes: [
      { id: "j", name: "J1", x: 100, y: 0 },
      { id: "mid", x: 50, y: 0 },
      { id: "end-a", kind: "connector", name: "C1", x: 0, y: 0 },
      { id: "end-b", kind: "connector", name: "C2", x: 100, y: 80 },
      { id: "end-c", kind: "connector", name: "C3", x: 200, y: 0 },
    ],
    segments: [
      { id: "ja", a: "j", b: "mid", protection: ["4P904", "4P910", "tape"] },
      { id: "far-a", a: "mid", b: "end-a", protection: ["4P904"] },
      { id: "bj", a: "end-b", b: "j", protection: ["4P904", "tape"] },
      { id: "jc", a: "j", b: "end-c", protection: ["4P910"] },
    ],
  });
}

const assignment: JunctionFittingAssignment = {
  productId: "9806105",
  outletSegments: { A: "ja", B: "bj", C: "jc" },
};

const check = (doc: HarnessDoc) =>
  validateDoc(doc, (key) => key).filter(({ rule }) => rule === "junction-fittings");

describe("junction fittings", () => {
  it("uses the nearest segment and outermost conduit nominal size before matching directions", () => {
    const doc = fork();
    expect(junctionRoutes(doc, "j")).toEqual([
      { segmentId: "ja", endId: "end-a", conduitNw: 10 },
      { segmentId: "bj", endId: "end-b", conduitNw: 4.5 },
      { segmentId: "jc", endId: "end-c", conduitNw: 10 },
    ]);
    expect(inferJunctionOutlets(doc, "j", assignment.productId)).toEqual(assignment.outletSegments);
    expect(inferJunctionOutlets(doc, "j", assignment.productId, { A: "ja" })).toEqual(
      assignment.outletSegments,
    );
    expect(inferJunctionOutlets(doc, "j", "9817050")).toEqual({});
    expect(inferJunctionOutlets(doc, "j", assignment.productId, { A: "bj" })).toEqual({ A: "bj" });
    expect(setJunctionProtection(doc, "j", assignment)).toBe(true);
    expect(check(doc)).toEqual([]);
    expect(setJunctionProtection(doc, "j", assignment)).toBe(false);
  });

  it("matches an equal-sized T in the front-view order regardless of rotation or segment order", () => {
    const doc = fork();
    findSegment(doc, "bj")!.protection = ["4P910"];
    // Rotate the drawing around the origin; the branch B now points diagonally.
    const rotation = (Math.PI * 3) / 4;
    for (const node of doc.nodes) {
      const { x, y } = node;
      node.x = x * Math.cos(rotation) - y * Math.sin(rotation);
      node.y = x * Math.sin(rotation) + y * Math.cos(rotation);
    }
    doc.segments.reverse();
    expect(inferJunctionOutlets(doc, "j", "9806138")).toEqual(assignment.outletSegments);
  });

  it("matches the Y branch by its initial direction, including a bend in a reversed segment", () => {
    const doc = fork();
    findSegment(doc, "ja")!.protection = ["4P907"];
    findSegment(doc, "bj")!.points = [{ x: 140, y: 40 }];
    findSegment(doc, "jc")!.protection = ["4P904"];
    expect(inferJunctionOutlets(doc, "j", "9817080")).toEqual(assignment.outletSegments);
    expect(inferJunctionOutlets(doc, "j", "9817080", { A: "ja" })).toEqual(assignment.outletSegments);

    findSegment(doc, "ja")!.protection = ["4P904"];
    expect(inferJunctionOutlets(doc, "j", "9817050")).toEqual(assignment.outletSegments);
  });

  it("leaves rotationally equivalent assignments unresolved and respects a manual outlet", () => {
    const doc = fork();
    findSegment(doc, "bj")!.protection = ["4P910"];
    const angles = [Math.PI, Math.PI / 3, -Math.PI / 3];
    ["mid", "end-b", "end-c"].forEach((id, index) => {
      const angle = angles[index]!;
      const node = findNode(doc, id)!;
      node.x = 100 + 50 * Math.cos(angle);
      node.y = 50 * Math.sin(angle);
    });
    expect(inferJunctionOutlets(doc, "j", "9806138")).toEqual({});
    expect(inferJunctionOutlets(doc, "j", "9806138", { A: "ja" })).toEqual(assignment.outletSegments);
  });

  it("keeps unique NW assignments when a direction is missing or indistinguishable", () => {
    const doc = fork();
    const mid = findNode(doc, "mid")!;
    mid.x = 100;
    mid.y = 0;
    expect(inferJunctionOutlets(doc, "j", assignment.productId)).toEqual({ B: "bj" });

    mid.x = 150;
    expect(inferJunctionOutlets(doc, "j", assignment.productId)).toEqual({ B: "bj" });
  });

  it("uses unambiguous geometry for a branch without known NW and preserves size diagnostics", () => {
    const doc = fork();
    findSegment(doc, "ja")!.protection = ["tape"];
    expect(inferJunctionOutlets(doc, "j", assignment.productId)).toEqual(assignment.outletSegments);
    expect(setJunctionProtection(doc, "j", assignment)).toBe(true);
    expect(junctionFittingProblems(doc)).toEqual([
      { code: "noConduit", nodeId: "j", part: assignment.productId, outlet: "A" },
    ]);

    findSegment(doc, "ja")!.protection = ["4P907"];
    expect(inferJunctionOutlets(doc, "j", assignment.productId)).toEqual({ B: "bj" });
  });

  it("uses a manually assigned mismatched outlet to orient remaining compatible branches", () => {
    const doc = fork();
    findSegment(doc, "bj")!.protection = ["4P910"];
    expect(inferJunctionOutlets(doc, "j", assignment.productId)).toEqual({});

    const outlets = inferJunctionOutlets(doc, "j", assignment.productId, { B: "bj" });
    expect(outlets).toEqual(assignment.outletSegments);
    expect(setJunctionProtection(doc, "j", { ...assignment, outletSegments: outlets })).toBe(true);
    expect(junctionFittingProblems(doc)).toEqual([
      { code: "nwMismatch", nodeId: "j", part: assignment.productId, outlet: "B", nw: 10, expected: 4.5 },
    ]);
  });

  it("infers from saved fitting and conduit versions after a library update or removal", async () => {
    const { components: original } = await readLibrarySource(
      fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
    );
    const store = new Store();
    store.load(fork());
    expect(store.edit((doc) => setJunctionProtection(doc, "j", assignment))).toBe(true);
    const saved = store.snapshot();
    const revised = structuredClone(original);
    for (const { descriptor } of revised) {
      if (descriptor.type === "conduit" && descriptor.id === "4P910") {
        descriptor.properties.nominalNw = 7.5;
      }
      if (descriptor.type === "fitting" && descriptor.id === assignment.productId) {
        for (const outlet of descriptor.properties.outlets) if (outlet.nw === 10) outlet.nw = 7.5;
      }
    }
    try {
      setLibraryComponents(revised);
      expect(JUNCTION_FITTING_CATALOGUE.find(({ id }) => id === assignment.productId)?.outlets).toEqual([
        { id: "A", nw: 7.5 },
        { id: "B", nw: 4.5 },
        { id: "C", nw: 7.5 },
      ]);
      expect(inferJunctionOutlets(store.doc, "j", assignment.productId)).toEqual(assignment.outletSegments);
      const current = junctionFittingChoices(store.doc).find(({ id }) => id === `${assignment.productId}~2`)!;
      expect(current).toBeDefined();
      expect(inferJunctionOutlets(store.doc, "j", current.id)).toEqual({ B: "bj" });
      expect(inferJunctionOutlets(fork(), "j", assignment.productId)).toEqual(assignment.outletSegments);
      expect(store.snapshot()).toEqual(saved);

      setLibraryComponents([]);
      store.load(JSON.parse(JSON.stringify(saved)));
      expect(JUNCTION_FITTING_CATALOGUE).toEqual([]);
      expect(inferJunctionOutlets(store.doc, "j", assignment.productId)).toEqual(assignment.outletSegments);
      expect(junctionFittingProblems(store.doc)).toEqual([]);
    } finally {
      setLibraryComponents(original);
    }
  });

  it("stores manual choices before selecting conduit and reports missing sizes and mismatches", () => {
    const doc = fork();
    findSegment(doc, "jc")!.protection = ["tape"];
    const store = new Store();
    store.load(doc);
    const before = store.snapshot();
    const manual = { ...assignment, outletSegments: { A: "jc", B: "ja" } };
    expect(store.edit((draft) => setJunctionProtection(draft, "j", manual))).toBe(true);
    expect(check(store.doc).map(({ message }) => message)).toEqual([
      "junctionProtection.incomplete",
      "junctionProtection.noConduit",
      "junctionProtection.nwMismatch",
    ]);
    expect(junctionFittingProblems(store.doc)).toContainEqual({
      code: "nwMismatch",
      nodeId: "j",
      part: assignment.productId,
      outlet: "B",
      nw: 10,
      expected: 4.5,
    });
    expect(
      check(store.doc).every(({ severity, target }) => severity === "warning" && target?.id === "j"),
    ).toBe(true);
    const saved = store.snapshot();
    expect(
      store.edit((draft) => setJunctionProtection(draft, "j", { ...manual, outletSegments: { A: "far-a" } })),
    ).toBe(false);
    expect(
      store.edit((draft) =>
        setJunctionProtection(draft, "j", { ...manual, outletSegments: { A: "ja", B: "ja" } }),
      ),
    ).toBe(false);
    expect(
      store.edit((draft) => setJunctionProtection(draft, "j", { ...manual, productId: "unsupported" })),
    ).toBe(false);
    expect(store.doc).toEqual(saved);
    expect(findNode(normalizeDoc(JSON.parse(JSON.stringify(saved))), "j")?.junctionProtection).toEqual(
      manual,
    );
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("preserves stale mappings on load and after deletion and allows removal", () => {
    const doc = fork();
    const j = findNode(doc, "j")!;
    const bad = { productId: "unexpected", outletSegments: { A: "gone", B: "bj" } };
    j.junctionProtection = bad;
    const unknown = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(findNode(unknown, "j")?.junctionProtection).toEqual(bad);
    expect(check(unknown).map(({ message }) => message)).toEqual(["junctionProtection.unsupported"]);

    j.junctionProtection = { ...assignment, outletSegments: { A: "ja", B: "bj", C: "bj" } };
    deleteEntity(doc, "segment", "ja");
    const stale = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(findNode(stale, "j")?.junctionProtection).toEqual(j.junctionProtection);
    expect(junctionRoutes(stale, "j").map(({ segmentId }) => segmentId)).toEqual(["bj", "jc"]);
    expect(check(stale).map(({ message }) => message)).toEqual([
      "junctionProtection.topology",
      "junctionProtection.staleOutlet",
      "junctionProtection.duplicate",
      "junctionProtection.nwMismatch",
    ]);
    expect(setJunctionProtection(stale, "j", assignment)).toBe(false);
    expect(setJunctionProtection(stale, "j", null)).toBe(true);
    expect(check(stale)).toEqual([]);
  });

  it("keeps the outlet attached to the nearest piece when either orientation of segment is split", () => {
    const doc = fork();
    setJunctionProtection(doc, "j", assignment);
    const bCut = splitSegment(doc, findSegment(doc, "bj")!, 0.5);
    expect(bCut).not.toBeNull();
    const bNearest = doc.segments.find(({ a, b }) => a === bCut?.id && b === "j")!;
    expect(findNode(doc, "j")?.junctionProtection?.outletSegments.B).toBe(bNearest.id);
    expect(splitSegment(doc, findSegment(doc, "ja")!, 0.5)).not.toBeNull();
    expect(findNode(doc, "j")?.junctionProtection?.outletSegments.A).toBe("ja");
    expect(check(doc)).toEqual([]);
  });

  it("pastes independent fitted nodes and keeps only copied outlet routes", () => {
    const doc = fork();
    setJunctionProtection(doc, "j", assignment);
    const clip = copySelection(doc, [
      { type: "segment", id: "ja" },
      { type: "segment", id: "bj" },
    ]);
    const copies = pasteClipping(doc, clip, { x: 400, y: 100 }, false);
    const pasted = doc.nodes.find((node) => node.id !== "j" && node.junctionProtection)!;
    const copiedOutlets = pasted.junctionProtection!.outletSegments;
    expect(copiedOutlets).toEqual({
      A: copies.find(({ type }) => type === "segment")?.id,
      B: copies.filter(({ type }) => type === "segment")[1]?.id,
    });
    expect(junctionRoutes(doc, pasted.id).map(({ segmentId }) => segmentId)).toEqual(
      Object.values(copiedOutlets),
    );
    delete copiedOutlets.A;
    expect(findNode(doc, "j")?.junctionProtection).toEqual(assignment);
    expect(clip.nodes.find(({ id }) => id === "j")?.junctionProtection).toEqual(assignment);
  });

  it("preserves one assigned fitting and remaps coalesced routes, but blocks losing a second fitting", () => {
    const doc = fork();
    setJunctionProtection(doc, "j", assignment);
    doc.nodes.push({ ...findNode(doc, "j")!, id: "receiver", name: "J2", junctionProtection: undefined });
    doc.segments.unshift({
      id: "receiver-b",
      a: "receiver",
      b: "end-b",
      refs: "",
      len: "",
      protection: ["4P904", "tape"],
    });
    const receiver = findNode(doc, "receiver")!;
    receiver.junctionProtection = { productId: "9817050", outletSegments: { A: "receiver-b" } };
    const ids = ["j", "receiver"];
    const before = JSON.stringify(doc);
    expect(hasJunctionFittingMergeConflict(doc, ids, "receiver")).toBe(true);
    expect(mergeNodes(doc, ids, "receiver")).toBe(0);
    expect(JSON.stringify(doc)).toBe(before);
    expect(setJunctionProtection(doc, "receiver", null)).toBe(true);
    expect(mergeNodes(doc, ids, "receiver")).toBe(1);
    expect(receiver.junctionProtection).toEqual({
      ...assignment,
      outletSegments: { A: "ja", B: "receiver-b", C: "jc" },
    });
    expect(check(doc)).toEqual([]);
  });
});
