import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopPopupsBridge } from "@/app/desktop";
import type { PopupHost } from "@/ui/popup-host";
import { createDialogs, isDialogOpen, openDialog, waitForClosingDialogs } from "@/ui/dialogs";
import { createInput } from "@/ui/form-controls";

const { message, bridge, openPopup, focusedPopupDocument } = vi.hoisted(() => {
  const message = vi.fn<DesktopPopupsBridge["message"]>();
  const bridge: { popups: Pick<DesktopPopupsBridge, "message"> | undefined } = { popups: { message } };
  return {
    message,
    bridge,
    openPopup: vi.fn<typeof import("@/ui/popup-host").openPopup>(),
    focusedPopupDocument: vi.fn<() => Document | undefined>(),
  };
});

vi.mock("@/app/desktop", () => ({ desktopBridge: bridge }));
vi.mock("@/ui/popup-host", () => ({ openPopup, focusedPopupDocument }));

class ElementStub extends EventTarget {
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  className = "";
  disabled = false;
  inert = false;
  isConnected = true;
  tabIndex = 0;
  textContent = "";
  value = "";
  parent?: ElementStub;
  focus = vi.fn();
  select = vi.fn();

  constructor(
    readonly localName: string,
    readonly ownerDocument: DocumentStub,
  ) {
    super();
  }

  append(...children: ElementStub[]): void {
    for (const child of children) child.parent = this;
    this.children.push(...children);
  }

  insertRow(): ElementStub {
    const row = this.ownerDocument.createElement("tr");
    this.append(row);
    return row;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  hasAttribute(name: string): boolean {
    return name === "disabled" ? this.disabled : this.attributes.has(name);
  }

  closest(selector: string): ElementStub | null {
    if (selector === "[inert]" && this.inert) return this;
    return this.parent?.closest(selector) ?? null;
  }

  querySelectorAll(): ElementStub[] {
    return this.children.flatMap((child) => [child, ...child.querySelectorAll()]);
  }
}

class DocumentStub {
  activeElement: ElementStub | null = null;
  createElement = vi.fn((name: string) => new ElementStub(name, this));
}

function popupFixture() {
  const child = new DocumentStub();
  const root = child.createElement("div");
  const childWindow = new EventTarget();
  let closed!: () => void;
  let closeRequested!: () => void;
  let acknowledgeClose!: () => void;
  const close = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        acknowledgeClose = resolve;
      }),
  );
  const host = {
    id: "native",
    root,
    document: child,
    window: childWindow,
    close,
    focus: vi.fn(),
    setTitle: vi.fn(),
  } as unknown as PopupHost;
  openPopup.mockImplementationOnce(async (_request, handlers, render) => {
    closed = handlers.closed;
    closeRequested = handlers.closeRequested;
    await render(host);
    return host;
  });
  return {
    child,
    root,
    childWindow,
    close,
    requestClose: () => closeRequested(),
    closed: () => closed(),
    finishClose: () => {
      closed();
      acknowledgeClose();
    },
  };
}

const dialogs = createDialogs((key) => key);

function key(target: EventTarget, name: string, composing = false): Event {
  const event = Object.assign(new Event("keydown", { cancelable: true }), {
    key: name,
    isComposing: composing,
  });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.resetAllMocks();
  bridge.popups = { message };
  vi.stubGlobal("document", new DocumentStub());
});

afterEach(async () => {
  await waitForClosingDialogs();
  expect(isDialogOpen()).toBe(false);
  vi.unstubAllGlobals();
});

