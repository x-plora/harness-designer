import { afterEach, describe, expect, it, vi } from "vitest";
import { DOMParser as XmlParser } from "@xmldom/xmldom";
import {
  componentArtwork,
  choiceArtwork,
  inlineComponentArtwork,
  safeComponentArtwork,
} from "@/render/component-artwork";

import { componentSnapshot, setLibraryComponents } from "@/core/component-library";
import { emptyDoc } from "@/core/doc";
import { libraryComponentChoices } from "@/core/document-components";
import { connectorEndProtectionPreview } from "@/render/connector-end-protection";
import { componentChoiceVersionLabels } from "@/ui/component-choice";
import { t } from "@/i18n";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
<defs><linearGradient id="shade"><stop offset="0" stop-color="black"/><stop offset="1" stop-color="white"/></linearGradient>
<rect id="part" width="10" height="10" fill="url(#shade)" class="toolbar"/></defs>
<use xlink:href="#part" style="stroke:url('#shade')"/></svg>`;

afterEach(() => vi.unstubAllGlobals());

describe("safe component artwork", () => {
  it("keeps SVG fragment references local to each inline instance", () => {
    vi.stubGlobal("DOMParser", XmlParser);
    const first = inlineComponentArtwork(svg)!;
    const second = inlineComponentArtwork(svg)!;
    for (const artwork of [first, second]) {
      const gradient = artwork.getElementsByTagName("linearGradient")[0]!;
      const part = artwork.getElementsByTagName("rect")[0]!;
      const use = artwork.getElementsByTagName("use")[0]!;
      expect(part.getAttribute("fill")).toBe(`url(#${gradient.getAttribute("id")})`);
      expect(part.hasAttribute("class")).toBe(false);
      expect(use.getAttribute("xlink:href")).toBe(`#${part.getAttribute("id")}`);
      expect(use.getAttribute("style")).toBe(`stroke:url(#${gradient.getAttribute("id")})`);
    }
    expect(first.getElementsByTagName("rect")[0]!.getAttribute("id")).not.toBe(
      second.getElementsByTagName("rect")[0]!.getAttribute("id"),
    );
  });

  it("does not render active content or remote references from a document", () => {
    const active = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const external =
      '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://example.org/a.svg#part"/></svg>';
    expect(safeComponentArtwork(active)).toBeUndefined();
    expect(safeComponentArtwork(external)).toBeUndefined();
    expect(
      componentArtwork("G155", "side", { id: "G155", type: "terminal", artwork: { side: active } }),
    ).toBeUndefined();
  });

  it("renders separate saved and current part previews, even after the library is removed", async () => {
    const source = fileURLToPath(new URL("../libs/x-components/", import.meta.url));
    const { components } = await readLibrarySource(source);
    const saved = componentSnapshot("G155")!;
    const doc = emptyDoc();
    doc.components = [saved];
    const currentEntry = structuredClone(components.find(({ descriptor }) => descriptor.id === saved.id)!);
    currentEntry.artwork.side = svg;
    try {
      setLibraryComponents([currentEntry]);
      const current = libraryComponentChoices(doc).find(
        ({ sourceComponentId }) => sourceComponentId === saved.id,
      )!;
      expect(current.id).not.toBe(saved.id);
      expect(choiceArtwork(doc, saved.id, "terminal", "side")).toBe(saved.artwork!.side);
      expect(choiceArtwork(doc, current.id, "terminal", "side")).toBe(svg);
      const label = componentChoiceVersionLabels(doc, t);
      expect(label(saved.id, "terminal", "G155")).toContain(
        t("library.choice.savedVersion", { id: saved.id }),
      );
      expect(label(current.id, "terminal", "G155")).toContain(t("library.choice.currentVersion"));
      const oldPreview = connectorEndProtectionPreview(saved.id, doc, "terminal");
      expect(oldPreview).toBeDefined();
      expect(connectorEndProtectionPreview(current.id, doc, "terminal")).not.toEqual(oldPreview);
      setLibraryComponents([]);
      expect(connectorEndProtectionPreview(saved.id, doc, "terminal")).toEqual(oldPreview);
      expect(connectorEndProtectionPreview(current.id, doc, "terminal")).toBeUndefined();
    } finally {
      setLibraryComponents(components);
    }
  });

  it("does not replace a missing saved view with the current library artwork", () => {
    expect(componentArtwork("G155", "side")).toBeDefined();
    expect(componentArtwork("G155", "side", { id: "G155", type: "terminal", artwork: {} })).toBeUndefined();
  });
});
