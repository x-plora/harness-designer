import { describe, expect, it } from "vitest";
import { normalizeDoc } from "@/core/doc";
import { formatLengthMm, parseLengthMm } from "@/core/length";
import {
  automaticRouteSteps,
  findPath,
  pathLengthMm,
  pathNodes,
  routeWires,
  segmentLoad,
  wireRowsWithLength,
  validateManualRoute,
} from "@/core/routing";
import { syncWiringFromTables } from "@/core/wiring";
import type { HarnessDoc, RouteStep } from "@/core/types";

const HEAD = ["Cavità", "Verso", "Funzione", "Colore", "Sezione"];

/**
 * A harness shaped like a T: two connectors on the left and right of a
 * junction, and a third hanging below it.
 *
 *   A ---400--- J ---600--- B
 *               |
 *              200
 *               |
 *               C
 */
function tHarness(rows: Record<string, string[][]> = {}): HarnessDoc {
  return normalizeDoc({
    nodes: [
      { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
      { id: "j", x: 100, y: 0, kind: "junction", name: "" },
      { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
      { id: "c", x: 100, y: 100, kind: "connector", name: "C" },
    ],
    segments: [
      { id: "s1", a: "a", b: "j", len: "400 mm" },
      { id: "s2", a: "j", b: "b", len: "600 mm" },
      { id: "s3", a: "j", b: "c", len: "200 mm" },
    ],
    tables: Object.entries(rows).map(([node, r]) => ({
      id: "t" + node,
      x: 0,
      y: 0,
      kind: "table",
      node,
      head: HEAD,
      rows: r,
    })),
  });
}

describe("length", () => {
  it("reads the spellings a drawing actually uses", () => {
    expect(parseLengthMm("600 mm")).toBe(600);
    expect(parseLengthMm("1,2 m")).toBe(1200);
    expect(parseLengthMm("1.2m")).toBe(1200);
    expect(parseLengthMm("12 ft")).toBeCloseTo(3657.6);
    expect(parseLengthMm("250")).toBe(250);
  });

  it("rejects anything that is not a measurement, quietly", () => {
    expect(parseLengthMm("da definire")).toBeNull();
    expect(parseLengthMm("")).toBeNull();
    expect(parseLengthMm(undefined)).toBeNull();
    expect(parseLengthMm("0 mm")).toBeNull();
    expect(parseLengthMm("-5 mm")).toBeNull();
  });

  it("writes millimetres below a metre and metres above it", () => {
    expect(formatLengthMm(600)).toBe("600 mm");
    expect(formatLengthMm(1500)).toBe("1.5 m");
    expect(formatLengthMm(0)).toBe("");
  });
});

describe("findPath", () => {
  it("finds the chain of branches between two connectors", () => {
    const doc = tHarness();
    expect(findPath(doc, "a", "b")).toEqual(["s1", "s2"]);
    expect(findPath(doc, "a", "c")).toEqual(["s1", "s3"]);
  });

  it("returns the path in order, from the start end", () => {
    const doc = tHarness();
    expect(findPath(doc, "b", "a")).toEqual(["s2", "s1"]);
  });

  it("is empty between a node and itself", () => {
    expect(findPath(tHarness(), "a", "a")).toEqual([]);
  });

  it("returns null when nothing joins the two", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "b", x: 50, y: 0, kind: "connector", name: "B" },
      ],
      segments: [],
    });
    expect(findPath(doc, "a", "b")).toBeNull();
  });
});

describe("pathLengthMm", () => {
  it("sums the branches on the way", () => {
    expect(pathLengthMm(tHarness(), ["s1", "s2"])).toBe(1000);
  });

  it("gives up entirely when one branch has no readable length", () => {
    const doc = tHarness();
    doc.segments[1]!.len = "da definire";
    // a partial sum would read as a cut length and produce scrap
    expect(pathLengthMm(doc, ["s1", "s2"])).toBeNull();
  });
});

