import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { faceNode, findInline, findNode, findSegment, findTable, normalizeDoc } from "@/core/doc";
import { Store } from "@/core/store";
import type { HarnessDoc, Selection } from "@/core/types";
import { t } from "@/i18n";
import { setDrawingTheme } from "@/render/palette";
import { Renderer } from "@/render/renderer";
import type { LiveDragKind } from "@/app/context";

class SvgStub {
  readonly attributes = new Map<string, string>();
  readonly children: SvgStub[] = [];
  private parent: SvgStub | null = null;
  textContent = "";
  width = 640;
  height = 480;

  constructor(readonly localName = "g") {}

  get innerHTML(): string {
    return this.children.map((child) => child.outerHTML).join("");
  }

  get outerHTML(): string {
    const attrs = [...this.attributes].map(([key, value]) => ` ${key}="${value}"`).join("");
    return `<${this.localName}${attrs}>${this.textContent}${this.innerHTML}</${this.localName}>`;
  }

  get nextElementSibling(): SvgStub | null {
    if (!this.parent) return null;
    return this.parent.children[this.parent.children.indexOf(this) + 1] ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: SvgStub): void {
    this.insertBefore(child, null);
  }

  insertBefore(child: SvgStub, before: SvgStub | null): void {
    if (child === before) return;
    child.remove();
    const index = before ? this.children.indexOf(before) : this.children.length;
    if (index < 0) throw new Error("Reference node is not a child of this element");
    this.children.splice(index, 0, child);
    child.parent = this;
  }

  remove(): void {
    if (!this.parent) return;
    const children = this.parent.children;
    children.splice(children.indexOf(this), 1);
    this.parent = null;
  }

  replaceChildren(): void {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
  }

  querySelector(): null {
    return null;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.width, height: this.height };
  }
}

const allElements = (root: SvgStub): SvgStub[] =>
  root.children.flatMap((child) => [child, ...allElements(child)]);

const byAttr = (root: SvgStub, name: string, value: string): SvgStub[] =>
  allElements(root).filter((element) => element.getAttribute(name) === value);

const byEnt = (root: SvgStub, kind: string): SvgStub[] =>
  allElements(root).filter((element) => element.getAttribute("data-ent") === kind);

const liveDoc = (): HarnessDoc =>
  normalizeDoc({
    square: true,
    nodes: [
      { id: "a", kind: "connector", name: "A", x: 60, y: 80 },
      { id: "j", kind: "junction", x: 190, y: 80 },
      { id: "b", kind: "connector", name: "B", x: 320, y: 80 },
      { id: "c", kind: "connector", name: "C", x: 320, y: 260 },
      { id: "g", kind: "connector", name: "G", x: 480, y: 260 },
      { id: "e", kind: "connector", name: "E", x: 420, y: 80, mate: "f" },
      { id: "f", kind: "connector", name: "F", x: 500, y: 80, mate: "e" },
    ],
    segments: [
      { id: "s1", a: "a", b: "j", len: "130 mm", refs: "", protection: ["4P907", "tape"] },
      {
        id: "s2",
        a: "j",
        b: "b",
        len: "130 mm",
        refs: "",
        points: [{ x: 245, y: 150 }],
        protection: ["4P907", "tape"],
      },
      { id: "s3", a: "c", b: "g", len: "160 mm", refs: "" },
    ],
    inlines: [
      { id: "in1", seg: "s2", t: 0.5, text: "TAG", color: "#e8942a" },
      { id: "in2", seg: "s3", t: 0.4, text: "OTHER", color: "#3d8bfd" },
    ],
    tables: [
      {
        id: "ta",
        node: "a",
        x: 0,
        y: 200,
        kind: "table",
        title: "A",
        head: ["Cavity", "To", "Function", "Colour", "Section"],
        rows: [
          ["1", "B.1", "Feed", "rosso", "1.5"],
          ["2", "", "", "", ""],
        ],
      },
      {
        id: "tb",
        node: "b",
        x: 320,
        y: 200,
        kind: "table",
        title: "B",
        head: ["Cavity", "To", "Function", "Colour", "Section"],
        rows: [
          ["1", "A.1", "Feed", "rosso", "1.5"],
          ["2", "", "", "", ""],
        ],
      },
      {
        id: "tc",
        node: "c",
        x: 320,
        y: 300,
        kind: "table",
        title: "C",
        head: ["Cavity", "To", "Function", "Colour", "Section"],
        rows: [["1", "", "", "", ""]],
      },
    ],
  });