describe("desktop modal windows", () => {
  it("uses localized native captions, defaults and cancel indices", async () => {
    message.mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    expect(
      await dialogs.confirm({
        title: "Delete the connector",
        body: "Remove C1?",
        confirmLabel: "Delete",
        danger: true,
      }),
    ).toBe(false);
    expect(message.mock.calls[0]?.[0]).toEqual({
      title: "Delete the connector",
      message: "Remove C1?",
      buttons: ["Delete", "dialog.cancel"],
      type: "warning",
      defaultId: 0,
      cancelId: 1,
    });
    expect(
      await dialogs.choose({
        title: "Close",
        body: "Save this drawing?",
        choices: [
          { label: "Save", value: { save: true } },
          { label: "Discard", value: { save: false } },
        ],
        cancelLabel: "Continue editing",
      }),
    ).toEqual({ save: false });
    expect(message.mock.calls[1]?.[0]).toMatchObject({
      buttons: ["Save", "Discard", "Continue editing"],
      type: "question",
      defaultId: 0,
      cancelId: 2,
    });
    await dialogs.alert({ title: "Notice", body: "Finished" });
    expect(message.mock.calls[2]?.[0]).toMatchObject({
      buttons: ["dialog.ok"],
      type: "info",
      defaultId: 0,
      cancelId: 0,
    });
    expect(openPopup).not.toHaveBeenCalled();
  });

  it("preserves the full content of a scrollable report in a resizable window", async () => {
    const popup = popupFixture();
    const body = "Connector ABC-123 remains unchanged\n".repeat(3000);
    expect(body.length).toBeGreaterThan(80000);
    const report = dialogs.alert({ title: "Changes", body, scrollable: true });
    expect(message).not.toHaveBeenCalled();
    expect(openPopup.mock.calls[0]?.[0]).toMatchObject({
      kind: "dialog",
      title: "Changes",
      resizable: true,
    });
    expect(popup.root.children[0]?.textContent).toBe(body);
    popup.root.children[1]!.children[0]!.dispatchEvent(new Event("click"));
    await vi.waitFor(() => expect(popup.close).toHaveBeenCalledOnce());
    popup.finishClose();
    await expect(report).resolves.toBeUndefined();
  });

  it("waits for an in-flight native message and its accepted result before flushing", async () => {
    let answer!: (index: number) => void;
    message.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const apply = vi.fn();
    const confirmation = dialogs.confirm({ title: "Confirm", body: "Proceed?" }).then(apply);
    expect(isDialogOpen()).toBe(true);
    const flush = vi.fn(() => expect(apply).toHaveBeenCalledExactlyOnceWith(true));
    const waiting = waitForClosingDialogs().then(flush);
    // Main has already dismissed the native box and requested tab closure,
    // but the renderer has not yet received the user's answer.
    await Promise.resolve();
    expect(flush).not.toHaveBeenCalled();
    answer(0);
    await confirmation;
    await waiting;
    expect(flush).toHaveBeenCalledOnce();
  });

  it("releases a pending native message after failure and rejects invalid or missing IPC", async () => {
    let rejectMessage!: (reason: Error) => void;
    message.mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectMessage = reject)));
    const confirmation = dialogs.confirm({ title: "Confirm", body: "Proceed?" });
    const waiting = waitForClosingDialogs();
    rejectMessage(new Error("IPC message failed"));
    await expect(confirmation).rejects.toThrow("IPC message failed");
    await waiting;
    message.mockResolvedValueOnce(-1);
    await expect(dialogs.confirm({ title: "Confirm", body: "Proceed?" })).rejects.toThrow(
      "Invalid native dialog response",
    );
    bridge.popups = undefined;
    await expect(dialogs.alert({ title: "Notice", body: "Finished" })).rejects.toThrow(
      "Missing native popup bridge",
    );
    expect(openPopup).not.toHaveBeenCalled();
  });

  it("mounts prompt controls in the child document and waits for the accepted close before settling", async () => {
    const popup = popupFixture();
    const parent = document as unknown as DocumentStub;
    parent.activeElement = parent.createElement("button");
    const apply = vi.fn();
    const result = dialogs.prompt({ title: "Rename", label: "Name", value: "Before" }).then(apply);
    const body = popup.root.children[0]!;
    const input = body.children[0]!;
    const confirm = popup.root.children[1]!.children[1]!;
    await vi.waitFor(() => expect(input.focus).toHaveBeenCalledOnce());
    expect(input.ownerDocument).toBe(popup.child);
    expect(input.select).toHaveBeenCalledOnce();
    expect(confirm.ownerDocument).toBe(popup.child);
    input.value = " After ";
    confirm.dispatchEvent(new Event("click"));
    confirm.dispatchEvent(new Event("click"));
    expect(popup.close).toHaveBeenCalledOnce();
    expect(isDialogOpen()).toBe(true);
    const waited = vi.fn();
    const wait = waitForClosingDialogs().then(waited);
    await Promise.resolve();
    expect(apply).not.toHaveBeenCalled();
    expect(waited).not.toHaveBeenCalled();
    popup.finishClose();
    await result;
    await wait;
    expect(apply).toHaveBeenCalledExactlyOnceWith(" After ");
    expect(parent.activeElement.focus).toHaveBeenCalledOnce();
  });

  it("blocks invalid confirmation and all closing actions while locked, then cancels on X", async () => {
    const popup = popupFixture();
    let submit!: () => void;
    let cancel!: () => void;
    let canConfirm = false;
    const result = openDialog({
      title: "Edit",
      confirmLabel: "Apply",
      cancelLabel: "Cancel",
      extra: [{ label: "Clear", value: "" }],
      canConfirm: () => canConfirm,
      fillBody(body, submitAction, cancelAction) {
        submit = submitAction;
        cancel = cancelAction;
        body.append(createInput());
        return null;
      },
      confirmValue: () => "applied",
      cancelValue: () => null,
    });
    const body = popup.root.children[0]!;
    const actions = popup.root.children[1]!;
    const confirm = actions.children[2]!;
    expect(confirm.disabled).toBe(true);
    submit();
    expect(popup.close).not.toHaveBeenCalled();
    canConfirm = true;
    body.dispatchEvent(new Event("input"));
    expect(confirm.disabled).toBe(false);
    popup.root.inert = true;
    submit();
    cancel();
    popup.requestClose();
    key(popup.childWindow, "Escape");
    actions.children[1]!.dispatchEvent(new Event("click"));
    expect(popup.close).not.toHaveBeenCalled();
    await waitForClosingDialogs();
    popup.root.inert = false;
    popup.requestClose();
    await vi.waitFor(() => expect(popup.close).toHaveBeenCalledOnce());
    popup.finishClose();
    await expect(result).resolves.toBeNull();
  });

  it("keeps comparison rows and extra answers in a window, and respects composition on Escape", async () => {
    const popup = popupFixture();
    const choice = dialogs.choose({
      title: "Choose",
      body: "Compare",
      rows: [
        ["A", "B"],
        ["1", "2"],
      ],
      choices: [
        { label: "First", value: 1 },
        { label: "Second", value: 2 },
      ],
    });
    const table = popup.root.children[0]!.children[1]!;
    expect(table.ownerDocument).toBe(popup.child);
    expect(table.children[0]?.children[0]?.localName).toBe("th");
    expect(message).not.toHaveBeenCalled();
    key(popup.childWindow, "Escape", true);
    expect(popup.close).not.toHaveBeenCalled();
    const alternative = popup.root.children[1]!.children[1]!;
    alternative.dispatchEvent(new Event("click"));
    await vi.waitFor(() => expect(popup.close).toHaveBeenCalledOnce());
    popup.finishClose();
    await expect(choice).resolves.toBe(2);
  });

  it("keeps an outer form open while a body-only nested form is cancelled by Escape", async () => {
    const outer = popupFixture();
    const result = dialogs.prompt({ title: "Outer", label: "Name" });
    const outerInput = outer.root.children[0]!.children[0]!;
    await vi.waitFor(() => expect(outerInput.focus).toHaveBeenCalledOnce());
    outer.child.activeElement = outerInput;
    focusedPopupDocument.mockReturnValue(outer.child as unknown as Document);
    const inner = popupFixture();
    const nested = openDialog({
      title: "Inner",
      confirmLabel: "OK",
      bodyOnly: true,
      fillBody(body) {
        const input = createInput();
        body.append(input);
        return input;
      },
      confirmValue: () => true,
      cancelValue: () => false,
    });
    expect(inner.root.children).toHaveLength(1);
    key(inner.childWindow, "Escape");
    await vi.waitFor(() => expect(inner.close).toHaveBeenCalledOnce());
    inner.finishClose();
    await expect(nested).resolves.toBe(false);
    expect(isDialogOpen()).toBe(true);
    expect(outer.close).not.toHaveBeenCalled();
    expect(outerInput.focus).toHaveBeenCalledTimes(2);
    outer.requestClose();
    outer.finishClose();
    await expect(result).resolves.toBeNull();
  });

  it("rejects native mount and close failures without delivering an accepted action", async () => {
    openPopup.mockImplementationOnce((_request, handlers) => {
      handlers.closed();
      return Promise.reject(new Error("Mount failed"));
    });
    await expect(dialogs.prompt({ title: "Open", label: "Value" })).rejects.toThrow("Mount failed");
    const popup = popupFixture();
    popup.close.mockRejectedValueOnce(new Error("IPC close failed"));
    const result = dialogs.prompt({ title: "Open", label: "Value" });
    popup.root.children[1]!.children[1]!.dispatchEvent(new Event("click"));
    await expect(result).rejects.toThrow("IPC close failed");
    expect(popup.close).toHaveBeenCalledOnce();
  });
});
