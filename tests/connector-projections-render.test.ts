import { afterEach, expect, it, vi } from "vitest";
import type { ConnectorProjection, ConnectorTypeDefinition } from "@/core/types";
import { t } from "@/i18n";
import { drawConnectorProjections } from "@/render/connector-projections";

class ElementStub {
  readonly attributes = new Map<string, string>();
  readonly children: ElementStub[] = [];
  textContent = "";

  constructor(readonly localName: string) {}

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  appendChild(child: ElementStub): void {
    this.children.push(child);
  }
}

afterEach(() => vi.unstubAllGlobals());

it("keeps the outline of each custom connector projection inside the common image viewport", () => {
  vi.stubGlobal("document", {
    createElementNS: (_namespace: string, tag: string) => new ElementStub(tag),
    createElement: () => ({ getContext: () => null }),
  });
  const projection: ConnectorProjection = {
    outlines: [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
    ],
    contacts: [],
  };
  const type: ConnectorTypeDefinition = {
    id: "custom-edge-outline",
    name: "Custom housing",
    manufacturer: "Custom",
    series: "Custom",
    partNumber: "Custom",
    pins: [],
    wireSide: projection,
    latchSide: projection,
    topSide: projection,
  };
  const root = new ElementStub("svg");
  const group = drawConnectorProjections(root as unknown as SVGElement, type, t) as unknown as ElementStub;
  const views = group.children.filter((child) => child.attributes.has("data-connector-view"));
  expect(views.map((view) => view.attributes.get("transform"))).toEqual([
    "translate(8,0)",
    "translate(134,0)",
    "translate(260,0)",
  ]);
  for (const view of views) {
    const outline = view.children.find((child) => child.localName === "polyline")!;
    expect(outline.attributes.get("points")).toBe("11,25 103,25 103,117 11,117");
  }
});
