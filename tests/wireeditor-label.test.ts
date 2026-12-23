import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { normalizeDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { t } from "@/i18n";
import { openPanel, type PanelOptions } from "@/ui/panel";
import { openWireEditor } from "@/ui/wire-editor";

vi.mock("@/ui/panel", () => ({ openPanel: vi.fn() }));

const head = ["Cavity", "To", "PIN", "Wire label", "Function", "Colour", "Section", "Wire type"];

const datasetKey = (selector: string): string | undefined => {
  const name = /^\[data-([\w-]+)\]$/.exec(selector)?.[1];
  return name?.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
};

class TextNode {
  nodeType = 3;
  parent?: FakeElement;

  constructor(public text: string) {}
}

class FakeElement extends EventTarget {
  nodeType = 1;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  isConnected = true;
  children: (FakeElement | TextNode)[] = [];
  parent?: FakeElement;
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  classList = { toggle: vi.fn(), add: vi.fn(), remove: vi.fn() };
  style: Record<string, string> = {};
  label = "";
  value = "";
  disabled = false;
  hidden = false;
  scope = "";
  className = "";
  placeholder = "";
  type = "";
  updateComplete: Promise<void> = Promise.resolve();
  button = { setAttribute: vi.fn() };
  ownerDocument: FakeDocument;

  constructor(
    public localName: string,
    ownerDocument: FakeDocument,
  ) {
    super();
    this.ownerDocument = ownerDocument;
  }

  get tagName(): string {
    return this.localName.toUpperCase();
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  get textContent(): string {
    return this.children
      .map((child) => (child instanceof TextNode ? child.text : child.textContent))
      .join("");
  }

  set textContent(value: string) {
    this.children = [];
    if (value) this.append(new TextNode(value));
  }

  append(...nodes: (FakeElement | TextNode)[]): void {
    for (const node of nodes) {
      node.parent?.detach(node);
      node.parent = this;
      this.children.push(node);
    }
  }

  detach(node: FakeElement | TextNode): void {
    this.children = this.children.filter((child) => child !== node);
  }

  replaceChildren(...nodes: (FakeElement | TextNode)[]): void {
    this.children = [];
    this.append(...nodes);
  }

  contains(target: FakeElement | null): boolean {
    for (let node: FakeElement | undefined = target ?? undefined; node; node = node.parent) {
      if (node === this) return true;
    }
    return false;
  }

  closest(selector: string): FakeElement | null {
    const name = datasetKey(selector);
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the walk starts at this element
    const self = this;
    let node: FakeElement | null = self;
    while (node) {
      if (!name) {
        if (node.localName === selector) return node;
      } else if (node.dataset[name]) return node;
      node = node.parent ?? null;
    }
    return null;
  }

  matches(selector: string): boolean {
    const name = datasetKey(selector);
    if (name) return this.dataset[name] !== undefined;
    return this.localName === selector;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const found: FakeElement[] = [];
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        if (child.matches(selector)) found.push(child);
        found.push(...child.querySelectorAll(selector));
      }
    }
    return found;
  }

  focus(): void {
    this.ownerDocument.activeElement = this;
  }

  createTHead(): FakeElement {
    const section = this.ownerDocument.createElement("thead");
    this.append(section);
    return section;
  }

  createTBody(): FakeElement {
    const section = this.ownerDocument.createElement("tbody");
    this.append(section);
    return section;
  }

  insertRow(): FakeElement {
    const row = this.ownerDocument.createElement("tr");
    this.append(row);
    return row;
  }

  insertCell(): FakeElement {
    const cell = this.ownerDocument.createElement("td");
    this.append(cell);
    return cell;
  }
}

class FakeDocument extends EventTarget {
  body = new FakeElement("body", this);
  activeElement: FakeElement = this.body;

  createElement(name: string): FakeElement {
    return new FakeElement(name, this);
  }

  createTextNode(text: string): TextNode {
    return new TextNode(text);
  }
}

let opened: PanelOptions[] = [];
let document: FakeDocument;
let store: Store;
let app: AppContext;

beforeEach(() => {
  opened = [];
  document = new FakeDocument();
  vi.stubGlobal("document", document);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("window", new EventTarget());
  vi.mocked(openPanel).mockImplementation((options) => {
    opened.push(options);
    const body = document.createElement("div");
    document.body.append(body);
    const host = body as unknown as HTMLElement;
    options.render(host);
    options.onOpen?.(host);
  });
  store = new Store();
  store.load(
    normalizeDoc({
      nodes: [
        { id: "a", name: "A", kind: "connector" },
        { id: "b", name: "B", kind: "connector" },
      ],
      tables: [
        {
          id: "ta",
          node: "a",
          kind: "table",
          head,
          rows: [["1", "B.1", "", "W1", "feed", "red", "1.5", "GXL"]],
        },
        { id: "tb", node: "b", kind: "table", head, rows: [["1", "A.1", "", "W1"]] },
      ],
    }),
  );
  app = {
    t,
    store,
    get doc() {
      return store.doc;
    },
    schematic: { focusedWire: null },
    focusWire: vi.fn(),
    toast: { show: vi.fn(), error: vi.fn() },
    dialogs: { confirm: vi.fn(() => Promise.resolve(true)) },
  } as unknown as AppContext;
});

afterEach(() => {
  opened.at(-1)?.onClose?.();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const fields = (): FakeElement[] => document.body.querySelectorAll("[data-wire-label]");
const formFields = (): FakeElement[] => form()?.querySelectorAll("[data-wire-label]") ?? [];
const field = (name: string): FakeElement | undefined =>
  fields().find((element) => element.dataset["wireLabel"] === name);
const form = (): FakeElement | undefined => document.body.querySelectorAll("form")[0];

const open = async (mode: "connection" | "label"): Promise<void> => {
  const wire = store.doc.wires![0]!;
  openWireEditor(app, { wireId: wire.id, mode });
  await flush();
};

describe("the wire editor opened for one wire", () => {
  it("keeps the marking and hides the other properties when editing the connection", async () => {
    await open("connection");
    expect(field("wire.editor.label")).toBeDefined();
    expect(fields().map((element) => element.dataset["wireLabel"])).toContain("wire.editor.label");
    expect(formFields().map((element) => element.dataset["wireLabel"])).toEqual([
      "wire.editor.from",
      "wire.editor.to",
      "wire.editor.label",
    ]);
  });

  it("focuses the marking in label mode and titles the form as a rename", async () => {
    await open("label");
    expect(document.activeElement).toBe(field("wire.editor.label"));
    expect(form()!.querySelectorAll("h3")[0]?.textContent).toBe(t("menu.wireRename"));
  });

  it("changes only the marking when saved in label mode", async () => {
    await open("label");
    const before = { ...store.doc.wires![0]! };
    field("wire.editor.label")!.value = "W42";
    form()!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    const after = store.doc.wires![0]!;
    expect(after.label).toBe("W42");
    expect(after).toMatchObject({
      from: before.from,
      to: before.to,
      color: before.color,
      section: before.section,
      func: before.func,
      type: before.type,
    });
  });
});
