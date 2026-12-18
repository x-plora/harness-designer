/**
 * Tooltips.
 *
 * It applies to any element carrying `data-tip`, including ones created later:
 * listening is delegated to the document, so nothing has to be registered.
 */
import type WaTooltip from "@awesome.me/webawesome/dist/components/tooltip/tooltip.js";

const DELAY = 340;
const SUPPRESSED_MEDIA = "(hover: none), (pointer: coarse), (max-width: 860px)";
let tip: WaTooltip | null = null;
let timer: number | undefined;
let anchor: Element | null = null;
let pending: Element | null = null;
let valueShown = "";
let observer: MutationObserver | undefined;

/** Follow hosts as well as light DOM, including data-tip inside a shadow root. */
function closestInTree(target: Element, selector: string): Element | null {
  let at: Element | null = target;
  while (at) {
    const match = at.closest(selector);
    if (match) return match;
    const root = at.getRootNode();
    at = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}

function ensure(target: Element): WaTooltip {
  if (!tip) {
    tip = document.createElement("wa-tooltip");
    tip.className = "app-tooltip";
    tip.trigger = "manual";
    tip.placement = "top";
    tip.distance = 8;
    tip.withoutArrow = true;
    tip.setAttribute("role", "tooltip");
    tip.setAttribute("aria-hidden", "true");
    tip.addEventListener("wa-after-hide", () => {
      if (tip && !tip.open) tip.anchor = null;
    });
  }
  // Native modal dialogs occupy the top layer; keep the popup inside
  // the dialog when the anchor is in that dialog.
  const parent = closestInTree(target, "wa-dialog") ?? document.body;
  if (tip.parentNode !== parent) parent.appendChild(tip);
  return tip;
}

/** Splits "Undo (Ctrl+Z)" into the text and the shortcut, when there is one. */
const SHORTCUT_RE = /^(.*?)\s*\(([^()]+)\)\s*$/;

/**
 * The text without its shortcut. On a touch screen there is no keyboard to
 * press, so the bracket is noise wherever the label is read on its own.
 */
export function labelWithoutShortcut(value: string): string {
  return SHORTCUT_RE.exec(value)?.[1] ?? value;
}

/**
 * Text and shortcut are written "Undo (Ctrl+Z)": the part in brackets is drawn
 * as a key cap, so it can be told apart at a glance.
 */
function fill(box: HTMLElement, value: string): void {
  box.replaceChildren();
  const match = SHORTCUT_RE.exec(value);
  if (match?.[1] && match[2]) {
    box.appendChild(document.createTextNode(match[1]));
    const kbd = document.createElement("kbd");
    kbd.textContent = match[2];
    box.appendChild(kbd);
  } else {
    box.textContent = value;
  }
}

/** Touch and small screens print the labels instead of relying on tooltips. */
function suppressed(): boolean {
  return window.matchMedia(SUPPRESSED_MEDIA).matches;
}

function eligible(target: Element): boolean {
  return target.isConnected && !closestInTree(target, "[hidden], [inert]") && !suppressed();
}

/** Check deferred hover and visible tooltips when the drawing is rebuilt. */
function watchAnchor(): void {
  observer ??= new MutationObserver(() => {
    const target = anchor ?? pending;
    if (!target) return;
    const value = target.getAttribute("data-tip");
    if (!value || !eligible(target)) {
      hide();
    } else if (anchor && tip && value !== valueShown) {
      fill(tip, value);
      valueShown = value;
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-tip", "hidden", "inert"],
  });
}

function show(target: Element): void {
  window.clearTimeout(timer);
  pending = null;
  const value = target.getAttribute("data-tip");
  if (!value || !eligible(target)) {
    hide();
    return;
  }
  const box = ensure(target);
  fill(box, value);
  valueShown = value;
  anchor = target;
  // The documented `for` link also sets aria-labelledby on the anchor,
  // which would override our existing button labels. A direct, typed anchor
  // leaves those names intact and also accepts SVG elements.
  box.anchor = target;
  box.removeAttribute("aria-hidden");
  box.open = true;
  watchAnchor();
}

function hide(): void {
  window.clearTimeout(timer);
  timer = undefined;
  anchor = null;
  pending = null;
  valueShown = "";
  observer?.disconnect();
  if (tip) {
    tip.setAttribute("aria-hidden", "true");
    tip.open = false;
    if (!tip.isConnected) tip.anchor = null;
  }
}

function relatedInside(target: Element, related: EventTarget | null): boolean {
  if (!(related instanceof Node)) return false;
  let node: Node | null = related;
  while (node) {
    if (target.contains(node)) return true;
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return false;
}

/** Hooks tooltips onto the document. Call once at startup. */
export function initTooltips(): void {
  const targetOf = (event: Event): Element | null => {
    for (const target of event.composedPath()) {
      if (target instanceof Element && target.hasAttribute("data-tip")) return target;
    }
    return null;
  };

  document.addEventListener(
    "pointerover",
    (ev) => {
      const target = targetOf(ev);
      if (!target || target === anchor || target === pending || !eligible(target)) return;
      hide();
      pending = target;
      timer = window.setTimeout(() => show(target), DELAY);
      watchAnchor();
    },
    true,
  );

  document.addEventListener(
    "pointerout",
    (ev) => {
      const target = targetOf(ev);
      if (target && (target === anchor || target === pending) && !relatedInside(target, ev.relatedTarget))
        hide();
    },
    true,
  );

  // Keyboard focus deserves the same help as hovering does.
  document.addEventListener("focusin", (ev) => {
    const target = targetOf(ev);
    if (target) show(target);
  });
  document.addEventListener("focusout", (ev) => {
    const target = anchor ?? pending;
    if (target && !relatedInside(target, ev.relatedTarget)) hide();
  });

  // A click runs the action, so the tooltip has done its job.
  document.addEventListener("pointerdown", hide, true);
  window.addEventListener("blur", hide);
  document.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key === "Escape") hide();
    },
    true,
  );
  // The native dialog can dismiss Escape before the document's bubble phase.
  document.addEventListener(
    "wa-hide",
    (ev) => {
      const target = anchor ?? pending;
      if (target && ev.target === closestInTree(target, "wa-dialog")) hide();
    },
    true,
  );
  window.matchMedia(SUPPRESSED_MEDIA).addEventListener("change", (ev) => {
    if (ev.matches) hide();
  });
}

/**
 * Sets the tooltip on an element, replacing the browser's native one: two
 * overlapping boxes would be nothing but noise.
 */
export function setTip(element: HTMLElement, value: string): void {
  element.dataset["tip"] = value;
  element.removeAttribute("title");
}
