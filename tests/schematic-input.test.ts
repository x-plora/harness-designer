import { describe, expect, it } from "vitest";
import { normalizeDoc } from "@/core/doc";
import { SchematicInputTracker } from "@/core/schematic-input";
import { Store } from "@/core/store";

const doc = () =>
  normalizeDoc({
    nodes: [
      { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
      { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
    ],
    segments: [{ id: "s1", a: "a", b: "b", len: "400 mm", points: [{ x: 100, y: 0 }] }],
    tables: [
      {
        id: "ta",
        x: 0,
        y: 120,
        kind: "table",
        node: "a",
        head: ["Cavità", "Verso", "Funzione", "Colore", "Sezione"],
        rows: [["1", "B.1", "Feed", "rosso", "1.5"]],
      },
    ],
  });

const baseline = (store: Store) => {
  const tracker = new SchematicInputTracker();
  expect(tracker.changed(store.doc)).toBe(true);
  expect(tracker.changed(store.doc)).toBe(false);
  return tracker;
};

describe("schematic input tracking", () => {
  it("ignores bend drags while the schematic inputs stay unchanged", () => {
    const store = new Store();
    store.load(doc());
    const tracker = baseline(store);
    store.beginLive();
    store.live((current) => {
      current.segments[0]!.points![0]!.x += 30;
      current.segments[0]!.points![0]!.y += 10;
    }, "move");
    expect(store.liveActive).toBe(true);
    // The main doc listener does not consult the tracker during a live event.
    expect(store.endLive("move")).toBe(true);
    expect(store.liveActive).toBe(false);
    expect(tracker.changed(store.doc)).toBe(false);
  });

  it("ignores table drags for tables whose connector node anchors the schematic", () => {
    const store = new Store();
    store.load(doc());
    const tracker = baseline(store);
    store.beginLive();
    store.live((current) => {
      current.tables[0]!.x += 40;
      current.tables[0]!.y += 25;
    }, "move");
    expect(store.endLive("move")).toBe(true);
    expect(tracker.changed(store.doc)).toBe(false);
  });

  it("detects table drags that move an anchor without a node", () => {
    const source = doc();
    source.tables.push({ id: "free", x: 10, y: 10, kind: "table", rows: [] });
    const store = new Store();
    store.load(source);
    const tracker = baseline(store);
    store.beginLive();
    store.live((current) => {
      const table = current.tables.find(({ id }) => id === "free")!;
      table.x += 30;
    }, "move");
    expect(store.endLive("move")).toBe(true);
    expect(tracker.changed(store.doc)).toBe(true);
  });

  it("detects node moves, wiring edits and schematic placement changes after live", () => {
    const nodeStore = new Store();
    nodeStore.load(doc());
    const nodeTracker = baseline(nodeStore);
    nodeStore.beginLive();
    nodeStore.live((current) => {
      current.nodes[0]!.y += 20;
    }, "move");
    expect(nodeStore.endLive("move")).toBe(true);
    expect(nodeTracker.changed(nodeStore.doc)).toBe(true);

    const editStore = new Store();
    editStore.load(doc());
    const editTracker = baseline(editStore);
    expect(
      editStore.edit((current) => {
        current.tables[0]!.rows[0]![3] = "blu";
      }),
    ).toBe(true);
    expect(editTracker.changed(editStore.doc)).toBe(true);

    const placedStore = new Store();
    placedStore.load(doc());
    const placedTracker = baseline(placedStore);
    placedStore.beginLive();
    placedStore.live((current) => {
      current.schematic = { A: { x: 10, y: 20 } };
    }, "schematic");
    expect(placedStore.endLive("schematic")).toBe(true);
    expect(placedTracker.changed(placedStore.doc)).toBe(true);
  });

  it("rebuilds the baseline after a load reset", () => {
    const store = new Store();
    store.load(doc());
    const tracker = baseline(store);
    tracker.reset();
    expect(tracker.changed(store.doc)).toBe(true);
    expect(tracker.changed(store.doc)).toBe(false);
  });
});
