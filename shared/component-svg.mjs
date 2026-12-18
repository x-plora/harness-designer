import { DOMParser } from "@xmldom/xmldom";

const SVG_NS = "http://www.w3.org/2000/svg";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const MAX_SVG_LENGTH = 8 * 1024 * 1024;
const MAX_ELEMENTS = 100_000;
const MAX_DEPTH = 64;

const elements = new Set([
  "svg",
  "g",
  "defs",
  "symbol",
  "use",
  "title",
  "desc",
  "metadata",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "linearGradient",
  "radialGradient",
  "stop",
  "pattern",
  "clipPath",
  "mask",
  "marker",
]);
const presentation = new Set([
  "color",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "display",
  "visibility",
  "overflow",
  "vector-effect",
  "paint-order",
  "shape-rendering",
  "text-rendering",
  "text-anchor",
  "dominant-baseline",
  "alignment-baseline",
  "baseline-shift",
  "font-family",
  "font-style",
  "font-size",
  "font-weight",
  "font-variant",
  "font-stretch",
  "letter-spacing",
  "word-spacing",
  "text-decoration",
  "stop-color",
  "stop-opacity",
  "clip-path",
  "clip-rule",
  "mask",
  "marker-start",
  "marker-mid",
  "marker-end",
]);
const attributes = new Set([
  "id",
  "class",
  "role",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-hidden",
  "version",
  "width",
  "height",
  "viewBox",
  "preserveAspectRatio",
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "dx",
  "dy",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "fx",
  "fy",
  "fr",
  "d",
  "points",
  "pathLength",
  "transform",
  "rotate",
  "textLength",
  "lengthAdjust",
  "gradientTransform",
  "gradientUnits",
  "spreadMethod",
  "offset",
  "patternTransform",
  "patternUnits",
  "patternContentUnits",
  "clipPathUnits",
  "maskUnits",
  "maskContentUnits",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "refX",
  "refY",
  "orient",
]);
const paintReferences = new Set([
  "fill",
  "stroke",
  "clip-path",
  "mask",
  "marker-start",
  "marker-mid",
  "marker-end",
]);
const hrefElements = new Set(["use", "linearGradient", "radialGradient", "pattern"]);
const presentationFunctions = new Set([
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "hwb",
  "lab",
  "lch",
  "oklab",
  "oklch",
  "color",
  "color-mix",
  "calc",
  "min",
  "max",
  "clamp",
]);
const localIdPattern = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;

