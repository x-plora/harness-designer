import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import type {
  DesktopCloseRequest,
  DesktopFileBridge,
  DesktopFileCheckpoint,
  DesktopTabStartup,
  DesktopTabsBridge,
} from "@/app/desktop";
import {
  createDesktopInputLock,
  decodeDesktopRecovery,
  encodeDesktopRecovery,
  restoredCheckpoint,
  startDesktopSession,
} from "@/app/desktop-session";
import { emptyDoc } from "@/core/doc";
import { Store } from "@/core/store";
import type { FileSession } from "@/io/filesession";
import { DOC_KEY } from "@/io/storage";
import { attachKeyboard } from "@/ui/keyboard";

const clean: DesktopFileCheckpoint = { attached: false, dirty: false, stale: false, requiresNewCopy: false };

describe("desktop recovery format", () => {
  it("round-trips the drawing and checkpoint together, preserving the accepted revision", () => {
    const doc = emptyDoc();
    doc.meta.title = "Unsaved harness";
    const checkpoint = {
      attached: true,
      dirty: true,
      stale: true,
      requiresNewCopy: true,
      acceptedRevision: "rev-1",
    };
    expect(decodeDesktopRecovery(encodeDesktopRecovery(doc, checkpoint))).toEqual({ doc, checkpoint });
  });

  it("preserves plain Step 1 recovery and valid documents with unreadable checkpoint data", () => {
    const doc = emptyDoc();
    expect(decodeDesktopRecovery(JSON.stringify(doc))).toEqual({
      doc,
      checkpoint: { ...clean, dirty: true },
    });
    expect(decodeDesktopRecovery(JSON.stringify({ recoveryVersion: 1, doc, checkpoint: null }))).toEqual({
      doc,
      checkpoint: { ...clean, dirty: true },
    });
    expect(decodeDesktopRecovery("{")).toBeNull();
  });

  it("uses the recovery revision instead of replacing it with a newer native binding revision", () => {
    const startup: DesktopTabStartup = { kind: "restore", sourceState: { revision: "new", protected: true } };
    expect(
      restoredCheckpoint(startup, { ...clean, attached: true, dirty: true, acceptedRevision: "old" }),
    ).toEqual({
      ...clean,
      attached: true,
      dirty: true,
      requiresNewCopy: true,
      acceptedRevision: "old",
    });
    expect(restoredCheckpoint(startup)).toEqual({
      ...clean,
      attached: true,
      requiresNewCopy: true,
      acceptedRevision: "new",
    });
  });
});

type CloseResult = Parameters<DesktopTabsBridge["closeResult"]>[0];

function fixture(startup: DesktopTabStartup) {
  const store = new Store();
  let checkpoint = { ...clean };
  let fileChange = () => {};
  let prepareClose: ((request: DesktopCloseRequest) => void) | undefined;
  let closeAborted: ((requestId: string) => void) | undefined;
  let acknowledge: ((result: CloseResult) => void) | undefined;
  let inputBlocked = false;
  const file: FileSession = {
    get attached() {
      return checkpoint.attached;
    },
    get name() {
      return checkpoint.attached ? "harness.json" : null;
    },
    get stale() {
      return checkpoint.stale;
    },
    get requiresNewCopy() {
      return checkpoint.requiresNewCopy;
    },
    get autosaving() {
      return checkpoint.attached && !checkpoint.stale && !checkpoint.requiresNewCopy;
    },
    supported: true,
    queueAutosave: vi.fn(),
    flush: vi.fn(async () => {}),
    onChange: (listener) => {
      fileChange = listener;
      return () => {};
    },
    captureCheckpoint: () => ({ ...checkpoint }),
    restoreUnlinkedDirty: (dirty) => {
      checkpoint.dirty = dirty;
    },
    restoreHandle: vi.fn<FileSession["restoreHandle"]>((_handle, doc, recovered) => {
      checkpoint = { ...recovered };
      store.load(doc);
      return Promise.resolve(true);
    }),
    openHandle: vi.fn(async () => {}),
    open: vi.fn(async () => {}),
    save: vi.fn(async () => {}),
    saveAs: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    detach: vi.fn(),
  };
  const dialogs = { choose: vi.fn<() => Promise<"save" | "discard" | null>>() };
  const toast = { show: vi.fn(), error: vi.fn() };
  const app = {
    store,
    file,
    get doc() {
      return store.doc;
    },
    dialogs,
    toast,
    t: (key: string) => key,
  } as unknown as AppContext;
  const tabs: DesktopTabsBridge = {
    startup: vi.fn(() => Promise.resolve(startup)),
    newTab: vi.fn(async () => {}),
    open: vi.fn(async () => {}),
    updateState: vi.fn(async () => {}),
    onActivate: () => () => {},
    onPrepareClose: (listener) => {
      prepareClose = listener;
      return () => {};
    },
    onCloseAborted: (listener) => {
      closeAborted = listener;
      return () => {};
    },
    closeResult: vi.fn<DesktopTabsBridge["closeResult"]>((result) => {
      acknowledge?.(result);
      return Promise.resolve();
    }),
  };

  const start = () =>
    startDesktopSession({
      app,
      file,
      files: {} as DesktopFileBridge,
      tabs,
      tabId: "test",
      onActivate: () => {},
      beforeClose: () => {},
      setInputBlocked: (blocked) => {
        inputBlocked = blocked;
      },
    });
  const request = (reason: DesktopCloseRequest["reason"], requestId: string) =>
    prepareClose?.({ requestId, reason });
  const close = (reason: DesktopCloseRequest["reason"], requestId = "close") =>
    new Promise<CloseResult>((resolve) => {
      acknowledge = resolve;
      request(reason, requestId);
    });
  return {
    store,
    file,
    dialogs,
    toast,
    tabs,
    start,
    close,
    request,
    abort: (requestId: string) => closeAborted?.(requestId),
    isBlocked: () => inputBlocked,
    setCheckpoint(value: DesktopFileCheckpoint) {
      checkpoint = value;
      fileChange();
    },
  };
}

