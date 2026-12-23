import { beforeEach, describe, expect, it, vi } from "vitest";
import { createJunction, findNode, normalizeDoc } from "@/core/doc";
import { syncCatalogs } from "@/core/catalog";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";

vi.mock("@/core/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/catalog")>();
  return { ...actual, syncCatalogs: vi.fn(actual.syncCatalogs) };
});

const twoNodes = (): HarnessDoc =>
  normalizeDoc({
    nodes: [
      { id: "n1", x: 0, y: 0 },
      { id: "n2", x: 100, y: 0 },
    ],
    segments: [{ id: "s1", a: "n1", b: "n2" }],
  });

let store: Store;

beforeEach(() => {
  store = new Store();
});

describe("transactional edit", () => {
  it("rolls back nodes and segments when mutate throws and keeps history and listeners consistent", () => {
    store.load(twoNodes());
    store.select({ type: "node", id: "n1" });
    const before = store.snapshot();
    const position = store.historyPosition;
    const persist = vi.fn();
    store.setPersister(persist);
    const seen: string[] = [];
    store.on("doc", ({ reason }) => seen.push(reason));

    expect(() =>
      store.edit((doc) => {
        findNode(doc, "n1")!.x = 999;
        createJunction(doc, 500, 0);
        doc.segments[0]!.len = "999 mm";
        doc.segments.push({ id: "partial", a: "n1", b: "n2", len: "10 mm", refs: "" });
        throw new Error("mutate failed");
      }, "broken"),
    ).toThrow("mutate failed");

    expect(store.doc).toEqual(before);
    expect(store.snapshot()).toEqual(before);
    expect(store.doc.meta.revision).toBe(before.meta.revision);
    expect(store.selection).toEqual({ type: "node", id: "n1" });
    expect(store.also).toEqual([]);
    expect(store.historyPosition).toBe(position);
    expect(store.canUndo).toBe(false);
    expect(store.canRedo).toBe(false);
    expect(store.undo()).toBe(false);
    expect(store.redo()).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    expect(seen).toEqual(["cancel"]);

    expect(
      store.edit((doc) => {
        findNode(doc, "n1")!.x = 25;
      }, "ok"),
    ).toBe(true);
    expect(findNode(store.doc, "n1")?.x).toBe(25);
    expect(store.doc.nodes).toHaveLength(2);
    expect(store.doc.segments).toHaveLength(1);
    expect(store.doc.segments[0]?.len).toBe(before.segments[0]?.len);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("keeps the redo stack when a later edit throws", () => {
    store.load(twoNodes());
    store.edit((doc) => {
      findNode(doc, "n1")!.x = 10;
    });
    store.undo();
    const undone = store.snapshot();
    const position = store.historyPosition;
    expect(store.canRedo).toBe(true);

    expect(() =>
      store.edit((doc) => {
        findNode(doc, "n1")!.x = 50;
        throw new Error("no change");
      }),
    ).toThrow("no change");

    expect(store.doc).toEqual(undone);
    expect(store.historyPosition).toBe(position);
    expect(store.canRedo).toBe(true);
    expect(store.redo()).toBe(true);
    expect(findNode(store.doc, "n1")?.x).toBe(10);
  });

  it("rolls back when an internal finishEdit step throws", () => {
    store.load(twoNodes());
    const before = store.snapshot();
    const position = store.historyPosition;
    const persist = vi.fn();
    store.setPersister(persist);
    const seen: string[] = [];
    store.on("doc", ({ reason }) => seen.push(reason));
    vi.mocked(syncCatalogs).mockImplementationOnce(() => {
      throw new Error("sync failed");
    });

    expect(() =>
      store.edit((doc) => {
        findNode(doc, "n1")!.x = 77;
        doc.segments[0]!.len = "77 mm";
      }, "finish"),
    ).toThrow("sync failed");

    expect(store.doc).toEqual(before);
    expect(store.historyPosition).toBe(position);
    expect(store.canUndo).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    expect(seen).toEqual(["cancel"]);
  });
});

describe("transactional live edits", () => {
  it("rolls back to the live snapshot on exception and ignores later endLive/cancelLive", () => {
    store.load(twoNodes());
    store.select({ type: "node", id: "n1" });
    const before = store.snapshot();
    const persist = vi.fn();
    store.setPersister(persist);
    const seen: string[] = [];
    store.on("doc", ({ reason }) => seen.push(reason));

    store.beginLive();
    store.live((doc) => {
      findNode(doc, "n1")!.x = 40;
    }, "move");
    expect(findNode(store.doc, "n1")?.x).toBe(40);
    expect(store.selection).toEqual({ type: "node", id: "n1" });
    expect(store.canUndo).toBe(false);
    expect(seen).toEqual(["move"]);
    expect(persist).not.toHaveBeenCalled();

    expect(() =>
      store.live((doc) => {
        findNode(doc, "n1")!.x = 200;
        createJunction(doc, 700, 0);
        doc.segments[0]!.len = "200 mm";
        throw new Error("live failed");
      }, "move"),
    ).toThrow("live failed");

    expect(store.doc).toEqual(before);
    expect(store.historyPosition).toBe(0);
    expect(store.canUndo).toBe(false);
    expect(seen).toEqual(["move", "cancel"]);
    expect(persist).not.toHaveBeenCalled();

    expect(store.endLive("move")).toBe(false);
    store.cancelLive();
    expect(store.doc).toEqual(before);
    expect(store.doc.nodes).toHaveLength(2);
    expect(store.canUndo).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    expect(seen).toEqual(["move", "cancel"]);

    expect(
      store.edit((doc) => {
        findNode(doc, "n1")!.x = 12;
      }),
    ).toBe(true);
    expect(store.doc.nodes).toHaveLength(2);
    expect(store.doc.segments).toHaveLength(1);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("rolls back a live step without beginLive", () => {
    store.load(twoNodes());
    const before = store.snapshot();
    const persist = vi.fn();
    store.setPersister(persist);
    const seen: string[] = [];
    store.on("doc", ({ reason }) => seen.push(reason));

    expect(() =>
      store.live((doc) => {
        findNode(doc, "n1")!.x = 300;
        createJunction(doc, 400, 0);
        throw new Error("live step failed");
      }),
    ).toThrow("live step failed");

    expect(store.doc).toEqual(before);
    expect(seen).toEqual(["cancel"]);
    expect(store.endLive()).toBe(false);
    store.cancelLive();
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });

  it("rolls back to the live snapshot when finishEdit throws during endLive", () => {
    store.load(twoNodes());
    const before = store.snapshot();
    const persist = vi.fn();
    store.setPersister(persist);
    const seen: string[] = [];
    store.on("doc", ({ reason }) => seen.push(reason));

    store.beginLive();
    store.live((doc) => {
      findNode(doc, "n1")!.x = 55;
    }, "move");
    expect(seen).toEqual(["move"]);
    vi.mocked(syncCatalogs).mockImplementationOnce(() => {
      throw new Error("end sync failed");
    });

    expect(() => store.endLive("move")).toThrow("end sync failed");

    expect(store.doc).toEqual(before);
    expect(store.historyPosition).toBe(0);
    expect(store.canUndo).toBe(false);
    expect(seen).toEqual(["move", "cancel"]);
    expect(persist).not.toHaveBeenCalled();

    expect(store.endLive("move")).toBe(false);
    store.cancelLive();
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });
});
