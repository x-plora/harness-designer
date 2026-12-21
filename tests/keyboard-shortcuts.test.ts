import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { emptyDoc } from "@/core/doc";
import { createCommandRegistry, registerBuiltinCommands } from "@/ui/commands";
import { openFind } from "@/ui/find";
import { attachKeyboard } from "@/ui/keyboard";
import * as panel from "@/ui/panel";

function keyEvent(key: string, code: string, modifiers: KeyboardEventInit = {}): KeyboardEvent {
  return Object.assign(new Event("keydown", { cancelable: true }), {
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  }) as unknown as KeyboardEvent;
}

function fixture() {
  const commands = createCommandRegistry();
  const save = vi.fn();
  const app = {
    commands,
    doc: emptyDoc(),
    file: { save },
    renderer: { requestRedraw: vi.fn() },
    store: { on: vi.fn() },
    t: (key: string) => key,
  } as unknown as AppContext;
  registerBuiltinCommands(app);
  return { app, commands, save };
}

class ElementStub extends EventTarget {
  get ownerDocument(): Document {
    return document;
  }
  isConnected = false;
  dataset = {};
  classList = { add: vi.fn() };
  append = vi.fn();
  appendChild = vi.fn();
  replaceChildren = vi.fn();
  setAttribute = vi.fn();
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("layout-independent command shortcuts", () => {
  it.each([
    ["o", "щ", "doc.open"],
    ["s", "ы", "doc.save"],
    ["z", "я", "edit.undo"],
    ["y", "н", "edit.redo"],
    ["c", "с", "edit.copy"],
    ["v", "м", "edit.paste"],
    ["f", "а", "edit.find"],
    ["h", "р", "edit.replace"],
    ["p", "з", "export.print"],
    ["k", "л", "app.palette"],
  ])("matches Ctrl/Cmd+%s under English and Russian layouts", (letter, russian, command) => {
    const { commands } = fixture();
    for (const key of [letter, russian]) {
      const code = `Key${letter.toUpperCase()}`;
      expect(commands.matchShortcut(keyEvent(key, code, { ctrlKey: true }))?.id).toBe(command);
      expect(commands.matchShortcut(keyEvent(key, code, { metaKey: true }))?.id).toBe(command);
    }
  });

  it("keeps single-key commands distinct from modified and shifted commands", () => {
    const { commands } = fixture();
    expect(commands.matchShortcut(keyEvent("и", "KeyB"))?.id).toBe("tool.branch");
    expect(commands.matchShortcut(keyEvent("а", "KeyF"))?.id).toBe("view.fit");
    expect(commands.matchShortcut(keyEvent("м", "KeyV"))?.id).toBe("view.cycle");
    expect(commands.matchShortcut(keyEvent("И", "KeyB", { shiftKey: true }))).toBeUndefined();
    expect(commands.matchShortcut(keyEvent("а", "KeyF", { altKey: true }))).toBeUndefined();
    expect(commands.matchShortcut(keyEvent("А", "KeyF", { ctrlKey: true, shiftKey: true }))).toBeUndefined();
    expect(commands.matchShortcut(keyEvent("Ы", "KeyS", { ctrlKey: true, shiftKey: true }))?.id).toBe(
      "doc.saveAs",
    );
    expect(commands.matchShortcut(keyEvent("Я", "KeyZ", { metaKey: true, shiftKey: true }))?.id).toBe(
      "edit.redo.alt",
    );
  });

  it("uses the physical letter even if a different Latin letter is reported", () => {
    const { commands } = fixture();
    expect(commands.matchShortcut(keyEvent("y", "KeyZ", { ctrlKey: true }))?.id).toBe("edit.undo");
    expect(commands.matchShortcut(keyEvent("z", "KeyY", { ctrlKey: true }))?.id).toBe("edit.redo");
    expect(commands.matchShortcut(keyEvent("f", "KeyU", { ctrlKey: true }))).toBeUndefined();
    expect(commands.matchShortcut(keyEvent("s", "Semicolon", { ctrlKey: true }))).toBeUndefined();
    expect(commands.matchShortcut(keyEvent("s", "", { ctrlKey: true }))?.id).toBe("doc.save");
  });

  it("keeps function keys, non-Latin plugin declarations and both symbol and physical zoom keys", () => {
    const { commands } = fixture();
    commands.register({
      id: "plugin.cyrillic",
      titleKey: "plugin.cyrillic",
      shortcut: "Ctrl+Ж",
      run: vi.fn(),
    });
    expect(commands.matchShortcut(keyEvent("ж", "Semicolon", { ctrlKey: true }))?.id).toBe("plugin.cyrillic");
    expect(commands.matchShortcut(keyEvent("F1", "F1"))?.id).toBe("app.guide");
    expect(commands.matchShortcut(keyEvent("Delete", "Delete"))?.id).toBe("edit.delete");
    expect(commands.matchShortcut(keyEvent("Backspace", "Backspace"))?.id).toBe("edit.delete.alt");
    for (const [key, code] of [
      ["+", "BracketRight"],
      ["=", "Equal"],
      ["^", "Equal"],
      ["+", "NumpadAdd"],
    ] as const) {
      expect(commands.matchShortcut(keyEvent(key, code))?.id).toBe("view.zoomIn");
    }
    for (const [key, code] of [
      ["-", "Slash"],
      ["-", "Minus"],
      ["'", "Minus"],
      ["-", "NumpadSubtract"],
    ] as const) {
      expect(commands.matchShortcut(keyEvent(key, code))?.id).toBe("view.zoomOut");
    }
    expect(commands.matchShortcut(keyEvent("+", "Equal", { shiftKey: true }))?.id).toBe("view.zoomIn");
    expect(commands.matchShortcut(keyEvent("+", "Equal", { ctrlKey: true }))).toBeUndefined();
  });

  it("executes a command through the window listener while preserving IME ownership", () => {
    const { app, save } = fixture();
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    vi.stubGlobal("HTMLElement", ElementStub);
    const detach = attachKeyboard(app);
    try {
      const composing = keyEvent("ы", "KeyS", { ctrlKey: true, isComposing: true });
      win.dispatchEvent(composing);
      expect(composing.defaultPrevented).toBe(false);
      expect(save).not.toHaveBeenCalled();
      const event = keyEvent("ы", "KeyS", { ctrlKey: true });
      win.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(save).toHaveBeenCalledOnce();
    } finally {
      detach();
    }
  });

  it("routes commands from a separate non-modal panel and detaches its listener on close", () => {
    const { app, save } = fixture();
    const owner = new EventTarget();
    const child = new EventTarget();
    vi.stubGlobal("window", owner);
    vi.stubGlobal("HTMLElement", ElementStub);
    let blocked = false;
    const detach = attachKeyboard(app, () => blocked, child as unknown as Window);
    try {
      owner.dispatchEvent(keyEvent("s", "KeyS", { ctrlKey: true }));
      expect(save).not.toHaveBeenCalled();

      child.dispatchEvent(keyEvent("s", "KeyS", { ctrlKey: true }));
      expect(save).toHaveBeenCalledOnce();

      blocked = true;
      child.dispatchEvent(keyEvent("s", "KeyS", { ctrlKey: true }));
      expect(save).toHaveBeenCalledOnce();

      blocked = false;
      detach();
      child.dispatchEvent(keyEvent("s", "KeyS", { ctrlKey: true }));
      expect(save).toHaveBeenCalledOnce();
    } finally {
      detach();
    }
  });
});

describe("find and replace shortcuts inside their fields", () => {
  it("switches modes with the physical F/H keys and leaves composition alone", () => {
    const { app } = fixture();
    const inputs: ElementStub[] = [];
    vi.stubGlobal("document", {
      createElement: (tag: string) => {
        const element = new ElementStub();
        if (tag === "wa-input") inputs.push(element);
        return element;
      },
      createElementNS: () => new ElementStub(),
      createTextNode: () => ({}),
    });
    let title = "";
    const open = vi.spyOn(panel, "openPanel").mockImplementation((options) => {
      inputs.length = 0;
      title = typeof options.title === "function" ? options.title() : options.title;
      const body = new ElementStub() as unknown as HTMLElement;
      options.render(body);
      options.onOpen?.(body);
    });
    openFind(app, "find");
    expect(title).toBe("find.titleFind");

    const composing = keyEvent("р", "KeyH", { ctrlKey: true, isComposing: true });
    inputs[0]!.dispatchEvent(composing);
    expect(composing.defaultPrevented).toBe(false);
    expect(open).toHaveBeenCalledOnce();

    const replace = keyEvent("р", "KeyH", { ctrlKey: true });
    inputs[0]!.dispatchEvent(replace);
    expect(replace.defaultPrevented).toBe(true);
    expect(title).toBe("find.title");

    const find = keyEvent("а", "KeyF", { metaKey: true });
    inputs[1]!.dispatchEvent(find);
    expect(find.defaultPrevented).toBe(true);
    expect(title).toBe("find.titleFind");
  });
});
