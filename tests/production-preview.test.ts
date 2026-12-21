import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProductionTable } from "@/core/production-types";
import type { Translate } from "@/i18n";
import { tablePreview } from "@/ui/production";

class TableElement {
  textContent = "";
  rowSpan = 1;
  colSpan = 1;
  children: TableElement[] = [];

  constructor(readonly localName: string) {}

  setAttribute(): void {}

  append(child: TableElement): void {
    this.children.push(child);
  }

  private insert(name: string): TableElement {
    const child = new TableElement(name);
    this.append(child);
    return child;
  }

  createTHead(): TableElement {
    return this.insert("thead");
  }

  createTBody(): TableElement {
    return this.insert("tbody");
  }

  insertRow(): TableElement {
    return this.insert("tr");
  }

  insertCell(): TableElement {
    return this.insert("td");
  }
}

const t: Translate = (key) => key;

const grouped: ProductionTable = {
  id: "shared",
  title: "Shared terminations",
  columns: [
    { id: "wire", label: "Wire" },
    { id: "terminal", label: "Terminal" },
    { id: "strip", label: "Strip length" },
    { id: "tool", label: "Tool" },
  ],
  rows: [
    ["W01", "Ring", 4, "Crimper"],
    ["W21", "Ring", 5, "Crimper"],
    ["W27", "Ring", 6, "Crimper"],
    ["W28", "Ring", 7, "Crimper"],
    ["W07", "Ring", 8, "Crimper"],
  ],
  sharedTerminalGroups: [
    { startRow: 0, rowCount: 2, columns: [1, 3], label: "E28 · W01 + W21" },
    { startRow: 2, rowCount: 2, columns: [1, 3], label: "E32 · W27 + W28" },
  ],
  sharedTerminalColumnLabel: "Shared terminal",
};

function render(table: ProductionTable, query = "") {
  vi.stubGlobal("document", { createElement: (name: string) => new TableElement(name) });
  const region = tablePreview(table, query, t, "en") as unknown as TableElement;
  const [head, body] = region.children[0]!.children;
  return {
    headings: head!.children[0]!.children.map(({ textContent }) => textContent),
    rows: body!.children.map((row) => row.children.map(({ textContent, rowSpan }) => [textContent, rowSpan])),
  };
}

describe("production report table preview", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses physical group boundaries for actual row spans while retaining individual wire cells", () => {
    const before = structuredClone(grouped);
    expect(render(grouped)).toEqual({
      headings: ["Wire", "Terminal", "Strip length", "Tool"],
      rows: [
        [
          ["W01", 1],
          ["Ring", 2],
          ["4", 1],
          ["Crimper", 2],
        ],
        [
          ["W21", 1],
          ["5", 1],
        ],
        [
          ["W27", 1],
          ["Ring", 2],
          ["6", 1],
          ["Crimper", 2],
        ],
        [
          ["W28", 1],
          ["7", 1],
        ],
        [
          ["W07", 1],
          ["Ring", 1],
          ["8", 1],
          ["Crimper", 1],
        ],
      ],
    });
    expect(grouped).toEqual(before);
  });

  it("shows all common fields for a filtered member even when the group's first row is hidden", () => {
    expect(render(grouped, "w21").rows).toEqual([
      [
        ["W21", 1],
        ["Ring", 1],
        ["5", 1],
        ["Crimper", 1],
      ],
    ]);
    expect(render(grouped, "not found").rows).toEqual([[["production.preview.noMatches", 1]]]);
  });

  it("does not merge legacy rows with equal values when no group metadata is present", () => {
    const legacy = { ...grouped, sharedTerminalGroups: undefined, sharedTerminalColumnLabel: undefined };
    expect(render(legacy).rows).toEqual(
      grouped.rows.map((row) => row.map((value) => [String(value ?? ""), 1])),
    );
  });
});
