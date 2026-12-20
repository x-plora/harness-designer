import { DOMParser as XmlParser } from "@xmldom/xmldom";
import { afterEach, expect, it, vi } from "vitest";
import type { ConnectorProjection, ConnectorTypeDefinition } from "@/core/types";
import { t } from "@/i18n";
import { drawConnectorProjections } from "@/render/connector-projections";
import { componentSnapshot, setLibraryComponents } from "@/core/component-library";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import { builtInConnectorTypes } from "@/core/connector-types";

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

it("uses the original bundled SVG for an alias only while its preserved geometry matches", () => {
  vi.stubGlobal("document", {
    createElementNS: (_namespace: string, tag: string) => new ElementStub(tag),
    createElement: () => ({ getContext: () => null }),
  });
  const parsed: string[] = [];
  vi.stubGlobal(
    "DOMParser",
    class {
      parseFromString(source: string) {
        parsed.push(source);
        return new XmlParser().parseFromString(source, "image/svg+xml");
      }
    },
  );
  const original = builtInConnectorTypes.find(({ id }) => id === "delphi-15300027")!;
  const alias = { ...structuredClone(original), id: "migrated-alias", name: "Migrated alias" };
  const options = {
    components: [{ id: alias.id, type: "connector", properties: { sourceConnectorId: original.id } }],
  };
  const root = new ElementStub("svg");
  const group = drawConnectorProjections(
    root as unknown as SVGElement,
    alias,
    t,
    options,
  ) as unknown as ElementStub;
  expect(parsed).toHaveLength(2);
  expect(parsed.every((source) => source.includes("<svg"))).toBe(true);
  const views = group.children.filter((child) => child.attributes.has("data-connector-view"));
  expect(views.every((view) => view.children.some(({ localName }) => localName === "svg"))).toBe(true);
  alias.wireSide.contacts[0]!.x += 1;
  const changed = drawConnectorProjections(
    root as unknown as SVGElement,
    alias,
    t,
    options,
  ) as unknown as ElementStub;
  const fallback = changed.children.filter((child) => child.attributes.has("data-connector-view"));
  expect(fallback.every((view) => view.children.some(({ localName }) => localName === "polyline"))).toBe(
    true,
  );
  expect(fallback.every((view) => view.children.every(({ localName }) => localName !== "svg"))).toBe(true);
});

it("does not replace assigned simplified projections when a compatible library arrives", async () => {
  vi.stubGlobal("document", {
    createElementNS: (_namespace: string, tag: string) => new ElementStub(tag),
    createElement: () => ({ getContext: () => null }),
  });
  vi.stubGlobal("DOMParser", XmlParser);
  const original = builtInConnectorTypes.find(({ id }) => id === "delphi-15300027")!;
  const current = componentSnapshot(original.id)!;
  const { components } = await readLibrarySource(
    fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
  );
  // The drawing was opened without the library; its existing geometry survived without SVGs.
  const saved = structuredClone(current);
  delete saved.artwork;
  const draw = (component: typeof saved) => {
    const root = new ElementStub("svg");
    const group = drawConnectorProjections(root as unknown as SVGElement, original, t, {
      components: [component],
      componentAssignments: true,
    }) as unknown as ElementStub;
    return group.children
      .filter((child) => child.attributes.has("data-connector-view"))
      .map((view) => view.children.map(({ localName }) => localName));
  };
  try {
    setLibraryComponents([]);
    const before = draw(saved);
    expect(before.every((elements) => elements.includes("polyline") && !elements.includes("svg"))).toBe(true);
    setLibraryComponents(components);
    expect(draw(saved)).toEqual(before);
    // The chooser can render the newly available version when explicitly selected.
    expect(draw(current).every((elements) => elements.includes("svg"))).toBe(true);
  } finally {
    setLibraryComponents(components);
  }
});

it("uses the side view caption only for matching relay socket geometry", () => {
  vi.stubGlobal("document", {
    createElementNS: (_namespace: string, tag: string) => new ElementStub(tag),
    createElement: () => ({ getContext: () => null }),
  });
  vi.stubGlobal("DOMParser", XmlParser);
  const relay = builtInConnectorTypes.find(({ id }) => id === "f57-830-065")!;
  const snapshot = componentSnapshot(relay.id)!;
  const caption = (type: ConnectorTypeDefinition) => {
    const root = new ElementStub("svg");
    const group = drawConnectorProjections(root as unknown as SVGElement, type, t, {
      components: [snapshot],
      componentAssignments: true,
    }) as unknown as ElementStub;
    return group.children.find((child) => child.attributes.get("data-connector-view") === "top")?.children[0]
      ?.textContent;
  };
  expect(caption(relay)).toBe(t("schematic.connector.sideView"));
  const modified = structuredClone(relay);
  modified.topSide!.outlines[0]![0]!.x += 1;
  expect(caption(modified)).toBe(t("schematic.connector.topSide"));
});