describe("incremental live geometry rendering", () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  let store: Store;
  let board: Renderer;
  let world: SvgStub;

  function flushFrame(): void {
    for (const [id, callback] of [...frames]) {
      frames.delete(id);
      callback(0);
    }
  }

  function expectSameElements(actual: SvgStub[], expected: SvgStub[]): void {
    expect(actual).toHaveLength(expected.length);
    actual.forEach((element, index) => expect(element).toBe(expected[index]));
  }

  function expectSameGroups(actual: SvgStub[][], expected: SvgStub[][]): void {
    expect(actual).toHaveLength(expected.length);
    actual.forEach((children, index) => expectSameElements(children, expected[index]!));
  }

  function drawDocument(): void {
    board.requestRedraw();
    flushFrame();
  }

  function beginDrag(): void {
    store.beginLive();
  }

  function finishDrag(): void {
    store.endLive("move");
    board.endLiveDrag();
    flushFrame();
  }

  beforeEach(() => {
    vi.stubGlobal("document", {
      createElementNS: (_namespace: string, tag: string) => new SvgStub(tag),
      createElement: () => ({ getContext: () => null }),
    });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = ++nextFrame;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    store = new Store();
    store.load(liveDoc());
    store.snapEnabled = false;
    store.setView({ x: 20, y: 15, k: 1 });
    world = new SvgStub();
    const svgRoot = new SvgStub("svg");
    board = new Renderer({
      store,
      t,
      svg: svgRoot as unknown as SVGSVGElement,
      world: world as unknown as SVGGElement,
    });
    store.on("doc", (event) => {
      if (store.isViewChange(event)) {
        board.requestViewUpdate();
        return;
      }
      if (event.reason === "selection" || event.reason === "tool") {
        board.requestOverlayRedraw();
        return;
      }
      if (store.liveActive || event.reason === "live") {
        board.requestLiveRedraw();
        return;
      }
      board.requestRedraw();
    });
    drawDocument();
  });

  afterEach(() => {
    frames.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setDrawingTheme("light");
  });

  const cases: {
    kind: LiveDragKind;
    id: string;
    selection: Selection;
    mutate: (doc: HarnessDoc) => void;
  }[] = [
    {
      kind: "node",
      id: "a",
      selection: { type: "node", id: "a" },
      mutate: (doc) => {
        const node = findNode(doc, "a")!;
        const fx = node.x;
        const fy = node.y;
        node.x = 95;
        node.y = 135;
        faceNode(doc, node.id, Math.abs(node.x - fx) >= Math.abs(node.y - fy));
      },
    },
    {
      kind: "bend",
      id: "s2",
      selection: { type: "segment", id: "s2" },
      mutate: (doc) => {
        findSegment(doc, "s2")!.points![0] = { x: 250, y: 172 };
      },
    },
    {
      kind: "table",
      id: "ta",
      selection: { type: "table", id: "ta" },
      mutate: (doc) => {
        const table = findTable(doc, "ta")!;
        table.x = 48;
        table.y = 236;
      },
    },
    {
      kind: "inline",
      id: "in1",
      selection: { type: "inline", id: "in1" },
      mutate: (doc) => {
        findInline(doc, "in1")!.t = 0.72;
      },
    },
  ];

  it.each(cases)(
    "matches the full reference draw after an incremental $kind drag",
    ({ kind, id, selection, mutate }) => {
      store.select(selection);
      flushFrame();
      const grid = world.children[0];

      board.beginLiveDrag(kind, id);
      beginDrag();
      store.live(mutate, "move");
      expect(frames.size).toBe(1);
      flushFrame();

      // Incremental frame must keep the world and only touch its groups.
      expect(world.children[0]).toBe(grid);
      const incremental = world.outerHTML;
      const beforeFull = world.children[0];

      board.redrawNow();
      const full = world.outerHTML;
      expect(incremental).toBe(full);
      expect(world.children[0]).not.toBe(beforeFull);

      // Ending the gesture triggers the full reference redraw again.
      const fullGrid = world.children[0];
      finishDrag();
      expect(world.children[0]).not.toBe(fullGrid);
      expect(world.outerHTML).toBe(full);
    },
  );

  it("keeps untouched groups and their elements stable during each live drag", () => {
    const tableChild = (id: string) => byAttr(world, "data-table-id", id)[0]!.children[0]!;
    const segmentGroups = (id: string) => byAttr(world, "data-seg-id", id);
    const segmentChildren = (id: string) => segmentGroups(id).map((group) => [...group.children]);
    const nodeChild = (id: string) => byAttr(world, "data-node-id", id)[0]!.children[0]!;
    const inlineChild = (id: string) => byAttr(world, "data-inline-id", id)[0]!.children[0]!;
    const bendChild = (id: string) => byAttr(world, "data-bend-node", id).map((group) => group.children[0]!);

    // Moving one table leaves the other tables, segments, nodes and labels in place.
    store.select({ type: "table", id: "ta" });
    flushFrame();
    const tableBefore = { ta: tableChild("ta"), tb: tableChild("tb"), tc: tableChild("tc") };
    const segmentsBefore = {
      s1: segmentChildren("s1"),
      s2: segmentChildren("s2"),
      in1: inlineChild("in1"),
      a: nodeChild("a"),
      c: nodeChild("c"),
    };
    board.beginLiveDrag("table", "ta");
    beginDrag();
    store.live((doc) => {
      const table = findTable(doc, "ta")!;
      table.x = 48;
      table.y = 236;
    }, "move");
    flushFrame();
    expect(tableChild("ta")).not.toBe(tableBefore.ta);
    expect(tableChild("tb")).toBe(tableBefore.tb);
    expect(tableChild("tc")).toBe(tableBefore.tc);
    expectSameGroups(segmentChildren("s1"), segmentsBefore.s1);
    expectSameGroups(segmentChildren("s2"), segmentsBefore.s2);
    expect(inlineChild("in1")).toBe(segmentsBefore.in1);
    expect(nodeChild("a")).toBe(segmentsBefore.a);
    expect(nodeChild("c")).toBe(segmentsBefore.c);
    finishDrag();

    // Moving a node leaves tables and unrelated nodes/segments alone, while the
    // node, its incident segments and the fillets around it are updated.
    store.select({ type: "node", id: "a" });
    flushFrame();
    const beforeNode = {
      tables: [tableChild("ta"), tableChild("tb"), tableChild("tc")],
      s1: segmentChildren("s1"),
      s2: segmentChildren("s2"),
      s3: segmentChildren("s3"),
      in1: inlineChild("in1"),
      in2: inlineChild("in2"),
      a: nodeChild("a"),
      b: nodeChild("b"),
      c: nodeChild("c"),
      g: nodeChild("g"),
      j: nodeChild("j"),
      bendJ: bendChild("j"),
    };
    board.beginLiveDrag("node", "a");
    beginDrag();
    store.live((doc) => {
      const node = findNode(doc, "a")!;
      node.x = 95;
      node.y = 135;
      faceNode(doc, node.id, false);
    }, "move");
    flushFrame();
    expectSameElements([tableChild("ta"), tableChild("tb"), tableChild("tc")], beforeNode.tables);
    expect(segmentChildren("s1")[0]![0]).not.toBe(beforeNode.s1[0]![0]);
    expect(segmentChildren("s2")[0]![0]).not.toBe(beforeNode.s2[0]![0]);
    expectSameGroups(segmentChildren("s3"), beforeNode.s3);
    expect(inlineChild("in1")).toBe(beforeNode.in1);
    expect(inlineChild("in2")).toBe(beforeNode.in2);
    expect(nodeChild("a")).not.toBe(beforeNode.a);
    expect(nodeChild("b")).toBe(beforeNode.b);
    expect(nodeChild("c")).toBe(beforeNode.c);
    expect(nodeChild("g")).toBe(beforeNode.g);
    expect(nodeChild("j")).toBe(beforeNode.j);
    expect(bendChild("j")[0]).not.toBe(beforeNode.bendJ[0]);
    finishDrag();

    // Dragging a bend updates its segment, its inline label, the fillets at its
    // ends and the connectors whose axis follows it; everything else stays.
    store.select({ type: "segment", id: "s2" });
    flushFrame();
    const beforeBend = {
      s1: segmentChildren("s1"),
      s2: segmentChildren("s2"),
      s3: segmentChildren("s3"),
      in1: inlineChild("in1"),
      in2: inlineChild("in2"),
      a: nodeChild("a"),
      b: nodeChild("b"),
      c: nodeChild("c"),
      g: nodeChild("g"),
      j: nodeChild("j"),
      bendJ: bendChild("j"),
    };
    board.beginLiveDrag("bend", "s2");
    beginDrag();
    store.live((doc) => {
      findSegment(doc, "s2")!.points![0] = { x: 250, y: 172 };
    }, "move");
    flushFrame();
    expectSameGroups(segmentChildren("s1"), beforeBend.s1);
    expectSameGroups(segmentChildren("s3"), beforeBend.s3);
    expect(segmentChildren("s2")[0]![0]).not.toBe(beforeBend.s2[0]![0]);
    expect(inlineChild("in1")).not.toBe(beforeBend.in1);
    expect(inlineChild("in2")).toBe(beforeBend.in2);
    expect(nodeChild("a")).toBe(beforeBend.a);
    expect(nodeChild("b")).not.toBe(beforeBend.b);
    expect(nodeChild("c")).toBe(beforeBend.c);
    expect(nodeChild("g")).toBe(beforeBend.g);
    expect(nodeChild("j")).toBe(beforeBend.j);
    expect(bendChild("j")[0]).not.toBe(beforeBend.bendJ[0]);
    finishDrag();
  });

  it("keeps hit targets and selection controls working during and after a drag", () => {
    store.select({ type: "node", id: "a" });
    flushFrame();
    board.beginLiveDrag("node", "a");
    beginDrag();
    store.live((doc) => {
      const node = findNode(doc, "a")!;
      node.x = 95;
      node.y = 135;
    }, "move");
    flushFrame();
    expect(byEnt(world, "node").some((el) => el.getAttribute("data-id") === "a")).toBe(true);
    expect(byEnt(world, "segment").some((el) => el.getAttribute("data-id") === "s2")).toBe(true);
    expect(byEnt(world, "table").some((el) => el.getAttribute("data-id") === "ta")).toBe(true);
    expect(byEnt(world, "inline").some((el) => el.getAttribute("data-id") === "in1")).toBe(true);
    expect(byEnt(world, "facing").map((el) => el.getAttribute("data-facing"))).toEqual([
      "right",
      "left",
      "up",
      "down",
    ]);
    finishDrag();

    store.select({ type: "segment", id: "s2" });
    flushFrame();
    board.beginLiveDrag("bend", "s2");
    beginDrag();
    store.live((doc) => {
      findSegment(doc, "s2")!.points![0] = { x: 250, y: 172 };
    }, "move");
    flushFrame();
    const handle = byEnt(world, "bend")[0]!;
    expect(handle.getAttribute("data-id")).toBe("s2");
    expect(handle.getAttribute("cx")).toBe("250");
    expect(handle.getAttribute("cy")).toBe("172");
    finishDrag();
    const after = byEnt(world, "bend")[0]!;
    expect(after.getAttribute("cx")).toBe("250");
    expect(after.getAttribute("cy")).toBe("172");
  });

  it("omits controls from the export and matches the full export after an incremental drag", () => {
    store.select({ type: "node", id: "a" });
    flushFrame();
    board.beginLiveDrag("node", "a");
    beginDrag();
    store.live((doc) => {
      const node = findNode(doc, "a")!;
      node.x = 95;
      node.y = 135;
    }, "move");
    flushFrame();
    const exported = board.renderToString();
    expect(exported).not.toContain('data-ent="facing"');
    expect(exported).not.toContain('data-ent="bend"');
    expect(exported).not.toContain('stroke-dasharray="6 4"');
    expect(exported).toContain('data-node-id="a"');
    store.select(null);
    board.redrawNow();
    expect(board.renderToString()).toBe(exported);
    finishDrag();
  });

  it("falls back to a full redraw when incremental geometry fails", () => {
    store.select({ type: "node", id: "a" });
    flushFrame();
    const grid = world.children[0];
    board.beginLiveDrag("node", "a");
    beginDrag();
    store.live((doc) => {
      const node = findNode(doc, "a")!;
      node.x = 95;
      node.y = 135;
    }, "move");
    const fail = vi
      .spyOn(board as unknown as { updateLiveGeometry: () => boolean }, "updateLiveGeometry")
      .mockImplementation(() => {
        throw new Error("incremental failure");
      });
    flushFrame();
    expect(world.children[0]).not.toBe(grid);
    const fallback = world.outerHTML;
    fail.mockRestore();
    board.redrawNow();
    expect(world.outerHTML).toBe(fallback);
    finishDrag();
  });

  it("falls back to a full redraw when the dragged entity is missing", () => {
    const grid = world.children[0];
    board.beginLiveDrag("table", "ta");
    beginDrag();
    store.live((doc) => {
      doc.tables = doc.tables.filter((table) => table.id !== "ta");
    }, "move");
    expect(frames.size).toBe(1);
    flushFrame();
    expect(world.children[0]).not.toBe(grid);
    const fallback = world.outerHTML;
    board.redrawNow();
    expect(world.outerHTML).toBe(fallback);
    finishDrag();
  });
});
