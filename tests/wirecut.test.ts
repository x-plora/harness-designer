import { describe, expect, it } from "vitest";
import { emptyDoc } from "@/core/doc";
import { routeWires } from "@/core/routing";
import type { HarnessDoc } from "@/core/types";
import { approveWireCut, getWireCut, getWireCuts } from "@/core/wire-cut";

function harness(): HarnessDoc {
  return {
    ...emptyDoc(),
    nodes: [
      { id: "a", name: "A", kind: "connector", x: 0, y: 0, style: "", refs: "" },
      { id: "b", name: "", kind: "junction", x: 1, y: 0, style: "", refs: "" },
      { id: "c", name: "", kind: "junction", x: 2, y: 0, style: "", refs: "" },
      { id: "d", name: "D", kind: "connector", x: 3, y: 0, style: "", refs: "" },
    ],
    segments: [
      { id: "ab", a: "a", b: "b", len: "200 mm", lengthSource: "measured", refs: "" },
      { id: "bc", a: "b", b: "c", len: "30 cm", lengthSource: "measured", refs: "" },
      { id: "cd", a: "c", b: "d", len: "0.1 m", lengthSource: "measured", refs: "" },
    ],
    contacts: [
      { id: "a1", owner: "A", cavity: "1", nodeId: "a" },
      { id: "a2", owner: "A", cavity: "2", nodeId: "a" },
      { id: "d1", owner: "D", cavity: "1", nodeId: "d" },
    ],
    wires: [
      {
        id: "wire-1",
        from: "a1",
        to: "d1",
        color: "red",
        label: "W1",
        section: "0.5",
        func: "",
        cutSettings: { startMm: 15, endMm: 25, extraMm: 10 },
      },
    ],
  };
}

const cutFor = (doc: HarnessDoc) => getWireCut(doc, routeWires(doc)[0]!);