describe("routeWires", () => {
  it("routes a wire through the junction and adds up its cut length", () => {
    const doc = tHarness({ a: [["1", "B.1", "Positivo", "rosso", "2.5"]] });
    const routes = routeWires(doc);
    expect(routes).toHaveLength(1);
    expect(routes[0]!.path).toEqual(["s1", "s2"]);
    expect(routes[0]!.lengthMm).toBe(1000);
    expect(routes[0]!.unreachable).toBe(false);
  });

  it("flags a wire between two stretches of harness that are not joined", () => {
    // B is moved onto a stretch of its own: both ends are drawn, and no chain
    // of branches runs between them, so the wire cannot be built
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "j", x: 100, y: 0, kind: "junction", name: "" },
        { id: "b", x: 400, y: 0, kind: "connector", name: "B" },
        { id: "d", x: 500, y: 0, kind: "connector", name: "D" },
      ],
      segments: [
        { id: "s1", a: "a", b: "j", len: "400 mm" },
        { id: "s4", a: "b", b: "d", len: "100 mm" },
      ],
      tables: [
        { id: "ta", x: 0, y: 0, kind: "table", node: "a", head: HEAD, rows: [["1", "B.1", "", "", ""]] },
      ],
    });
    const routes = routeWires(doc);
    expect(routes[0]!.unreachable).toBe(true);
    expect(routes[0]!.lengthMm).toBeNull();
  });

  it("stays quiet while the pin-outs are filled in and the branches are not drawn yet", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
      ],
      segments: [],
      tables: [
        { id: "ta", x: 0, y: 0, kind: "table", node: "a", head: HEAD, rows: [["1", "B.1", "", "", ""]] },
      ],
    });
    expect(routeWires(doc)[0]!.unreachable).toBe(false);
  });

  it("routes the spellings a real drawing uses for a destination", () => {
    // a ring terminal has no cavity, a feed carries an annotation, and a wire
    // reaching a ring through a splice ends, for its own cut length, at the splice
    const doc = tHarness({
      a: [
        ["1", "B", "Occhiello", "", ""],
        ["2", "C (FUS 15A)", "Alimentazione", "", ""],
        ["3", "C → B", "Tramite giunto", "", ""],
      ],
    });
    const routes = routeWires(doc);
    expect(routes.map((r) => r.lengthMm)).toEqual([1000, 600, 600]);
  });

  it("leaves a wire pointing at a connector that does not exist to the cross-reference rule", () => {
    const doc = tHarness({ a: [["1", "Z.9", "", "", ""]] });
    const routes = routeWires(doc);
    expect(routes[0]!.unreachable).toBe(false);
    expect(routes[0]!.path).toEqual([]);
  });

  it("does not route the same wire twice when both ends declare it", () => {
    const doc = tHarness({
      a: [["1", "B.1", "", "", ""]],
      b: [["1", "A.1", "", "", ""]],
    });
    expect(routeWires(doc)).toHaveLength(1);
  });
});

describe("segmentLoad", () => {
  it("counts how many wires run through each branch", () => {
    const doc = tHarness({
      a: [
        ["1", "B.1", "", "", ""],
        ["2", "B.2", "", "", ""],
        ["3", "C.1", "", "", ""],
      ],
    });
    const load = segmentLoad(routeWires(doc));
    expect(load.get("s1")).toBe(3); // every wire leaves A
    expect(load.get("s2")).toBe(2); // two carry on to B
    expect(load.get("s3")).toBe(1); // one turns off to C
  });
});

describe("manual routes", () => {
  const forward = (segmentId: string): RouteStep => ({ segmentId, direction: "forward" });
  const reverse = (segmentId: string): RouteStep => ({ segmentId, direction: "reverse" });
  const manualHarness = (): HarnessDoc => {
    const doc = tHarness({ a: [["1", "B.1", "Power", "red", "0.5"]] });
    syncWiringFromTables(doc);
    return doc;
  };

  it("derives ordered directions from the automatic path, including a reverse leg", () => {
    const doc = manualHarness();
    const wire = doc.wires![0]!;
    const s2 = doc.segments[1]!;
    [s2.a, s2.b] = [s2.b, s2.a];
    expect(automaticRouteSteps(doc, wire.id)).toEqual([forward("s1"), reverse("s2")]);
    expect(validateManualRoute(doc, wire, [forward("s1"), reverse("s2")])).toEqual({ path: ["s1", "s2"] });
  });

  it("uses the chosen path and counts a repeated pass in the length and branch load", () => {
    const doc = manualHarness();
    const wire = doc.wires![0]!;
    wire.manualRoute = [forward("s1"), forward("s3"), reverse("s3"), forward("s2")];
    const [route] = routeWires(doc);
    expect(route).toMatchObject({ path: ["s1", "s3", "s3", "s2"], lengthMm: 1400, unreachable: false });
    expect(route?.routeError).toBeUndefined();
    expect(segmentLoad([route!]).get("s3")).toBe(2);
    expect(automaticRouteSteps(doc, wire.id)).toEqual([forward("s1"), forward("s2")]);
  });

  it("does not substitute an automatic path when a manual branch is missing", () => {
    const doc = manualHarness();
    const wire = doc.wires![0]!;
    wire.manualRoute = [forward("s1"), forward("removed"), forward("s2")];
    expect(automaticRouteSteps(doc, wire.id)).toEqual([forward("s1"), forward("s2")]);
    expect(routeWires(doc)[0]).toMatchObject({
      path: [],
      lengthMm: null,
      routeError: "segment",
      unreachable: false,
    });
  });

  it("reports wrong starts, discontinuous steps and wrong ends", () => {
    const doc = manualHarness();
    const wire = doc.wires![0]!;
    expect(validateManualRoute(doc, wire, [reverse("s1"), forward("s2")]).error).toBe("continuity");
    expect(validateManualRoute(doc, wire, [forward("s1"), reverse("s3")]).error).toBe("continuity");
    expect(validateManualRoute(doc, wire, [forward("s1"), forward("s3")]).error).toBe("end");
    wire.manualRoute = [];
    expect(routeWires(doc)[0]?.routeError).toBe("end");
  });

  it("routes by the contact's stable node and rejects a contact that has no placed node", () => {
    const doc = manualHarness();
    const wire = doc.wires![0]!;
    wire.manualRoute = [forward("s1"), forward("s2")];
    const contact = doc.contacts?.find((contact) => contact.id === wire.from);
    contact!.owner = "Outdated connector display";
    expect(routeWires(doc)[0]?.path).toEqual(["s1", "s2"]);
    delete contact!.nodeId;
    expect(validateManualRoute(doc, wire, wire.manualRoute)).toEqual({ path: [], error: "endpoint" });
    expect(routeWires(doc)[0]?.routeError).toBe("endpoint");
    expect(automaticRouteSteps(doc, wire.id)).toBeNull();
  });

  it("keeps a valid manual route when a traversed segment length is unknown", () => {
    const doc = manualHarness();
    doc.wires![0]!.manualRoute = [forward("s1"), forward("s3"), reverse("s3"), forward("s2")];
    doc.segments[2]!.len = "";
    expect(routeWires(doc)[0]).toMatchObject({ path: ["s1", "s3", "s3", "s2"], lengthMm: null });
    expect(routeWires(doc)[0]?.routeError).toBeUndefined();
  });
});