function safePresentation(name, value, references) {
  // CSS escapes, comments, and at-rules may hide external URL tokens.
  if (/[\\@]|\/\*|[<>]/.test(value)) throw new Error(`Unsafe SVG presentation attribute: ${name}`);
  if (/url\s*\(/i.test(value)) {
    const match =
      /^url\(\s*(?:(["'])#([A-Za-z_][A-Za-z0-9_.:-]*)\1|#([A-Za-z_][A-Za-z0-9_.:-]*))\s*\)$/i.exec(
        value.trim(),
      );
    if (!paintReferences.has(name) || !match) throw new Error(`External or invalid SVG reference: ${name}`);
    references.push(match[2] ?? match[3]);
  } else {
    for (const match of value.matchAll(/([A-Za-z0-9_-]+)\s*\(/g)) {
      if (!presentationFunctions.has(match[1].toLowerCase()))
        throw new Error(`Unsupported SVG CSS function: ${match[1]}`);
    }
  }
}

function safeStyle(value, references) {
  for (const declaration of value.split(";")) {
    if (!declaration.trim()) continue;
    const index = declaration.indexOf(":");
    const name = declaration.slice(0, index).trim().toLowerCase();
    if (index < 0 || !presentation.has(name)) throw new Error(`Unsupported SVG style: ${name}`);
    safePresentation(name, declaration.slice(index + 1).trim(), references);
  }
}

function verifyAttribute(attribute, element, ids, references) {
  const name = attribute.localName;
  const value = attribute.value;
  const namespace = attribute.namespaceURI;
  if (namespace === XMLNS_NS) return;
  if (namespace === XML_NS && (name === "space" || name === "lang")) return;
  if ((namespace === XLINK_NS || !namespace) && name === "href" && hrefElements.has(element.localName)) {
    if (!value.startsWith("#") || !localIdPattern.test(value.slice(1))) throw new Error("External SVG href");
    references.push(value.slice(1));
    return;
  }
  if (namespace) throw new Error(`Unsupported SVG attribute: ${attribute.name}`);
  if (name === "style") {
    safeStyle(value, references);
    return;
  }
  if (presentation.has(name)) {
    safePresentation(name, value, references);
    return;
  }
  if (!attributes.has(name)) throw new Error(`Unsupported SVG attribute: ${name}`);
  if (name === "id") {
    if (!localIdPattern.test(value) || ids.has(value))
      throw new Error(`Invalid or duplicate SVG id: ${value}`);
    ids.set(value, element);
  }
}

/** Local references must terminate, including chains that expand groups through use elements. */
function verifyReferenceExpansion(root, graph, ids) {
  const active = new Set();
  const costs = new Map();
  function measure(element, depth) {
    if (depth > MAX_DEPTH || active.has(element))
      throw new Error("Cyclic or too deeply nested SVG references");
    const cached = costs.get(element);
    if (cached) return cached;
    active.add(element);
    const { children, references } = graph.get(element);
    let size = 1;
    let height = 1;
    for (const next of [...children, ...references.map((id) => ids.get(id))]) {
      const cost = measure(next, depth + 1);
      size += cost.size;
      height = Math.max(height, 1 + cost.height);
      if (size > MAX_ELEMENTS || height > MAX_DEPTH)
        throw new Error("SVG reference expansion is too complex");
    }
    active.delete(element);
    const cost = { size, height };
    costs.set(element, cost);
    return cost;
  }
  measure(root, 1);
}

/** Enforce the passive SVG subset on both Node and renderer-parsed document trees. */
export function assertSafeSvgDocument(document) {
  const root = document.documentElement;
  if (!root || root.localName !== "svg" || root.namespaceURI !== SVG_NS || document.doctype) {
    throw new Error("Invalid SVG root or document type declaration");
  }
  for (let node = document.firstChild; node; node = node.nextSibling) {
    if (node === root || node.nodeType === 8 || (node.nodeType === 3 && !node.nodeValue.trim())) continue;
    // XML declarations are represented as a processing instruction by xmldom.
    if (node.nodeType === 7 && node.nodeName === "xml" && node === document.firstChild) continue;
    throw new Error(`Unsupported SVG document node: ${node.nodeName}`);
  }
  const ids = new Map();
  const graph = new Map();
  const pending = [{ element: root, depth: 1 }];
  let count = 0;
  while (pending.length) {
    const { element, depth } = pending.pop();
    if (++count > MAX_ELEMENTS || depth > MAX_DEPTH) throw new Error("SVG is too complex");
    if (element.namespaceURI !== SVG_NS || !elements.has(element.localName)) {
      throw new Error(`Unsupported SVG element: ${element.nodeName}`);
    }
    // Match SVG's href semantics without allowing two contradictory destinations.
    if (element.hasAttribute("href") && element.hasAttributeNS(XLINK_NS, "href")) {
      throw new Error("Ambiguous SVG href");
    }
    const references = [];
    const children = [];
    for (let i = 0; i < element.attributes.length; i++) {
      verifyAttribute(element.attributes.item(i), element, ids, references);
    }
    for (let node = element.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 1) {
        children.push(node);
        pending.push({ element: node, depth: depth + 1 });
      } else if (![3, 4, 8].includes(node.nodeType))
        throw new Error(`Unsupported SVG child: ${node.nodeName}`);
    }
    graph.set(element, { children, references });
  }
  for (const { references } of graph.values()) {
    for (const id of references) {
      if (!ids.has(id)) throw new Error(`SVG reference is not local to its artwork: ${id}`);
    }
  }
  verifyReferenceExpansion(root, graph, ids);
}

/** Parse untrusted library/document artwork as XML before making it available for rendering. */
export function assertSafeComponentSvg(source) {
  if (
    typeof source !== "string" ||
    source.length > MAX_SVG_LENGTH ||
    /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)
  ) {
    throw new Error("Invalid SVG source, size or document type declaration");
  }
  const document = new DOMParser({
    onError: (_level, message) => {
      throw new Error(message);
    },
  }).parseFromString(source, "image/svg+xml");
  assertSafeSvgDocument(document);
}
