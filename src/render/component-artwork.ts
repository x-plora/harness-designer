import { componentSvg, type LibraryComponentType } from "@/core/component-library";
import { canUseLibraryArtwork, findComponentChoice } from "@/core/document-components";
import type { HarnessDoc, DocumentComponent } from "@/core/types";
import { assertSafeComponentSvg, assertSafeSvgDocument } from "../../shared/component-svg.mjs";

// Component artwork from a drawing is untrusted even when it has previously been saved.
const checkedArtwork = new Map<string, boolean>();
const artworkTemplates = new Map<string, Element>();
let artworkId = 0;

function remember<T>(cache: Map<string, T>, source: string, value: T): T {
  if (source.length <= 64 * 1024) {
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(source, value);
  }
  return value;
}

export function safeComponentArtwork(source: unknown): string | undefined {
  if (typeof source !== "string") return undefined;
  const checked = checkedArtwork.get(source);
  if (checked !== undefined) return checked ? source : undefined;
  try {
    assertSafeComponentSvg(source);
    remember(checkedArtwork, source, true);
    return source;
  } catch {
    remember(checkedArtwork, source, false);
    return undefined;
  }
}

/** Read the saved snapshot before looking up a compatible library entry. */
export function componentArtwork(
  id: string,
  role: string,
  component?: DocumentComponent,
  allowLibraryFallback = true,
): string | undefined {
  if (!component) return allowLibraryFallback ? safeComponentArtwork(componentSvg(id, role)) : undefined;
  if (component.artwork !== undefined) return safeComponentArtwork(component.artwork?.[role]);
  if (!allowLibraryFallback) return undefined;
  const alias = (component.properties as Record<string, unknown> | undefined)?.sourceConnectorId;
  const sourceId = component.sourceComponentId ?? (typeof alias === "string" ? alias : component.id);
  if (!canUseLibraryArtwork(component, sourceId)) return undefined;
  return safeComponentArtwork(componentSvg(sourceId, role));
}

/** Works for existing assignments and the local IDs of current catalogue choices. */
export function choiceArtwork(
  doc: HarnessDoc,
  id: string,
  type: LibraryComponentType,
  role: string,
): string | undefined {
  const choice = findComponentChoice(doc, id, type);
  return choice && componentArtwork(id, role, choice, doc.componentAssignments !== true);
}

export function artworkUrl(source: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
}

interface StandaloneArtworkScope {
  parse(source: string): Document;
  prefix: string;
}

/** Clone a verified SVG and scope its IDs and fragment references to this drawing instance.
 * Standalone images supply their own parser and deterministic prefix. */
export function inlineComponentArtwork(source: string, scope?: StandaloneArtworkScope): Element | undefined {
  if (!safeComponentArtwork(source)) return undefined;
  let template = scope ? undefined : artworkTemplates.get(source);
  if (!template) {
    const parsed = scope ? scope.parse(source) : new DOMParser().parseFromString(source, "image/svg+xml");
    try {
      assertSafeSvgDocument(parsed);
    } catch {
      return undefined;
    }
    template = scope ? parsed.documentElement : remember(artworkTemplates, source, parsed.documentElement);
  }
  const image = template.cloneNode(true) as Element;
  const elements = [image, ...Array.from(image.getElementsByTagName("*"))];
  const ids = new Map<string, string>();
  const prefix = scope?.prefix ?? `component-artwork-${++artworkId}-`;
  for (const element of elements) {
    const id = element.getAttribute("id");
    if (id) {
      ids.set(id, `${prefix}${id}`);
      element.setAttribute("id", `${prefix}${id}`);
    }
    // Incoming stylesheets are forbidden; classes must not pick up editor CSS.
    element.removeAttribute("class");
  }
  for (const element of elements) {
    for (const attribute of Array.from(element.attributes)) {
      let value = attribute.value;
      if (attribute.localName === "href" && value.startsWith("#")) {
        value = `#${ids.get(value.slice(1))!}`;
      } else if (attribute.localName === "aria-labelledby" || attribute.localName === "aria-describedby") {
        value = value
          .split(/\s+/)
          .map((id) => ids.get(id) ?? "")
          .filter(Boolean)
          .join(" ");
      } else if (
        ["style", "fill", "stroke", "clip-path", "mask", "marker-start", "marker-mid", "marker-end"].includes(
          attribute.localName,
        )
      ) {
        value = value.replace(
          /url\(\s*(["']?)#([A-Za-z_][A-Za-z0-9_.:-]*)\1\s*\)/gi,
          (_match, _quote: string, id: string) => `url(#${ids.get(id)!})`,
        );
      }
      if (value !== attribute.value) element.setAttributeNS(attribute.namespaceURI, attribute.name, value);
    }
  }
  return image;
}
