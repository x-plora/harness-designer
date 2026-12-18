import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import {
  deepActiveElement,
  isActivationEvent,
  isComposingKey,
  isTypingEvent,
  isTypingTarget,
} from "@/ui/focus";
import { attachKeyboard } from "@/ui/keyboard";

class Control extends EventTarget {
  isContentEditable = false;
  type = "text";
  shadowRoot?: { activeElement: Control | null };

  constructor(readonly tagName: string) {
    super();
  }
}

function keyEvent(target: EventTarget | null, path: EventTarget[], fields: Partial<KeyboardEvent> = {}) {
  return {
    key: "Delete",
    target,
    composedPath: () => path,
    preventDefault: vi.fn(),
    ...fields,
  } as unknown as KeyboardEvent;
}

describe("keyboard ownership through shadow DOM", () => {
  beforeEach(() => vi.stubGlobal("HTMLElement", Control));
  afterEach(() => vi.unstubAllGlobals());

  it("finds the deeply focused editor and gives keys to the composed input target", () => {
    const input = new Control("INPUT");
    const custom = new Control("CUSTOM-CONTROL");
    custom.shadowRoot = { activeElement: input };
    const outer = new Control("CUSTOM-OUTER");
    outer.shadowRoot = { activeElement: custom };
    vi.stubGlobal("document", { activeElement: outer });

    expect(deepActiveElement()).toBe(input);
    expect(isTypingTarget(outer)).toBe(true);
    expect(isTypingEvent(keyEvent(outer, [input, custom, outer]))).toBe(true);
    expect(isTypingEvent(keyEvent(outer, [outer]))).toBe(true);
  });

  it("recognizes retargeted WA forms and distinguishes Enter activation from submitting text", () => {
    const input = new Control("WA-INPUT");
    const select = new Control("WA-SELECT");
    const checkbox = new Control("WA-CHECKBOX");
    const button = new Control("WA-BUTTON");
    const text = new Control("WA-TEXTAREA");
    const inner = new Control("INPUT");
    const textEvent = keyEvent(input, [inner, input], { key: "Enter" });
    expect(isTypingEvent(textEvent)).toBe(true);
    expect(isActivationEvent(textEvent)).toBe(false);
    for (const control of [select, checkbox, text]) {
      const event = keyEvent(control, [control], { key: "Enter" });
      expect(isTypingEvent(event)).toBe(true);
      expect(isActivationEvent(event)).toBe(true);
    }
    // Buttons keep their own activation without changing application shortcuts.
    const buttonEvent = keyEvent(button, [new Control("BUTTON"), button], { key: "Enter" });
    expect(isTypingEvent(buttonEvent)).toBe(false);
    expect(isActivationEvent(buttonEvent)).toBe(true);
  });

  it("leaves composition and form keys to their owners, but runs commands on the drawing", () => {
    let keydown: ((event: KeyboardEvent) => void) | undefined;
    vi.stubGlobal("window", {
      addEventListener: (_type: string, listener: (event: KeyboardEvent) => void) => {
        keydown = listener;
      },
    });
    const run = vi.fn();
    const matchShortcut = vi.fn(() => ({ id: "edit.delete" }));
    const app = { commands: { matchShortcut, run } } as unknown as AppContext;
    attachKeyboard(app);

    const opaqueHost = new Control("CUSTOM-FIELD");
    keydown?.(keyEvent(opaqueHost, [new Control("INPUT"), opaqueHost]));
    keydown?.(keyEvent(null, [], { isComposing: true }));
    keydown?.(keyEvent(null, [], { key: "Process" }));
    keydown?.(keyEvent(null, [], { keyCode: 229 }));
    expect(matchShortcut).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(isComposingKey(keyEvent(null, [], { keyCode: 229 }))).toBe(true);
    keydown?.(keyEvent(null, []));
    expect(run).toHaveBeenCalledWith("edit.delete");
  });
});
