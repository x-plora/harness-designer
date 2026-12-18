import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToasts } from "@/ui/toast";

class ElementStub extends EventTarget {
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  parentNode: ElementStub | null = null;
  textContent = "";
  className = "";
  duration = -1;
  variant = "";
  open = false;
  dialog?: { open: boolean };
  popoverOpen = false;
  anchor: ElementStub | null = null;

  constructor(readonly localName: string) {
    super();
  }

  get childElementCount() {
    return this.children.length;
  }

  get firstElementChild(): ElementStub | null {
    return this.children[0] ?? null;
  }

  get isConnected(): boolean {
    return this.localName === "body" || this.parentNode?.isConnected === true;
  }

  appendChild(node: ElementStub) {
    node.remove();
    node.parentNode = this;
    this.children.push(node);
    return node;
  }

  append(...nodes: ElementStub[]) {
    nodes.forEach((node) => this.appendChild(node));
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
    this.popoverOpen = false;
  }

  replaceChildren() {
    for (const child of [...this.children]) child.remove();
    this.textContent = "";
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return name === "data-tip" ? (this.dataset["tip"] ?? null) : (this.attributes.get(name) ?? null);
  }

  hasAttribute(name: string) {
    return this.getAttribute(name) !== null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  contains(node: ElementStub): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }

  closest(selector: string): ElementStub | null {
    const matches =
      selector === this.localName ||
      (selector === "[hidden], [inert]" && (this.hasAttribute("hidden") || this.hasAttribute("inert")));
    return matches ? this : (this.parentNode?.closest(selector) ?? null);
  }

  getRootNode(): ElementStub {
    return this.parentNode?.getRootNode() ?? this;
  }

