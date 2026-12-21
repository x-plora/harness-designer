import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeAllPanels, closePanel, initPanels, isPanelOpen, openPanel, refreshPanel } from "@/ui/panel";
import { openPopup, type PopupHost } from "@/ui/popup-host";

vi.mock("@/app/desktop", () => ({ isDesktop: true }));
vi.mock("@/ui/popup-host", () => ({ openPopup: vi.fn() }));

type PopupRequest = Parameters<typeof openPopup>;

interface PendingPopup {
  handlers: PopupRequest[1];
  render: PopupRequest[2];
  resolve: (host: PopupHost) => void;
  reject: (error: unknown) => void;
}

const pending: PendingPopup[] = [];

function fakeHost() {
  const body = { replaceChildren: vi.fn(), remove: vi.fn(), scrollTop: 0 };
  const root = { append: vi.fn(), setAttribute: vi.fn(), addEventListener: vi.fn(), inert: false };
  const close = vi.fn(async () => {});
  const focus = vi.fn(async () => {});
  const setTitle = vi.fn<PopupHost["setTitle"]>(async () => {});
  const host = {
    document: { createElement: () => body },
    root,
    close,
    focus,
    setTitle,
  } as unknown as PopupHost;
  return { host, body, root, close, focus, setTitle };
}

async function mount(index: number, popup = fakeHost()) {
  const request = pending[index]!;
  try {
    await request.render(popup.host);
    request.resolve(popup.host);
  } catch (error) {
    await popup.close();
    request.handlers.closed();
    request.reject(error);
  }
  await Promise.resolve();
  await Promise.resolve();
  return popup;
}

beforeEach(() => {
  pending.length = 0;
  vi.mocked(openPopup).mockImplementation(
    (_request, handlers, render) =>
      new Promise<PopupHost>((resolve, reject) => {
        pending.push({ handlers, render, resolve, reject });
      }),
  );
});

afterEach(() => {
  closeAllPanels();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("native panels", () => {
  it("uses the latest options when reopened before mounting and activates the mounted window", async () => {
    const first = vi.fn();
    const latest = vi.fn();
    const onOpen = vi.fn();
    openPanel({ id: "report", title: "First", render: first });
    expect(isPanelOpen("report")).toBe(true);
    openPanel({ id: "report", title: "Latest", render: latest, onOpen });
    expect(pending).toHaveLength(1);
    const popup = await mount(0);
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledWith(popup.body);
    expect(onOpen).toHaveBeenCalledWith(popup.body);
    expect(popup.setTitle).toHaveBeenCalledWith("Latest");
  });

  it("refreshes and activates in place, keeping the requested scroll position", async () => {
    const render = vi.fn();
    const refresh = vi.fn();
    const onClose = vi.fn();
    const options = { id: "report", title: "Report", render, refresh, onClose, preserveScroll: true };
    openPanel(options);
    const popup = await mount(0);
    popup.body.scrollTop = 42;
    refresh.mockImplementation(() => {
      popup.body.scrollTop = 0;
    });
    refreshPanel("report");
    expect(refresh).toHaveBeenCalledWith(popup.body);
    expect(popup.body.scrollTop).toBe(42);
    openPanel(options);
    expect(popup.focus).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledTimes(2);
    pending[0]!.handlers.closeRequested();
    pending[0]!.handlers.closed();
    expect(isPanelOpen("report")).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
    expect(popup.close).toHaveBeenCalledOnce();
    expect(popup.body.remove).toHaveBeenCalledOnce();
  });

  it("ignores callbacks of a cancelled pending window after reopening the same panel", async () => {
    const firstClose = vi.fn();
    const newClose = vi.fn();
    const firstRender = vi.fn();
    const newRender = vi.fn();
    openPanel({ id: "report", title: "First", render: firstRender, onClose: firstClose });
    closePanel("report");
    openPanel({ id: "report", title: "New", render: newRender, onClose: newClose });
    const newer = await mount(1);
    const older = await mount(0);
    expect(older.close).toHaveBeenCalledOnce();
    expect(firstClose).toHaveBeenCalledOnce();
    expect(firstRender).not.toHaveBeenCalled();
    pending[0]!.handlers.closeRequested();
    pending[0]!.handlers.closed();
    expect(isPanelOpen("report")).toBe(true);
    expect(newClose).not.toHaveBeenCalled();
    expect(newRender).toHaveBeenCalledWith(newer.body);
  });

  it("defers the window close request while the editor is locked", async () => {
    const onClose = vi.fn();
    openPanel({ id: "report", title: "Report", render: vi.fn(), onClose });
    const popup = await mount(0);
    popup.root.inert = true;
    pending[0]!.handlers.closeRequested();
    expect(isPanelOpen("report")).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    popup.root.inert = false;
    pending[0]!.handlers.closeRequested();
    expect(isPanelOpen("report")).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("reports a failed native open and clears the pending panel without rendering a fallback", async () => {
    vi.stubGlobal("window", new EventTarget());
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn();
    const onClose = vi.fn();
    const render = vi.fn();
    initPanels({} as HTMLElement, onError);
    openPanel({ id: "report", title: "Report", render, onClose });
    const failure = new Error("Cannot open window");
    pending[0]!.handlers.closed();
    pending[0]!.reject(failure);
    await Promise.resolve();
    await Promise.resolve();
    expect(isPanelOpen("report")).toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(failure);
    expect(consoleError).toHaveBeenCalled();
  });
});
