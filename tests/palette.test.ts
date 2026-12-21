import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppContext, Command } from "@/app/context";
import { createCatalogueSearch } from "@/ui/catalog";
import { openDialog } from "@/ui/dialogs";
import { closeCommandPalette, openCommandPalette } from "@/ui/palette";

vi.mock("@/ui/dialogs", () => ({ openDialog: vi.fn() }));
vi.mock("@/ui/catalog", () => ({ createCatalogueSearch: vi.fn() }));

class ElementStub extends EventTarget {
  get ownerDocument(): Document {
    return document;
  }
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  className = "";
  id = "";
  value = "";
  textContent = "";
  spellcheck = true;
  readonly classList = {
    add: (name: string) => {
      this.className += ` ${name}`;
    },
    toggle: (name: string, enabled: boolean) => {
      const classes = new Set(this.className.split(/\s+/).filter(Boolean));
      if (enabled) classes.add(name);
      else classes.delete(name);
      this.className = [...classes].join(" ");
    },
  };

  append(...children: ElementStub[]): void {
    this.children.push(...children);
  }

  replaceChildren(): void {
    this.children.length = 0;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
}

function key(panel: ElementStub, keyName: string, shiftKey = false, isComposing = false): Event {
  const event = Object.assign(new Event("keydown", { cancelable: true }), {
    key: keyName,
    shiftKey,
    isComposing,
    keyCode: 0,
  });
  panel.dispatchEvent(event);
  return event;
}

function fixture(deferred = false) {
  vi.clearAllMocks();
  vi.stubGlobal("document", { createElement: () => new ElementStub() });
  const input = new ElementStub();
  const body = new ElementStub();
  const updateSelection = vi.fn();
  vi.mocked(createCatalogueSearch).mockReturnValue({
    search: input as unknown as HTMLInputElement,
    updateSelection,
  });

  // Dialog settlement models the asynchronous hide transition. The first
  // accepted/cancelled result wins, but is delivered only after settlement.
  let settle: () => void = () => undefined;
  let mount: () => void = () => undefined;
  const cancel = vi.fn();
  const submit = vi.fn();
  vi.mocked(openDialog).mockImplementationOnce((config) => {
    let result: { value: unknown } | undefined;
    expect(config.bodyOnly).toBe(true);
    mount = () => {
      expect(
        config.fillBody(
          body as unknown as HTMLElement,
          () => {
            submit();
            if (!result && config.canConfirm?.() !== false) result = { value: config.confirmValue() };
          },
          () => {
            cancel();
            result ??= { value: config.cancelValue() };
          },
        ),
      ).toBe(input);
    };
    if (!deferred) mount();
    return new Promise((resolve) => {
      settle = () => resolve(result ? result.value : config.cancelValue());
    });
  });
  const run = vi.fn();
  const commands: Command[] = [
    { id: "open", titleKey: "Open file", shortcut: "Ctrl+O", run: vi.fn() },
    { id: "save", titleKey: "Save file", shortcut: "Ctrl+S", run: vi.fn() },
    { id: "new", titleKey: "New drawing", run: vi.fn() },
    { id: "hidden", titleKey: "Hidden", palette: false, run: vi.fn() },
    { id: "disabled", titleKey: "Disabled", enabled: () => false, run: vi.fn() },
  ];
  const app = {
    t: (name: string) => name,
    commands: { all: () => commands, run },
  } as unknown as AppContext;
  openCommandPalette(app);
  const query = (value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event("input"));
  };
  return {
    get panel() {
      return body.children[0]!;
    },
    get list() {
      return body.children[0]!.children[1]!;
    },
    mount,
    query,
    settle,
    run,
    cancel,
    submit,
    updateSelection,
  };
}

afterEach(() => {
  closeCommandPalette();
  vi.unstubAllGlobals();
});

describe("command palette", () => {
  it("filters available commands and accepts one selected command after the modal settles", async () => {
    const { panel, list, query, settle, run, submit, updateSelection } = fixture();
    expect(list.children).toHaveLength(3);
    expect(list.children[0]?.children[1]?.textContent).toBe("Ctrl+O");
    query("file");
    expect(list.children).toHaveLength(2);
    expect(list.children[0]?.attributes.get("aria-selected")).toBe("true");
    key(panel, "ArrowUp");
    expect(list.children[1]?.attributes.get("aria-selected")).toBe("true");
    key(panel, "Tab");
    expect(list.children[0]?.attributes.get("aria-selected")).toBe("true");
    key(panel, "End");
    expect(list.children[1]?.attributes.get("aria-selected")).toBe("true");
    expect(updateSelection).toHaveBeenCalled();
    key(panel, "Enter", false, true);
    expect(submit).not.toHaveBeenCalled();
    key(panel, "Enter");
    key(panel, "Enter");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();

    // A desktop close waits for the accepted dialog result.
    closeCommandPalette();
    settle();
    await Promise.resolve();
    expect(run).toHaveBeenCalledExactlyOnceWith("save");
  });

  it("cancels a palette with no matching command, including an attempted Enter", async () => {
    const { panel, list, query, settle, run, cancel, submit } = fixture();
    query("no match");
    expect(list.children[0]?.textContent).toBe("palette.empty");
    key(panel, "Enter");
    expect(submit).not.toHaveBeenCalled();
    closeCommandPalette();
    expect(cancel).toHaveBeenCalledOnce();
    settle();
    await Promise.resolve();
    expect(run).not.toHaveBeenCalled();
  });

  it("dismisses on Escape without accepting the highlighted command", async () => {
    const { panel, settle, run, cancel } = fixture();
    key(panel, "Escape");
    expect(cancel).toHaveBeenCalledOnce();
    settle();
    await Promise.resolve();
    expect(run).not.toHaveBeenCalled();
  });

  it("honors a close request before the native dialog body mounts", async () => {
    const { mount, settle, run, cancel } = fixture(true);
    closeCommandPalette();
    expect(cancel).not.toHaveBeenCalled();
    mount();
    expect(cancel).toHaveBeenCalledOnce();
    settle();
    await Promise.resolve();
    expect(run).not.toHaveBeenCalled();
  });
});