describe("wireRowsWithLength", () => {
  it("puts the computed length on the row, and leaves it off when unknown", () => {
    const doc = tHarness({
      a: [
        ["1", "B.1", "", "", ""],
        ["2", "C.1", "", "", ""],
      ],
    });
    doc.segments.find((s) => s.id === "s3")!.len = "";
    const rows = wireRowsWithLength(doc);
    expect(rows[0]!.lengthMm).toBe(1000);
    expect(rows[1]!.lengthMm).toBeUndefined();
  });
});

describe("routing across a joint", () => {
  /**
   * Two harness halves that plug into each other:
   *
   *   A ---300--- X  ||  Y ---400--- B
   *
   * Nothing joins X to Y but the fact that they are mated.
   */
  const jointed = (mated: boolean, rows: Record<string, string[][]> = {}): HarnessDoc => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "x", x: 100, y: 0, kind: "connector", name: "X" },
        { id: "y", x: 200, y: 0, kind: "connector", name: "Y" },
        { id: "b", x: 300, y: 0, kind: "connector", name: "B" },
      ],
      segments: [
        { id: "sa", a: "a", b: "x", len: "300 mm" },
        { id: "sb", a: "y", b: "b", len: "400 mm" },
      ],
      tables: Object.entries(rows).map(([node, r]) => ({
        id: "t" + node,
        x: 0,
        y: 0,
        kind: "table",
        node,
        head: HEAD,
        rows: r,
      })),
    });
    if (mated) {
      doc.nodes.find((n) => n.id === "x")!.mate = "y";
      doc.nodes.find((n) => n.id === "y")!.mate = "x";
    }
    return normalizeDoc(doc);
  };

  it("finds no way across two halves that are merely near each other", () => {
    expect(findPath(jointed(false), "a", "b")).toBeNull();
  });

  it("goes through once they are mated, and the joint leaves no branch behind", () => {
    // the joint is not a branch, so it contributes no id: both sides, nothing between
    expect(findPath(jointed(true), "a", "b")).toEqual(["sa", "sb"]);
    expect(findPath(jointed(true), "b", "a")).toEqual(["sb", "sa"]);
  });

  it("stops calling a circuit through a joint unbuildable", () => {
    const rows = { a: [["1", "B.1", "massa", "nero", "1.5"]], b: [["1", "A.1", "massa", "verde", "1.5"]] };
    // the two mirrored rows are one wire, so one complaint and not two
    expect(routeWires(jointed(false, rows)).filter((r) => r.unreachable)).toHaveLength(1);
    expect(routeWires(jointed(true, rows)).filter((r) => r.unreachable)).toHaveLength(0);
  });

  it("gives no cut length across a joint, because there is no single wire to cut", () => {
    const rows = { a: [["1", "B.1", "massa", "nero", "1.5"]], b: [["1", "A.1", "massa", "nero", "1.5"]] };
    const routed = routeWires(jointed(true, rows));
    expect(routed[0]?.path).toEqual(["sa", "sb"]);
    // 300 + 400 would be the circuit, and the length of neither of its two wires
    expect(routed[0]?.lengthMm).toBeNull();
  });

  it("does not offer an automatic path across a mated gap as a manual route", () => {
    const rows = { a: [["1", "B.1", "massa", "nero", "1.5"]] };
    const doc = jointed(true, rows);
    syncWiringFromTables(doc);
    expect(routeWires(doc)[0]).toMatchObject({ path: ["sa", "sb"], jointed: true, lengthMm: null });
    expect(automaticRouteSteps(doc, doc.wires![0]!.id)).toBeNull();
  });

  it("still adds up a route that stays on one side", () => {
    const rows = { a: [["1", "X.1", "massa", "nero", "1.5"]], x: [["1", "A.1", "massa", "nero", "1.5"]] };
    expect(routeWires(jointed(true, rows))[0]?.lengthMm).toBe(300);
  });

  it("walks the nodes across the joint, naming both halves of it", () => {
    const doc = jointed(true);
    expect(pathNodes(doc, "a", ["sa", "sb"])).toEqual(["a", "x", "y", "b"]);
  });
});
