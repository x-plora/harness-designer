import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopPopupRequest } from "@/app/desktop";
import {
  activePopupDocument,
  focusedPopupDocument,
  onPopupDocumentsChange,
  openPopup,
  popupDocuments,
  setPopupInputBlocked,
  type PopupHost,
} from "@/ui/popup-host";

const { bridge, requests, closures } = vi.hoisted(() => ({
  requests: new Set<(id: string) => void>(),
  closures: new Set<(id: string) => void>(),
  bridge: {
    prepare: vi.fn<(request: DesktopPopupRequest) => Promise<void>>(),
    show: vi.fn<(id: string) => Promise<void>>(),
    close: vi.fn<(id: string) => Promise<void>>(),
    focus: vi.fn<(id: string) => Promise<void>>(),
    setTitle: vi.fn<(id: string, title: string) => Promise<void>>(),
    onCloseRequested: vi.fn<(handler: (id: string) => void) => () => void>(),
    onClosed: vi.fn<(handler: (id: string) => void) => () => void>(),
  },
}));

vi.mock("@/app/desktop", () => ({ desktopBridge: { popups: bridge } }));
vi.mock("@/ui/theme", () => ({
  applyThemeToDocument: vi.fn(),
  resolvedTheme: () => "light",
  onThemeChange: () => () => {},
}));

function emitClosed(id: string): void {
  for (const handler of closures) handler(id);
}

function subscribe(listeners: Set<(id: string) => void>, handler: (id: string) => void): () => void {
  listeners.add(handler);
  return () => listeners.delete(handler);
}

const createChild = (inert = false) => {
  const root = { inert, className: "", ownerDocument: undefined as unknown };
  const document = {
    URL: "harness://app/popup.html",
    readyState: "complete",
    documentElement: { dataset: { popupReady: "true" }, lang: "" },
    getElementById: () => root,
    hasFocus: vi.fn(() => false),
    title: "",
  };
  root.ownerDocument = document;
  return Object.assign(new EventTarget(), { document, closed: false, root });
};

const openWindow = vi.fn();
const makeHandlers = () => ({ closeRequested: vi.fn(), closed: vi.fn() });

function defer(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("desktop popup host", () => {
  const opened: PopupHost[] = [];

  async function mount(kind: DesktopPopupRequest["kind"], inert = false) {
    const child = createChild(inert);
    openWindow.mockReturnValueOnce(child);
    const handlers = makeHandlers();
    const host = await openPopup({ kind, title: "Test" }, handlers, () => {});
    opened.push(host);
    return { child, handlers, host };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    requests.clear();
    closures.clear();
    bridge.prepare.mockResolvedValue(undefined);
    bridge.show.mockResolvedValue(undefined);
    bridge.close.mockImplementation((id) => {
      emitClosed(id);
      return Promise.resolve();
    });
    bridge.onCloseRequested.mockImplementation((handler) => subscribe(requests, handler));
    bridge.onClosed.mockImplementation((handler) => subscribe(closures, handler));
    vi.stubGlobal("window", { open: openWindow });
  });

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((host) => host.close()));
    setPopupInputBlocked(false);
    vi.unstubAllGlobals();
  });

  it("locks pending popups, respects the close confirmation, and restores original inert flags", async () => {
    const pending = defer();
    bridge.prepare.mockReturnValueOnce(pending.promise);
    const child = createChild();
    openWindow.mockReturnValueOnce(child);
    const panel = openPopup({ kind: "panel", title: "Panel" }, makeHandlers(), () => {});
    setPopupInputBlocked(true);
    pending.resolve();
    const host = await panel;
    opened.push(host);
    expect(child.root.inert).toBe(true);

    const confirmation = await mount("dialog");
    const alreadyInert = await mount("panel", true);
    expect(confirmation.child.root.inert).toBe(false);
    setPopupInputBlocked(true, true);
    expect(confirmation.child.root.inert).toBe(true);

    setPopupInputBlocked(false);
    expect(child.root.inert).toBe(false);
    expect(confirmation.child.root.inert).toBe(false);
    expect(alreadyInert.child.root.inert).toBe(true);
  });

  it("releases a prepared native window when the child cannot be opened", async () => {
    openWindow.mockReturnValueOnce(null);
    const handlers = makeHandlers();
    await expect(openPopup({ kind: "dialog", title: "Test" }, handlers, () => {})).rejects.toThrow(
      "could not be opened",
    );
    const request = bridge.prepare.mock.calls[0]?.[0];
    expect(bridge.close).toHaveBeenCalledExactlyOnceWith(request?.id);
    expect(bridge.show).not.toHaveBeenCalled();
    expect(handlers.closed).toHaveBeenCalledTimes(1);
    expect(popupDocuments()).toEqual([]);
    expect(closures.size).toBe(0);
    expect(requests.size).toBe(0);
  });

  it("propagates a mount failure and disposes the child without showing it", async () => {
    openWindow.mockReturnValueOnce(createChild());
    const failure = new Error("render failed");
    await expect(
      openPopup({ kind: "panel", title: "Test" }, makeHandlers(), () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(bridge.close).toHaveBeenCalledTimes(1);
    expect(bridge.show).not.toHaveBeenCalled();
    expect(popupDocuments()).toEqual([]);
  });

  it("shares concurrent close calls and handles the native close event exactly once", async () => {
    const { host, handlers } = await mount("dialog");
    const pending = defer();
    bridge.close.mockReturnValueOnce(pending.promise);
    const closing = host.close();
    expect(host.close()).toBe(closing);
    for (const handler of requests) handler(host.id);
    expect(handlers.closeRequested).not.toHaveBeenCalled();
    emitClosed(host.id);
    pending.resolve();
    await closing;
    await host.close();
    expect(handlers.closed).toHaveBeenCalledTimes(1);
    expect(bridge.close).toHaveBeenCalledExactlyOnceWith(host.id);
    expect(popupDocuments()).toEqual([]);
  });

  it("targets modal feedback and removes natively closed windows from document routing", async () => {
    const panel = await mount("panel");
    panel.child.document.hasFocus.mockReturnValue(true);
    const listener = vi.fn();
    const unsubscribe = onPopupDocumentsChange(listener);
    expect(focusedPopupDocument()).toBe(panel.host.document);
    const dialog = await mount("dialog");
    expect(activePopupDocument()).toBe(dialog.host.document);
    expect(popupDocuments()).toEqual([panel.host.document, dialog.host.document]);
    emitClosed(dialog.host.id);
    expect(listener).toHaveBeenCalled();
    expect(activePopupDocument()).toBe(panel.host.document);
    expect(popupDocuments()).toEqual([panel.host.document]);
    unsubscribe();
  });
});
