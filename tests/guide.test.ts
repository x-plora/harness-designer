import { describe, expect, it } from "vitest";
import type { AppContext } from "@/app/context";
import { renderGuide } from "@/ui/guide";
import { renderPluginGuide } from "@/ui/pluginGuide";
import { appendRichText } from "@/ui/rich-text";

class FakeNode extends EventTarget {
  readonly childNodes: FakeNode[] = [];
  ownText = "";

  get textContent(): string {
    return this.ownText + this.childNodes.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.ownText = value;
    this.childNodes.length = 0;
  }

  appendChild<T extends FakeNode>(child: T): T {
    this.childNodes.push(child);
    return child;
  }

  append(...children: FakeNode[]): void {
    this.childNodes.push(...children);
  }
}

class FakeText extends FakeNode {
  constructor(text: string) {
    super();
    this.ownText = text;
  }
}

class FakeElement extends FakeNode {
  className = "";
  readonly attributes = new Map<string, string>();
  readonly ownerDocument: FakeDocument;

  constructor(
    readonly tagName: string,
    ownerDocument: FakeDocument,
  ) {
    super();
    this.ownerDocument = ownerDocument;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  all(): FakeElement[] {
    return [this, ...this.childNodes.flatMap((child) => (child instanceof FakeElement ? child.all() : []))];
  }
}

class FakeDocument {
  readonly created: string[] = [];

  createElement(tag: string): FakeElement {
    this.created.push(tag);
    return new FakeElement(tag, this);
  }

  createTextNode(text: string): FakeText {
    return new FakeText(text);
  }
}

const asDocument = (document: FakeDocument): Document => document as unknown as Document;
const asElement = (element: FakeElement): HTMLElement => element as unknown as HTMLElement;
const tagOf = (node: FakeNode | undefined): string | undefined =>
  node instanceof FakeElement ? node.tagName : undefined;

describe("rich text", () => {
  it("builds allowed elements and keeps nested text in order", () => {
    const document = new FakeDocument();
    const paragraph = document.createElement("p");
    appendRichText(
      paragraph as unknown as Node,
      "Press <b>B</b> or <code>Ctrl+K</code>",
      asDocument(document),
    );

    expect(document.created).toEqual(["p", "b", "code"]);
    expect(
      paragraph.childNodes.map((child) => (child instanceof FakeText ? child.textContent : tagOf(child))),
    ).toEqual(["Press ", "b", " or ", "code"]);
    expect(paragraph.childNodes[1]?.textContent).toBe("B");
    expect(paragraph.childNodes[3]?.textContent).toBe("Ctrl+K");
    expect(paragraph.textContent).toBe("Press B or Ctrl+K");

    const nested = document.createElement("p");
    appendRichText(nested as unknown as Node, "<b>outer <code>inner</code> tail</b>", asDocument(document));
    expect(nested.childNodes).toHaveLength(1);
    const bold = nested.childNodes[0] as FakeElement;
    expect(bold.tagName).toBe("b");
    expect(
      bold.childNodes.map((child) => (child instanceof FakeText ? child.textContent : tagOf(child))),
    ).toEqual(["outer ", "code", " tail"]);
    expect(bold.textContent).toBe("outer inner tail");
    expect(bold.childNodes[1]?.textContent).toBe("inner");
  });

  it("renders malicious and unknown markup as plain text without elements or handlers", () => {
    const document = new FakeDocument();
    const paragraph = document.createElement("p");
    const payload =
      '<img src=x onerror="window.pwned=1"><script>alert(1)</script><b onclick="x">bold</b><span>tail</span>';
    appendRichText(paragraph as unknown as Node, payload, asDocument(document));

    expect(document.created).toEqual(["p"]);
    expect(paragraph.childNodes.every((child) => child instanceof FakeText)).toBe(true);
    expect(paragraph.textContent).toBe(payload);
  });

  it("keeps text when tags are unclosed or mismatched", () => {
    const document = new FakeDocument();
    const paragraph = document.createElement("p");
    appendRichText(paragraph as unknown as Node, "<b>one <code>two</b> three", asDocument(document));

    expect(paragraph.textContent).toBe("one two</b> three");
    expect(tagOf(paragraph.childNodes[0])).toBe("b");
    expect(tagOf((paragraph.childNodes[0] as FakeElement).childNodes[1])).toBe("code");
  });
});

describe("guide rendering", () => {
  it("renders the quick guide with safe inline markup", () => {
    const document = new FakeDocument();
    const host = document.createElement("div");
    const app = {
      t: (key: string) =>
        key === "guide.doubleClick" ? "<b>Double-click</b> a cell or <code>label</code>" : `plain ${key}`,
    } as unknown as AppContext;

    renderGuide(app, asElement(host));

    const list = host.childNodes[0] as FakeElement;
    expect(list.className).toBe("guide");
    expect(list.childNodes).toHaveLength(9);
    const first = list.childNodes[0] as FakeElement;
    expect(first.tagName).toBe("p");
    expect(tagOf(first.childNodes[0])).toBe("b");
    expect(tagOf(first.childNodes[2])).toBe("code");
    expect(first.textContent).toBe("Double-click a cell or label");
    expect(document.created).not.toContain("img");
    expect(document.created).not.toContain("script");
  });

  it("renders the plugin guide list entries with safe code markup", () => {
    const document = new FakeDocument();
    const host = document.createElement("div");
    const app = {
      version: "1.0.0",
      t: (key: string) => {
        if (key === "guide.plugins.api.commands") return "<code>commands.register</code>: commands";
        if (key === "guide.plugins.api.menu") return '<img src=x onerror="alert(1)">';
        return `text ${key}`;
      },
      toast: { show: () => undefined },
    } as unknown as AppContext;

    renderPluginGuide(app, asElement(host));

    const root = host.childNodes[0] as FakeElement;
    expect(root.className).toBe("doc");
    const lists = root.all().filter((element) => element.tagName === "ul");
    expect(lists).toHaveLength(2);
    const list = lists[0]!;
    expect(list.childNodes).toHaveLength(10);
    const first = list.childNodes[0] as FakeElement;
    const code = first.childNodes[0] as FakeElement;
    expect(code.tagName).toBe("code");
    expect(code.textContent).toBe("commands.register");
    expect(first.textContent).toBe("commands.register: commands");
    const second = list.childNodes[1] as FakeElement;
    expect(second.childNodes.every((child) => child instanceof FakeText)).toBe(true);
    expect(second.textContent).toBe('<img src=x onerror="alert(1)">');
    expect(document.created).not.toContain("img");
    expect(document.created).not.toContain("script");
  });
});
