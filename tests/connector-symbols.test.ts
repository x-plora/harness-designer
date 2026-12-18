import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeDoc } from "@/core/doc";
import { getLocale, setLocale, t } from "@/i18n";
import { connectorSymbol, symbolsWithRole } from "@/render/connectors";

class ElementStub {
  readonly attributes = new Map<string, string>();
  readonly children: ElementStub[] = [];

  constructor(readonly localName: string) {}

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  appendChild(child: ElementStub): void {
    this.children.push(child);
  }
}

describe("built-in DIN housing symbol", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("remains drawable after reading and reopening a drawing with a legacy round housing", () => {
    const doc = normalizeDoc({
      nodes: [{ id: "n1", x: 0, y: 0, kind: "connector", name: "C1", style: "round" }],
      tables: [
        {
          id: "h1",
          kind: "housings",
          x: 0,
          y: 0,
          rows: [["DIN", "5", "", "", "", "", "", "", ""]],
          symbols: { DIN: "round" },
        },
        {
          id: "t1",
          node: "n1",
          kind: "table",
          x: 0,
          y: 0,
          title: "C1",
          housing: "DIN",
          head: ["Cavity", "Dest", "PIN"],
          rows: [["1", "", ""]],
        },
      ],
    });
    expect(doc.nodes[0]?.style).toBe("round");
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(reopened.nodes[0]?.style).toBe("round");

    const symbol = connectorSymbol(reopened.nodes[0]!.style)!;
    expect(symbol).toMatchObject({ id: "round", role: "housing", labelKey: "style.round", tip: 38 });
    expect(symbolsWithRole("housing")).toContain(symbol);

    vi.stubGlobal("document", {
      createElementNS: (_namespace: string, tag: string) => new ElementStub(tag),
    });
    const group = new ElementStub("g");
    symbol.draw(group as unknown as SVGGElement);
    const circles = group.children.filter(({ localName }) => localName === "circle");
    const lines = group.children.filter(({ localName }) => localName === "line");
    const keys = group.children.filter(({ localName }) => localName === "rect");
    expect(group.children).toHaveLength(21);
    expect(lines).toHaveLength(13);
    expect(Object.fromEntries(lines[0]!.attributes)).toEqual({
      x1: "-12",
      y1: "0",
      x2: "2",
      y2: "0",
      stroke: "#8f9aa8",
      "stroke-width": "4",
    });
    expect(circles.map((circle) => circle.attributes.get("r"))).toEqual([
      "14",
      "9.5",
      "1.9",
      "1.9",
      "1.9",
      "1.9",
      "1.9",
    ]);
    expect(circles[0]!.attributes.get("cx")).toBe("-24");
    expect(keys).toHaveLength(1);
    expect(keys[0]!.attributes.get("y")).toBe("-9.5");
    expect(keys[0]!.attributes.get("width")).toBe("3.2");
  });

  it("has a localized name in every built-in language", () => {
    const previous = getLocale();
    const symbol = connectorSymbol("round")!;
    try {
      const translations = {
        it: "Connettore tondo (DIN)",
        en: "Round connector (DIN)",
        ru: "Круглый разъём (DIN)",
      };
      for (const [locale, message] of Object.entries(translations)) {
        setLocale(locale);
        expect(t(symbol.labelKey)).toBe(message);
      }
    } finally {
      setLocale(previous);
    }
  });
});