describe("wire cut lengths", () => {
  it("adds the measured segments and all allowances, rounding only the cut length", () => {
    const doc = harness();
    expect(cutFor(doc)).toMatchObject({
      routeLengthMm: 600,
      cutLengthMm: 650,
      status: "draft",
      canApprove: true,
      missing: [],
    });
    expect(getWireCuts(doc).get("wire-1")).toEqual(cutFor(doc));
    doc.wires![0]!.cutSettings!.roundUpMm = 40;
    expect(cutFor(doc)).toMatchObject({ routeLengthMm: 600, cutLengthMm: 680 });
    doc.wires![0]!.cutSettings!.roundUpMm = 50;
    expect(cutFor(doc).cutLengthMm).toBe(650);
  });

  it("counts repeated directed passes and lists an unknown segment once", () => {
    const doc = harness();
    doc.wires![0]!.manualRoute = [
      { segmentId: "ab", direction: "forward" },
      { segmentId: "bc", direction: "forward" },
      { segmentId: "bc", direction: "reverse" },
      { segmentId: "bc", direction: "forward" },
      { segmentId: "cd", direction: "forward" },
    ];
    expect(cutFor(doc)).toMatchObject({ routeLengthMm: 1200, cutLengthMm: 1250, canApprove: true });

    doc.segments[1]!.len = "";
    expect(cutFor(doc)).toEqual({
      routeLengthMm: null,
      cutLengthMm: null,
      status: "unknown",
      missing: ["bc"],
      canApprove: false,
    });
    expect(approveWireCut(doc, "wire-1")).toBe(false);
    expect(doc.wires![0]!.cutApproval).toBeUndefined();
  });

  it("shows estimates and unclassified measurements as unapproved calculations", () => {
    const doc = harness();
    doc.segments[0]!.lengthSource = "estimated";
    expect(cutFor(doc)).toMatchObject({ cutLengthMm: 650, status: "estimated", canApprove: false });
    expect(approveWireCut(doc, "wire-1")).toBe(false);

    delete doc.segments[0]!.lengthSource;
    expect(cutFor(doc)).toMatchObject({ cutLengthMm: 650, status: "draft", canApprove: false });
    expect(approveWireCut(doc, "wire-1")).toBe(false);
  });

  it("preserves a stale approval when measurement, end, allowance, or route changes", () => {
    const doc = harness();
    expect(approveWireCut(doc, "wire-1")).toBe(true);
    expect(approveWireCut(doc, "wire-1")).toBe(false);
    expect(cutFor(doc)).toMatchObject({
      approvedLengthMm: 650,
      status: "approved",
      canApprove: false,
    });

    doc.segments[0]!.len = "0.2 m";
    expect(cutFor(doc).status).toBe("approved");
    doc.segments[0]!.len = "225 mm";
    expect(cutFor(doc)).toMatchObject({
      approvedLengthMm: 650,
      cutLengthMm: 675,
      status: "stale",
      canApprove: true,
    });
    doc.segments[0]!.lengthSource = "estimated";
    expect(cutFor(doc)).toMatchObject({ approvedLengthMm: 650, status: "stale", canApprove: false });
    doc.segments[0]!.len = "";
    expect(cutFor(doc)).toMatchObject({ approvedLengthMm: 650, cutLengthMm: null, status: "stale" });

    doc.segments[0]!.len = "200 mm";
    doc.segments[0]!.lengthSource = "measured";
    doc.wires![0]!.cutSettings!.startMm = 20;
    doc.wires![0]!.cutSettings!.endMm = 20;
    expect(cutFor(doc)).toMatchObject({ cutLengthMm: 650, status: "stale" });
    doc.wires![0]!.cutSettings!.startMm = 15;
    doc.wires![0]!.cutSettings!.endMm = 25;

    doc.wires![0]!.from = "a2";
    expect(cutFor(doc)).toMatchObject({ cutLengthMm: 650, status: "stale" });
    doc.wires![0]!.from = "a1";
    doc.wires![0]!.manualRoute = [
      { segmentId: "ab", direction: "forward" },
      { segmentId: "bc", direction: "forward" },
      { segmentId: "cd", direction: "forward" },
    ];
    expect(cutFor(doc)).toMatchObject({ cutLengthMm: 650, status: "stale" });
    expect(approveWireCut(doc, "wire-1")).toBe(true);
    expect(cutFor(doc).status).toBe("approved");
  });

  it("gives neither a route length nor a cut to invalid paths and represented joints", () => {
    const doc = harness();
    doc.wires![0]!.manualRoute = [{ segmentId: "ab", direction: "reverse" }];
    expect(cutFor(doc)).toMatchObject({
      routeLengthMm: null,
      cutLengthMm: null,
      status: "invalid-route",
      canApprove: false,
    });
    expect(approveWireCut(doc, "wire-1")).toBe(false);

    delete doc.wires![0]!.manualRoute;
    const route = routeWires(doc)[0]!;
    expect(getWireCut(doc, { ...route, jointed: true })).toMatchObject({
      routeLengthMm: null,
      cutLengthMm: null,
      status: "invalid-route",
      canApprove: false,
    });
  });

  it("rejects invalid allowances and keeps decimal rounding from adding a full step", () => {
    const doc = harness();
    doc.wires![0]!.cutSettings!.extraMm = -1;
    expect(cutFor(doc)).toMatchObject({ routeLengthMm: 600, cutLengthMm: null, canApprove: false });

    for (const segment of doc.segments) segment.len = "0.1 mm";
    doc.wires![0]!.cutSettings = { startMm: 0, endMm: 0, extraMm: 0, roundUpMm: 0.1 };
    expect(cutFor(doc).cutLengthMm).toBeCloseTo(0.3);
    doc.wires![0]!.cutSettings.roundUpMm = 0;
    expect(cutFor(doc)).toMatchObject({ cutLengthMm: null, canApprove: false });
  });
});