describe("desktop editor tab lifecycle", () => {
  let storage: Map<string, string>;
  let write: ReturnType<typeof vi.fn<(key: string, value: string) => void>>;
  const recovered = () => decodeDesktopRecovery(storage.get(DOC_KEY) ?? "");

  beforeEach(() => {
    vi.useFakeTimers();
    storage = new Map();
    write = vi.fn((key, value) => {
      storage.set(key, value);
    });
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: write });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not persist the initial Store while a source is being opened", async () => {
    const { file, store, setCheckpoint, start, isBlocked } = fixture({
      kind: "open",
      source: { token: "token", name: "harness.json" },
    });
    let loaded: (() => void) | undefined;
    vi.mocked(file.openHandle).mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        loaded = resolve;
      });
      const doc = emptyDoc();
      doc.meta.title = "Native drawing";
      store.load(doc);
      setCheckpoint({ ...clean, attached: true });
    });
    const starting = start();
    await Promise.resolve();
    expect(isBlocked()).toBe(true);
    expect(write).not.toHaveBeenCalled();
    loaded?.();
    await starting;
    expect(isBlocked()).toBe(false);
    expect(recovered()?.doc).toMatchObject({ meta: { title: "Native drawing" } });
  });

  it("retains recovered edits when closing is canceled, including a canceled Save As", async () => {
    const doc = emptyDoc();
    doc.meta.title = "Protected recovery";
    const checkpoint = {
      ...clean,
      attached: true,
      dirty: true,
      requiresNewCopy: true,
      acceptedRevision: "rev-1",
    };
    storage.set(DOC_KEY, encodeDesktopRecovery(doc, checkpoint));
    const { dialogs, file, store, start, close, isBlocked } = fixture({
      kind: "restore",
      source: { token: "token", name: "harness.json" },
    });
    await start();
    dialogs.choose.mockResolvedValueOnce(null).mockResolvedValueOnce("save").mockResolvedValueOnce("discard");
    expect(await close("tab")).toEqual({ requestId: "close", ready: false });
    expect(isBlocked()).toBe(false);
    expect(await close("tab")).toEqual({ requestId: "close", ready: false });
    expect(isBlocked()).toBe(false);
    expect(file.saveAs).toHaveBeenCalledOnce();
    expect(file.save).not.toHaveBeenCalled();
    expect(await close("tab")).toEqual({ requestId: "close", ready: true });
    expect(isBlocked()).toBe(true);
    expect(recovered()).toEqual({ doc: store.doc, checkpoint });
  });

  it("closes after a Save only if the resulting checkpoint is clean", async () => {
    const doc = emptyDoc();
    storage.set(DOC_KEY, encodeDesktopRecovery(doc, { ...clean, dirty: true }));
    const { dialogs, file, setCheckpoint, start, close } = fixture({ kind: "restore" });
    await start();
    dialogs.choose.mockResolvedValue("save");
    vi.mocked(file.save).mockImplementation(() => {
      setCheckpoint({ ...clean, attached: true, acceptedRevision: "saved" });
      return Promise.resolve();
    });
    expect(await close("tab")).toEqual({ requestId: "close", ready: true });
    expect(recovered()?.checkpoint).toEqual({ ...clean, attached: true, acceptedRevision: "saved" });
  });

  it("persists a newer accepted revision without a document edit and blocks closing the window if recovery fails", async () => {
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), { ...clean, dirty: true }));
    const { start, close, setCheckpoint, toast, isBlocked } = fixture({ kind: "restore" });
    await start();
    const checkpoint = { ...clean, attached: true, acceptedRevision: "accepted" };
    setCheckpoint(checkpoint);
    await vi.advanceTimersByTimeAsync(250);
    expect(recovered()?.checkpoint).toEqual(checkpoint);
    write.mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(await close("window")).toEqual({ requestId: "close", ready: false });
    expect(isBlocked()).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("desktop.tabs.recoveryFailed");
    expect(recovered()?.checkpoint).toEqual(checkpoint);
  });

  it("keeps accepted closes locked until the matching request is aborted", async () => {
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), clean));
    const { start, close, abort, isBlocked } = fixture({ kind: "restore" });
    await start();
    expect(await close("window", "first")).toEqual({ requestId: "first", ready: true });
    expect(isBlocked()).toBe(true);
    abort("wrong");
    expect(isBlocked()).toBe(true);
    abort("first");
    expect(isBlocked()).toBe(false);
    expect(await close("window", "second")).toEqual({ requestId: "second", ready: true });
    abort("first");
    expect(isBlocked()).toBe(true);
    abort("second");
    expect(isBlocked()).toBe(false);
  });

  it("does not acknowledge or relock a request aborted while its flush is pending", async () => {
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), clean));
    const { start, request, close, abort, isBlocked, file, tabs } = fixture({ kind: "restore" });
    await start();
    let finishFlush: (() => void) | undefined;
    vi.mocked(file.flush).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFlush = resolve;
        }),
    );
    request("window", "aborted");
    await Promise.resolve();
    expect(isBlocked()).toBe(true);
    abort("aborted");
    expect(isBlocked()).toBe(false);
    finishFlush?.();
    await Promise.resolve();
    expect(tabs.closeResult).not.toHaveBeenCalled();
    expect(isBlocked()).toBe(false);
    expect(await close("window", "next")).toEqual({ requestId: "next", ready: true });
    expect(isBlocked()).toBe(true);
  });

  it("ignores a late action from a confirmation whose native close was aborted", async () => {
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), { ...clean, dirty: true }));
    const { start, request, abort, isBlocked, dialogs, file, tabs } = fixture({ kind: "restore" });
    await start();
    let choose: ((answer: "save") => void) | undefined;
    dialogs.choose.mockImplementationOnce(
      () =>
        new Promise<"save">((resolve) => {
          choose = resolve;
        }),
    );
    request("tab", "confirm");
    await Promise.resolve();
    await Promise.resolve();
    expect(dialogs.choose).toHaveBeenCalledOnce();
    abort("confirm");
    expect(isBlocked()).toBe(false);
    choose?.("save");
    await Promise.resolve();
    expect(file.save).not.toHaveBeenCalled();
    expect(tabs.closeResult).not.toHaveBeenCalled();
    expect(isBlocked()).toBe(false);
  });

  it("releases a prepared editor if acknowledgement to Main fails", async () => {
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), clean));
    const { start, request, isBlocked, tabs } = fixture({ kind: "restore" });
    await start();
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.mocked(tabs.closeResult).mockRejectedValueOnce(new Error("IPC disconnected"));
      request("window", "failed-ack");
      await vi.waitFor(() => {
        expect(tabs.closeResult).toHaveBeenCalledOnce();
        expect(isBlocked()).toBe(false);
      });
    } finally {
      logger.mockRestore();
    }
  });
});