  querySelectorAll(selector: string): ElementStub[] {
    return this.children.flatMap((child) => [
      ...(child.localName === selector ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }

  matches(selector: string): boolean {
    return selector === ":popover-open" && this.popoverOpen;
  }

  showPopover(): void {
    this.popoverOpen = true;
  }

  hidePopover(): void {
    this.popoverOpen = false;
  }
}

function dom() {
  const body = new ElementStub("body");
  const media = { matches: false, addEventListener: vi.fn() };
  const listeners = new Map<string, ((event: Event) => void)[]>();
  let observer: (() => void) | undefined;
  const createElement = (name: string) => new ElementStub(name);
  vi.stubGlobal("Element", ElementStub);
  vi.stubGlobal("HTMLElement", ElementStub);
  vi.stubGlobal("Node", ElementStub);
  vi.stubGlobal("ShadowRoot", class {});
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(callback: () => void) {
        observer = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("document", {
    body,
    createElement,
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    createTextNode: (text: string) => Object.assign(createElement("#text"), { textContent: text }),
    addEventListener: (type: string, listener: (event: Event) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
  });
  vi.stubGlobal("window", { setTimeout, clearTimeout, matchMedia: () => media, addEventListener: vi.fn() });
  const emit = (
    type: string,
    target: ElementStub,
    path: EventTarget[] = [target],
    extras: Record<string, unknown> = {},
  ) => {
    const event = {
      type,
      target,
      composedPath: () => path,
      relatedTarget: null,
      ...extras,
    } as unknown as Event;
    listeners.get(type)?.forEach((listener) => listener(event));
  };
  return { body, media, emit, mutate: () => observer?.() };
}

describe("Web Awesome notification adapters", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("uses the previous notice durations and renders untrusted messages as plain text", () => {
    const { body } = dom();
    const host = new ElementStub("div");
    body.append(host);
    const toast = createToasts(host as unknown as HTMLElement);
    toast.show("");
    toast.show("<img src=x>");
    toast.error("Error");
    toast.show("Short", { duration: 50 });
    expect(
      host.children.map((item) => [item.localName, item.textContent, item.variant, item.duration]),
    ).toEqual([
      ["wa-toast-item", "<img src=x>", "neutral", 0],
      ["wa-toast-item", "Error", "danger", 0],
      ["wa-toast-item", "Short", "neutral", 0],
    ]);
    vi.advanceTimersByTime(50);
    expect(host.childElementCount).toBe(2);
    vi.advanceTimersByTime(3150);
    expect(host.children.map((item) => item.textContent)).toEqual(["Error"]);
    vi.advanceTimersByTime(2000);
    expect(host.childElementCount).toBe(0);
  });

  it("keeps actions until answered or evicted, and executes a live action only once", () => {
    const { body } = dom();
    const host = new ElementStub("div");
    body.append(host);
    const toast = createToasts(host as unknown as HTMLElement);
    const run = vi.fn();
    toast.show("Update", { action: { label: "Reload", run }, duration: 1 });
    vi.advanceTimersByTime(10000);
    const action = host.children[0]?.children[0];
    expect(action?.localName).toBe("wa-button");
    action?.dispatchEvent(new Event("click"));
    action?.dispatchEvent(new Event("click"));
    expect(run).toHaveBeenCalledOnce();
    expect(host.childElementCount).toBe(0);

    toast.show("Evicted", { action: { label: "Run", run } });
    const evicted = host.children[0]?.children[0];
    for (let i = 0; i < 5; i++) toast.show(String(i));
    expect(host.children.map((item) => item.textContent)).toEqual(["1", "2", "3", "4"]);
    evicted?.dispatchEvent(new Event("click"));
    expect(run).toHaveBeenCalledOnce();
  });

  it("raises the same live toast stack above nested native dialogs and preserves it when they close", async () => {
    const { body, emit } = dom();
    const host = new ElementStub("div");
    body.append(host);
    host.setAttribute("aria-live", "polite");
    const toast = createToasts(host as unknown as HTMLElement);
    const run = vi.fn();
    toast.show("Persistent action", { action: { label: "Run", run } });
    const persistent = host.children[0];
    toast.show("Timed");

    const outer = new ElementStub("wa-dialog");
    outer.dialog = { open: false };
    body.append(outer);
    emit("wa-show", outer);
    outer.dialog.open = true;
    await Promise.resolve();
    expect(host.parentNode).toBe(outer);
    expect(host.getAttribute("popover")).toBe("manual");
    expect(host.popoverOpen).toBe(true);

    const inner = new ElementStub("wa-dialog");
    inner.dialog = { open: true };
    body.append(inner);
    outer.setAttribute("inert", "");
    emit("wa-after-show", inner);
    expect(host.parentNode).toBe(inner);
    expect(host.popoverOpen).toBe(true);
    const immediateRun = vi.fn();
    toast.show("Nested action", { action: { label: "Run", run: immediateRun } });
    host.children[2]?.children[0]?.dispatchEvent(new Event("click"));
    expect(immediateRun).toHaveBeenCalledOnce();
    expect(inner.dialog.open).toBe(true);
    vi.advanceTimersByTime(1000);

    inner.dialog.open = false;
    emit("wa-after-hide", inner);
    inner.remove();
    outer.removeAttribute("inert");
    expect(host.parentNode).toBe(outer);
    expect(host.popoverOpen).toBe(true);
    expect(host.children[0]).toBe(persistent);
    outer.dialog.open = false;
    emit("wa-after-hide", outer);
    outer.remove();
    expect(host.parentNode).toBe(body);
    expect(host.hasAttribute("popover")).toBe(false);
    expect(host.popoverOpen).toBe(false);
    expect(host.getAttribute("aria-live")).toBe("polite");
    vi.advanceTimersByTime(2200);
    expect(host.children).toEqual([persistent]);
    persistent?.children[0]?.dispatchEvent(new Event("click"));
    expect(run).toHaveBeenCalledOnce();
    expect(host.childElementCount).toBe(0);
  });

  it("delegates tooltips with the hover delay, shortcut key cap and a modal-local popup", async () => {
    const { body, emit, media, mutate } = dom();
    vi.resetModules();
    const { initTooltips, labelWithoutShortcut } = await import("@/ui/tooltip");
    initTooltips();
    const tool = new ElementStub("button");
    const text = new ElementStub("span");
    tool.dataset["tip"] = "Undo (Ctrl+Z)";
    tool.setAttribute("aria-label", "Undo");
    body.append(tool);
    tool.append(text);
    emit("pointerover", text, [text, tool]);
    vi.advanceTimersByTime(200);
    emit("pointerout", text, [text, tool]);
    vi.advanceTimersByTime(200);
    expect(body.children.some((item) => item.localName === "wa-tooltip")).toBe(false);

    emit("pointerover", text, [text, tool]);
    vi.advanceTimersByTime(339);
    expect(body.childElementCount).toBe(1);
    vi.advanceTimersByTime(1);
    const tip = body.children.find((item) => item.localName === "wa-tooltip")!;
    expect(tip.anchor).toBe(tool);
    expect(tip.open).toBe(true);
    expect(tip.children[1]?.localName).toBe("kbd");
    expect(tip.children[1]?.textContent).toBe("Ctrl+Z");
    expect(labelWithoutShortcut("Undo (Ctrl+Z)")).toBe("Undo");
    expect(tool.getAttribute("aria-label")).toBe("Undo");
    expect(tool.hasAttribute("aria-labelledby")).toBe(false);
    tool.remove();
    mutate();
    expect(tip.open).toBe(false);

    const modal = new ElementStub("wa-dialog");
    const color = new ElementStub("button");
    color.dataset["tip"] = "Red";
    body.append(modal);
    modal.append(color);
    emit("focusin", color);
    expect(tip.parentNode).toBe(modal);
    expect(tip.anchor).toBe(color);
    expect(tip.open).toBe(true);
    emit("wa-hide", modal);
    expect(tip.open).toBe(false);
    media.matches = true;
    emit("focusin", color);
    expect(tip.open).toBe(false);
  });
});
