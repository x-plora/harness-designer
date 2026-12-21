import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppContext, PluginRecord } from "@/app/context";
import { renderPluginsPanel } from "@/ui/pluginsPanel";

/** Enough of the light DOM to exercise the asynchronous panel refresh in Node. */
class PanelElement extends EventTarget {
  className = "";
  textContent = "";
  parentElement: PanelElement | null = null;
  children: PanelElement[] = [];
  connected = false;
  updateComplete = Promise.resolve(true);
  button = this;
  attributes = new Map<string, string>();

  constructor(
    readonly tagName: string,
    readonly ownerDocument: Document,
  ) {
    super();
  }

  get isConnected(): boolean {
    return this.connected || this.parentElement?.isConnected === true;
  }

  remove(): void {
    const parent = this.parentElement;
    if (parent) parent.children = parent.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  append(...children: PanelElement[]): void {
    for (const child of children) {
      child.remove();
      child.parentElement = this;
      this.children.push(child);
    }
  }

  replaceChildren(...children: PanelElement[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...children);
  }

  replaceWith(replacement: PanelElement): void {
    const parent = this.parentElement;
    if (!parent) return;
    replacement.remove();
    parent.children[parent.children.indexOf(this)] = replacement;
    replacement.parentElement = parent;
    this.parentElement = null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  descendants(): PanelElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("plugin panel actions", () => {
  it("keeps the plugin's contributed section and reload hint after an activation refresh", async () => {
    const ownerDocument = {
      createElement: (tag: string) => new PanelElement(tag, ownerDocument),
    } as unknown as Document;
    const createInEditor = vi.fn();
    vi.stubGlobal("document", { createElement: createInEditor });
    const host = new PanelElement("panel", ownerDocument);
    host.connected = true;
    const contribution = new PanelElement("section", ownerDocument);
    contribution.textContent = "Plugin contribution";
    const record: PluginRecord = {
      id: "fixture",
      name: "Fixture",
      version: "1",
      source: { kind: "builtin", value: "./plugins/fixture.js" },
      status: "disabled",
      contributions: [],
    };

    const refresh = (): void => {
      // The app refreshes the panel and appends the active plugin section
      // before the originating setEnabled promise settles.
      host.replaceChildren();
      renderPluginsPanel(app, host as unknown as HTMLElement);
      if (record.status === "enabled") host.append(contribution);
    };
    const toggle = vi.fn((id: string, enabled: boolean) => {
      if (id === record.id) {
        record.status = enabled ? "enabled" : "disabled";
        refresh();
      }
      return Promise.resolve();
    });
    const app = {
      t: (key: string) => key,
      plugins: { list: () => [record], setEnabled: toggle },
    } as unknown as AppContext;
    const find = (label: string): PanelElement | undefined =>
      host.descendants().find((element) => element.textContent === label);

    refresh();
    const enable = find("plugins.enable");
    expect(enable?.tagName).toBe("wa-button");
    enable?.dispatchEvent(new Event("click"));
    await vi.waitFor(() => expect(find("plugins.reloadHint")).toBeDefined());

    expect(toggle).toHaveBeenCalledWith("fixture", true);
    expect(host.children).toContain(contribution);
    expect(find("plugins.disable")).toBeDefined();
    refresh();
    expect(host.children).toContain(contribution);
    expect(find("plugins.reloadHint")).toBeDefined();
    expect(host.children.filter((child) => child.className === "plugins-panel")).toHaveLength(1);
    expect(createInEditor).not.toHaveBeenCalled();
  });
});