it("stops global keyboard handlers while the desktop editor is inert", () => {
  let keydown: ((event: KeyboardEvent) => void) | undefined;
  vi.stubGlobal("window", {
    addEventListener: (_type: string, listener: (event: KeyboardEvent) => void) => {
      keydown = listener;
    },
  });
  const matchShortcut = vi.fn();
  const app = { commands: { matchShortcut } } as unknown as AppContext;
  attachKeyboard(app, () => true);
  const stop = vi.fn();
  keydown?.({ stopImmediatePropagation: stop } as unknown as KeyboardEvent);
  expect(stop).toHaveBeenCalledOnce();
  expect(matchShortcut).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("keeps existing dialogs inert while leaving subsequent close confirmations usable", () => {
  class Element {
    inert = false;
    isConnected = true;
    focus = vi.fn();
  }
  const host = new Element();
  const previous = new Element();
  const alreadyInert = new Element();
  alreadyInert.inert = true;
  const existing = [previous, alreadyInert];
  vi.stubGlobal("HTMLElement", Element);
  vi.stubGlobal("document", { activeElement: previous, querySelectorAll: () => existing });
  try {
    const lock = createDesktopInputLock(host as unknown as HTMLElement);
    lock(true);
    expect(host.inert).toBe(true);
    expect(previous.inert).toBe(true);
    const confirmation = new Element();
    existing.push(confirmation);
    lock(true);
    expect(confirmation.inert).toBe(false);
    lock(false);
    expect(host.inert).toBe(false);
    expect(previous.inert).toBe(false);
    expect(previous.focus).toHaveBeenCalledOnce();
    expect(alreadyInert.inert).toBe(true);
    expect(confirmation.inert).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
