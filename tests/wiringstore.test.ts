import { describe, expect, it } from "vitest";
import { buildSchematic } from "@/core/schematic";
import { Store } from "@/core/store";
import { routeWires } from "@/core/routing";
import { validateDoc } from "@/core/validate";
import { setWireColor } from "@/core/wirecolor";
import { buildWireList } from "@/core/wirelist";
import { createPhysicalWire } from "@/core/wire-edit";

const head = ["Cavity", "To", "Function", "Colour", "Section", "Notes"];

function legacy() {
  return {
    version: 1,
    meta: { title: "Test drawing" },
    nodes: [
      { id: "n1", name: "A", kind: "connector", x: 0, y: 0 },
      { id: "n2", name: "B", kind: "connector", x: 100, y: 0 },
    ],
    segments: [{ id: "s1", a: "n1", b: "n2", len: "200 mm" }],
    schematic: { A: { x: 10, y: 20 } },
    tables: [
      {
        id: "ta",
        node: "n1",
        x: 10,
        y: 20,
        head,
        rows: [
          ["1", "B.1", "feed", "red", "0.5", "first note"],
          ["1", "B.1", "return", "blue", "1.5", "second note"],
        ],
      },
      {
        id: "tb",
        node: "n2",
        x: 100,
        y: 20,
        head,
        rows: [
          ["1", "A.1", "return", "blue", "1.5", ""],
          ["1", "A.1", "feed", "red", "0.5", ""],
        ],
      },
    ],
  };
}

describe("wire model in the store", () => {
  it("migrates parallel wires and keeps the model, views and history in agreement", () => {
    const store = new Store();
    store.load(legacy());
    const original = buildWireList(store.doc);
    const feed = original.find((row) => row.func === "feed");
    const returned = original.find((row) => row.func === "return");
    expect(store.doc.contacts).toHaveLength(2);
    expect(original).toHaveLength(2);
    expect(feed?.id).toBeTruthy();
    expect(returned?.id).toBeTruthy();
    expect(feed?.id).not.toBe(returned?.id);
    expect(validateDoc(store.doc, (key) => key).filter((issue) => issue.severity === "error")).toEqual([]);

    expect(
      store.edit((doc) => {
        setWireColor(doc, ["A.1", "B.1"], "green", feed?.id);
      }),
    ).toBe(true);

    const check = () => {
      expect(buildWireList(store.doc).find((row) => row.id === feed?.id)?.color).toBe("green");
      expect(buildWireList(store.doc).find((row) => row.id === returned?.id)?.color).toBe("blue");
      expect(
        buildSchematic(store.doc)
          .wires.map(({ id }) => id)
          .sort(),
      ).toEqual([feed?.id, returned?.id].sort());
      expect(routeWires(store.doc).map(({ path }) => path)).toEqual([["s1"], ["s1"]]);
      expect(store.doc.tables[0]?.rows.map((row) => row[8])).toEqual(["first note", "second note"]);
      expect(store.doc.schematic?.["A"]).toEqual({ x: 10, y: 20 });
    };
    check();
    expect(store.undo()).toBe(true);
    expect(buildWireList(store.doc)).toEqual(original);
    expect(store.redo()).toBe(true);
    check();
    store.load(JSON.parse(JSON.stringify(store.doc)));
    check();
  });

  it("keeps explicit IDs when contacts and table projections are created in a single transaction", () => {
    const store = new Store();
    store.load(legacy());
    const before = store.snapshot();
    let wireId = "";
    store.edit((doc) => {
      doc.contacts!.push(
        { id: "explicit-a", owner: "A", cavity: "2", nodeId: "n1", tableId: "ta" },
        { id: "explicit-b", owner: "B", cavity: "2", nodeId: "n2", tableId: "tb" },
        { id: "unwired-a", owner: "A", cavity: "3", nodeId: "n1", tableId: "ta" },
      );
      wireId = createPhysicalWire(doc, {
        from: "explicit-a",
        to: "explicit-b",
        label: "W",
        color: "red",
        section: "1",
        func: "",
      })!.id;
      doc.tables.find(({ id }) => id === "ta")!.rows.push(["3", "", "", "", "", "", "", "", "new note"]);
    });
    const check = () => {
      expect(store.doc.contacts?.map(({ id }) => id).sort()).toEqual(
        [...before.contacts!.map(({ id }) => id), "explicit-a", "explicit-b", "unwired-a"].sort(),
      );
      expect(store.doc.wires?.find(({ id }) => id === wireId)).toMatchObject({
        from: "explicit-a",
        to: "explicit-b",
      });
      expect(store.doc.wires?.filter(({ id }) => id !== wireId)).toEqual(before.wires);
    };
    check();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    check();
    store.load(JSON.parse(JSON.stringify(store.doc)));
    check();
  });

  it("uses saved canonical properties even if an old table projection is stale", () => {
    const store = new Store();
    store.load(legacy());
    const saved = store.snapshot();
    const wire = saved.wires?.find(({ func }) => func === "feed");
    expect(wire).toBeDefined();
    wire!.color = "green";
    store.load(JSON.parse(JSON.stringify(saved)));
    store.edit((doc) => {
      doc.nodes[0]!.x += 10;
    });
    expect(buildWireList(store.doc).find((row) => row.id === wire?.id)?.color).toBe("green");
  });

  it("projects a model-only edit back to just that wire's contact rows", () => {
    const store = new Store();
    store.load(legacy());
    const wire = store.doc.wires?.find(({ func }) => func === "feed");
    expect(wire).toBeDefined();

    expect(
      store.edit(() => {
        wire!.color = "yellow";
      }),
    ).toBe(true);

    expect(store.doc.tables[0]?.rows.map((row) => row[1])).toEqual(["yellow", "blue"]);
    expect(store.doc.tables[1]?.rows.map((row) => row[1])).toEqual(["blue", "yellow"]);
    expect(buildWireList(store.doc).find((row) => row.id === wire?.id)?.color).toBe("yellow");
    expect(store.undo()).toBe(true);
    expect(store.doc.tables[0]?.rows[0]?.[1]).toBe("red");
  });
});
