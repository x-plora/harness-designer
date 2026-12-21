/** Elements can originate in a different same-origin window or be adopted
 * into one. Their JavaScript constructors need not belong to this window. */
export function isHTMLElement(target: EventTarget | null): target is HTMLElement {
  const node = target as HTMLElement | null;
  return (
    (typeof HTMLElement !== "undefined" && target instanceof HTMLElement) ||
    (node?.nodeType === 1 && node.namespaceURI === "http://www.w3.org/1999/xhtml")
  );
}

export function isHTMLInputElement(target: EventTarget | null): target is HTMLInputElement {
  return (
    (typeof HTMLInputElement !== "undefined" && target instanceof HTMLInputElement) ||
    (isHTMLElement(target) && target.localName === "input")
  );
}

/** Follow focus through open shadow roots instead of stopping at their hosts. */
export function deepActiveElement(root: Document | ShadowRoot = document): HTMLElement | null {
  let active = root.activeElement;
  while (isHTMLElement(active) && active.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return isHTMLElement(active) ? active : null;
}

/** Some IMEs report the commit/cancel keystroke as Process or key code 229. */
export function isComposingKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.key === "Process" || event.keyCode === 229;
}

const fieldTags = new Set([
  "input",
  "textarea",
  "select",
  "option",
  "wa-input",
  "wa-textarea",
  "wa-select",
  "wa-option",
  "wa-combobox",
  "wa-checkbox",
  "wa-radio",
  "wa-radio-group",
  "wa-switch",
  "wa-slider",
  "wa-color-picker",
  "wa-number-input",
  "wa-date-input",
  "wa-time-input",
]);

/** Native menu accelerators have the focused element rather than a key event. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!isHTMLElement(target)) return false;
  return (
    fieldTags.has(target.tagName.toLowerCase()) ||
    target.isContentEditable ||
    isTypingTarget(target.shadowRoot?.activeElement ?? null)
  );
}

/** Window listeners see a retargeted host; the composed path includes the real control. */
export function isTypingEvent(event: KeyboardEvent): boolean {
  return (event.composedPath?.() ?? []).some(isTypingTarget) || isTypingTarget(event.target);
}

const activationTags = new Set([
  "button",
  "textarea",
  "select",
  "option",
  "a",
  "wa-button",
  "wa-textarea",
  "wa-select",
  "wa-option",
  "wa-combobox",
  "wa-checkbox",
  "wa-radio",
  "wa-radio-group",
  "wa-switch",
]);
const activationInputTypes = new Set(["button", "submit", "reset", "checkbox", "radio", "file"]);

/** Controls whose own Enter handling has priority over the dialog's default action. */
export function isActivationEvent(event: KeyboardEvent): boolean {
  const ownsActivation = (target: EventTarget | null): boolean => {
    if (!isHTMLElement(target)) return false;
    const tag = target.tagName.toLowerCase();
    return (
      activationTags.has(tag) ||
      target.isContentEditable ||
      (tag === "input" && activationInputTypes.has((target as HTMLInputElement).type))
    );
  };
  return (event.composedPath?.() ?? []).some(ownsActivation) || ownsActivation(event.target);
}
