import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeMenu, isMenuOpen, openMenu } from "@/ui/menu";

vi.mock("@/app/desktop", () => ({ desktopBridge: undefined }));

// Model only the DOM operations owned by the web menu. WA's positioning
// and actual focus behavior are exercised by the browser integration checks.
class ElementStub extends EventTarget {
  className = "";
  classList = { add: vi.fn(), remove: vi.fn() };
  attributes = new Map<string, string>();
  children: ElementStub[] = [];
  parent?: ElementStub;
  id = "";
  textContent = "";
  updateComplete = Promise.resolve();
  scrollIntoView = vi.fn();

  constructor(readonly localName: string) {
    super();
  }

  get isConnected(): boolean {
    return this === page.body || this.parent?.isConnected === true;
  }

  append(...elements: ElementStub[]): void {
    for (const element of elements) {
      element.parent = this;
      this.children.push(element);
    }
  }

  remove(): void {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = undefined;
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  focus(): void {
    page.activeElement = this;
  }
}

let page: { body: ElementStub; activeElement: ElementStub };
let keyboard: EventTarget;

function key(value: string): Event {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key: value });
  keyboard.dispatchEvent(event);
  return event;
}

describe("web popup menus", () => {
  beforeEach(() => {
    const body = new ElementStub("body");
    const opener = new ElementStub("button");
    body.append(opener);
    page = { body, activeElement: opener };
    keyboard = new EventTarget();
    vi.stubGlobal("document", Object.assign(page, { createElement: (tag: string) => new ElementStub(tag) }));
    vi.stubGlobal("HTMLElement", ElementStub);
    vi.stubGlobal(
      "DOMRect",
      class {
        constructor(
          readonly x: number,
          readonly y: number,
          readonly width: number,
          readonly height: number,
        ) {}
      },
    );
    vi.stubGlobal("window", keyboard);
    vi.stubGlobal("requestAnimationFrame", (next: () => void) => next());
  });

  afterEach(() => {
    closeMenu();
    vi.unstubAllGlobals();
  });

  it("keeps checked and disabled entries accessible and skips non-actions with the keyboard", async () => {
    const opener = page.activeElement;
    const disabled = vi.fn();
    const chosen = vi.fn(() => isMenuOpen());
    openMenu(200, 300, [
      { separator: true },
      { header: "View" },
      { label: "Sheet", checked: true, disabled: true, run: disabled },
      { separator: true },
      { separator: true },
      { label: "Schematic", checked: false, shortcut: "V", run: chosen },
      { separator: true },
    ]);
    await Promise.resolve();
    const popup = page.body.children[1]!;
    const menu = popup.children[0]!;
    expect(popup.localName).toBe("wa-popup");
    const anchor = (popup as unknown as { anchor: { getBoundingClientRect(): DOMRect } }).anchor;
    expect(anchor.getBoundingClientRect()).toEqual({ x: 200, y: 300, width: 0, height: 0 });
    expect(menu.attributes.get("role")).toBe("menu");
    expect(menu.children).toHaveLength(4);
    const active = menu.children[1]!;
    expect(active.attributes.get("role")).toBe("menuitemcheckbox");
    expect(active.attributes.get("aria-checked")).toBe("true");
    expect(active.attributes.get("aria-disabled")).toBe("true");
    expect(active.children.map((child) => child.textContent)).toEqual(["●", "Sheet"]);
    active.dispatchEvent(new Event("click"));
    expect(disabled).not.toHaveBeenCalled();

    const available = menu.children[3]!;
    expect(available.attributes.get("aria-checked")).toBe("false");
    expect(available.children.map((child) => child.textContent)).toEqual(["○", "Schematic", "V"]);
    expect(key("ArrowDown").defaultPrevented).toBe(true);
    expect(menu.attributes.get("aria-activedescendant")).toBe(available.id);
    expect(key("Enter").defaultPrevented).toBe(true);
    expect(chosen).toHaveBeenCalledOnce();
    expect(chosen.mock.results[0]?.value).toBe(false);
    expect(page.activeElement).toBe(opener);
  });

  it("ignores events from superseded menu rows and keeps wheel events inside the popup", async () => {
    const old = vi.fn();
    const next = vi.fn();
    openMenu(0, 0, [{ label: "Old", run: old }]);
    const detached = page.body.children[1]!.children[0]!.children[0]!;
    openMenu(100, 100, [{ label: "New", run: next }]);
    await Promise.resolve();
    detached.dispatchEvent(new Event("click"));
    expect(old).not.toHaveBeenCalled();
    const popup = page.body.children[1]!;
    keyboard.dispatchEvent(Object.assign(new Event("wheel"), { composedPath: () => [popup] }));
    expect(isMenuOpen()).toBe(true);
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(isMenuOpen()).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });
});
