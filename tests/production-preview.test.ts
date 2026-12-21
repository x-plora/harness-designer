import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProductionTable } from "@/core/production-types";
import type { Translate } from "@/i18n";
import { tablePreview } from "@/ui/production";

class TableElement {
  private text = "";
  className = "";
  style = { backgroundColor: "" };
  rowSpan = 1;
  colSpan = 1;
  children: TableElement[] = [];

  constructor(readonly localName: string) {}

  setAttribute(): void {}

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }

  append(...children: TableElement[]): void {
    this.children.push(...children);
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

function renderTable(table: ProductionTable, query = "") {
  vi.stubGlobal("document", { createElement: (name: string) => new TableElement(name) });
  const region = tablePreview(table, query, t, "en") as unknown as TableElement;
  const [head, body] = region.children[0]!.children;
  return { head: head!, body: body! };
}

function render(table: ProductionTable, query = "") {
  const { head, body } = renderTable(table, query);
  return {
    headings: head.children[0]!.children.map(({ textContent }) => textContent),
    rows: body.children.map((row) => row.children.map(({ textContent, rowSpan }) => [textContent, rowSpan])),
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

  it("uses the source row to keep each conductor's swatch above its original code after filtering or merging", () => {
    const table: ProductionTable = {
      id: "assembly",
      title: "C4",
      columns: [
        { id: "cavity", label: "Cavity" },
        { id: "wireLabel", label: "Wire" },
        { id: "color", label: "Colour" },
      ],
      rows: [
        ["1", "S1", "BN"],
        ["1", "S2", "BK/BU"],
        ["2", "S3", "black/white/red/green"],
        ["3", "S4", "unknown"],
        ["4", "S5", ""],
      ],
      colorSwatches: [
        ["#99603e"],
        ["#000000", "#3383ce"],
        ["#000000", "#ffffff", "#ff0000", "#00ff00"],
        null,
        null,
      ],
      sharedTerminalGroups: [{ startRow: 0, rowCount: 2, columns: [0], label: "C4 · 1" }],
    };
    const before = structuredClone(table);
    const { body } = renderTable(table);
    expect(body.children[0]?.children[0]?.rowSpan).toBe(2);
    expect(body.children[1]?.children).toHaveLength(2);
    function expectColour(cell: TableElement, code: string, bands: readonly string[]): void {
      const [swatch, label] = cell.children;
      expect(swatch?.className).toContain("production-preview__swatch");
      expect(swatch?.children.map(({ style }) => style.backgroundColor)).toEqual(bands);
      expect(label?.textContent).toBe(code);
      expect(cell.textContent).toBe(code);
    }
    expectColour(body.children[0]!.children[2]!, "BN", table.colorSwatches![0]!);
    expectColour(body.children[1]!.children[1]!, "BK/BU", table.colorSwatches![1]!);
    expectColour(body.children[2]!.children[2]!, "black/white/red/green", table.colorSwatches![2]!);
    for (const [row, code] of [
      [3, "unknown"],
      [4, ""],
    ] as const) {
      expect(body.children[row]?.children[2]?.children).toEqual([]);
      expect(body.children[row]?.children[2]?.textContent).toBe(code);
    }
    const filtered = renderTable(table, "bk/bu").body.children[0]!;
    expect(filtered.children[0]?.rowSpan).toBe(1);
    expectColour(filtered.children[2]!, "BK/BU", table.colorSwatches![1]!);
    expect(table).toEqual(before);
  });

  it("leaves other reports and malformed colour metadata as plain text", () => {
    const table: ProductionTable = {
      id: "crimp",
      title: "Crimp",
      columns: [{ id: "color", label: "Colour" }],
      rows: [["red"]],
    };
    const cell = renderTable(table).body.children[0]!.children[0]!;
    expect(cell.children).toEqual([]);
    expect(cell.textContent).toBe("red");
    const invalid = { ...table, colorSwatches: [["#ff0000", "url(unsafe)"]] };
    const fallback = renderTable(invalid).body.children[0]!.children[0]!;
    expect(fallback.children).toEqual([]);
    expect(fallback.textContent).toBe("red");
  });
});
