import { describe, expect, it } from "vitest";
import { connectorTypeChoices } from "@/core/connector-types";
import { emptyDoc } from "@/core/doc";
import type { Table } from "@/core/types";
import { reportViewport } from "@/render/renderer";
import { cellRect, ROW_H, tableRowsBounds } from "@/render/tables";

describe("validation report navigation geometry", () => {
  it("centres within the unobscured board without changing zoom when the target fits", () => {
    const area = { x: 0, y: 0, w: 1000, h: 700 };
    const panel = { x: 600, y: 50, w: 400, h: 500 };
    const target = { x: 0, y: 0, w: 300, h: 17 };
    expect(reportViewport(area, panel, target, 1)).toEqual({
      area: { x: 0, y: 0, w: 600, h: 700 },
      zoom: 1,
      target,
    });
  });

  it("centres an actual flagged row if the union cannot fit, keeping normal unions intact", () => {
    const area = { x: 0, y: 0, w: 800, h: 600 };
    const panel = { x: 400, y: 0, w: 400, h: 500 };
    const first = { x: 0, y: 300, w: 200, h: ROW_H };
    const distant = { ...first, h: 1000 * ROW_H };
    const nearby = { ...first, h: 3 * ROW_H };
    expect(reportViewport(area, panel, distant, 1, first).target).toEqual(first);
    expect(reportViewport(area, panel, nearby, 1, first).target).toEqual(nearby);
  });

  it("uses body rows below connector and protection headers, excluding stale indices", () => {
    const type = connectorTypeChoices(emptyDoc())[0]!;
    const table: Table = {
      id: "table",
      x: 80,
      y: 50,
      kind: "table",
      title: "C1",
      head: ["PIN", "To"],
      rows: [
        ["A", ""],
        ["B", ""],
        ["A", ""],
      ],
    };
    const protection = { w: 250, h: 220, items: [] };
    const first = cellRect(table, 0, 0, type, protection)!;
    const last = cellRect(table, 2, 1, type, protection)!;
    expect(tableRowsBounds(table, [0, 2], type, protection)).toEqual({
      x: table.x,
      y: first.y,
      w: last.x + last.w - table.x,
      h: 3 * ROW_H,
    });
    expect(tableRowsBounds(table, [0, 3], type, protection)).toBeNull();
  });
});
