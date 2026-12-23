import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import type {
  DesktopCloseRequest,
  DesktopFileBridge,
  DesktopFileCheckpoint,
  DesktopTabStartup,
  DesktopTabState,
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
import { readRecovery, RECOVERY_LOCALSTORAGE_LIMIT } from "@/io/recovery";
import { DOC_KEY } from "@/io/storage";
import { attachKeyboard } from "@/ui/keyboard";
import * as dialogLifecycle from "@/ui/dialogs";
import { createFakeIndexedDb } from "./fake-indexeddb";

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
  let lastState: DesktopTabState | undefined;
  const blockInput = vi.fn<(blocked: boolean, rescan?: boolean) => void>((blocked) => {
    inputBlocked = blocked;
  });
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
    get format() {
      return checkpoint.attached ? "hdraw" : null;
    },
    get revision() {
      return startup.revision ?? null;
    },
    get fileRevision() {
      return checkpoint.acceptedRevision ?? null;
    },
    status: () => ({
      dirty: checkpoint.dirty,
      paused: checkpoint.stale,
      pauseReason: checkpoint.stale ? "external" : null,
      autosaveFailed: false,
      savedAt: null,
    }),
    acceptPublishedRevision: vi.fn(() => Promise.resolve(true)),
    archiveState: vi.fn(() => undefined),
    supported: true,
    setArchiveState: vi.fn(),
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
    updateState: vi.fn((state: DesktopTabState) => {
      lastState = state;
      return Promise.resolve();
    }),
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
      setInputBlocked: blockInput,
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
    lastState: () => lastState,
    blockInput,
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

  const flush = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };
  const quotaError = (): Error => Object.assign(new Error("full"), { name: "QuotaExceededError", code: 22 });

  beforeEach(() => {
    vi.useFakeTimers();
    storage = new Map();
    write = vi.fn((key, value) => {
      storage.set(key, value);
    });
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: write,
      removeItem: (key: string) => storage.delete(key),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("passes a selected revision from startup to both open and restore", async () => {
    const open = fixture({
      kind: "open",
      source: { token: "token", name: "drawing.hdraw" },
      revision: "A",
    });
    await open.start();
    expect(open.file.openHandle).toHaveBeenCalledWith(expect.anything(), "A");
    expect(open.lastState()).toMatchObject({ revision: "A" });
    expect(open.lastState()?.title).toContain("revision.readOnlyLabel");

    const restored = fixture({
      kind: "restore",
      source: { token: "token", name: "drawing.hdraw" },
      sourceState: { revision: "rev-1", protected: true },
      revision: "A",
    });
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), clean));
    await restored.start();
    expect(restored.file.restoreHandle).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ requiresNewCopy: true }),
      "A",
    );
    expect(restored.lastState()).toMatchObject({ revision: "A" });
    expect(restored.lastState()?.title).toContain("revision.readOnlyLabel");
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

  it("preserves malformed equipment recovery until an explicit drawing edit", async () => {
    const raw = JSON.stringify({
      recoveryVersion: 1,
      doc: { ...emptyDoc(), equipment: [{ id: "incomplete" }] },
      checkpoint: { ...clean, dirty: true },
    });
    storage.set(DOC_KEY, raw);
    const { store, start, toast, isBlocked, setCheckpoint, close, abort } = fixture({ kind: "restore" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await start();
      expect(isBlocked()).toBe(false);
      expect(toast.error).toHaveBeenCalledWith("desktop.tabs.restoreFailed");
      expect(store.doc.equipment).toBeUndefined();
      expect(write).not.toHaveBeenCalled();
      setCheckpoint({ ...clean });
      await vi.advanceTimersByTimeAsync(250);
      await flush();
      expect(await close("window")).toEqual({ requestId: "close", ready: true });
      expect(storage.get(DOC_KEY)).toBe(raw);
      expect(write).not.toHaveBeenCalled();
      abort("close");
      expect(
        store.edit((doc) => {
          doc.meta.title = "New drawing";
        }),
      ).toBe(true);
      await vi.advanceTimersByTimeAsync(250);
      await flush();
      expect(recovered()?.doc).toMatchObject({ meta: { title: "New drawing" } });
      expect(storage.get(DOC_KEY)).not.toBe(raw);
    } finally {
      log.mockRestore();
    }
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
    await flush();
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
    await vi.waitFor(() => expect(file.flush).toHaveBeenCalledOnce());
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
    await vi.waitFor(() => expect(dialogs.choose).toHaveBeenCalledOnce());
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

  it("writes recovery to IndexedDB and migrates a legacy localStorage entry", async () => {
    const doc = emptyDoc();
    doc.meta.title = "Legacy recovery";
    storage.set(DOC_KEY, encodeDesktopRecovery(doc, { ...clean, dirty: false }));
    vi.stubGlobal("indexedDB", createFakeIndexedDb());
    const { start, store, setCheckpoint, toast } = fixture({ kind: "restore" });
    await start();
    expect(store.doc.meta.title).toBe("Legacy recovery");
    expect(storage.has(DOC_KEY)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalledWith("desktop.tabs.restoreFailed");
    expect(decodeDesktopRecovery((await readRecovery(DOC_KEY)) ?? "")?.doc).toMatchObject({
      meta: { title: "Legacy recovery" },
    });
    store.edit((current) => {
      current.meta.title = "Edited in IndexedDB";
    });
    setCheckpoint({ ...clean, dirty: true });
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(write).not.toHaveBeenCalled();
    expect(decodeDesktopRecovery((await readRecovery(DOC_KEY)) ?? "")?.doc).toMatchObject({
      meta: { title: "Edited in IndexedDB" },
    });
  });

  it("announces a restored recovery copy and what to check", async () => {
    const doc = emptyDoc();
    doc.meta.title = "Recovered copy";
    storage.set(DOC_KEY, encodeDesktopRecovery(doc, { ...clean, dirty: true }));
    const { start, store, toast } = fixture({ kind: "restore" });
    await start();
    expect(store.doc.meta.title).toBe("Recovered copy");
    expect(toast.show).toHaveBeenCalledWith("desktop.tabs.recovered", expect.any(Object));
  });

  it("reads legacy localStorage recovery when IndexedDB cannot be opened", async () => {
    const doc = emptyDoc();
    doc.meta.title = "Fallback recovery";
    const raw = encodeDesktopRecovery(doc, { ...clean, dirty: false });
    storage.set(DOC_KEY, raw);
    vi.stubGlobal("indexedDB", createFakeIndexedDb({ failOpen: new Error("unavailable") }));
    const { start, store } = fixture({ kind: "restore" });
    await start();
    expect(store.doc.meta.title).toBe("Fallback recovery");
    expect(storage.get(DOC_KEY)).toBeTruthy();
  });

  it("does not rewrite recovery when the compact digest and length are unchanged", async () => {
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), clean));
    const { start, setCheckpoint } = fixture({ kind: "restore" });
    await start();
    const writes = write.mock.calls.length;
    setCheckpoint({ ...clean });
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(write).toHaveBeenCalledTimes(writes);
  });

  it("serializes pending recovery writes and keeps the latest edit", async () => {
    let blockFirst = true;
    let release: (() => void) | undefined;
    const wait = (operation: "get" | "put" | "delete"): Promise<void> | undefined => {
      if (operation !== "put" || !blockFirst) return undefined;
      blockFirst = false;
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    vi.stubGlobal("indexedDB", createFakeIndexedDb({ wait }));
    const { start, store, setCheckpoint } = fixture({ kind: "new" });
    const starting = start();
    for (let turn = 0; turn < 20 && !release; turn++) await flush();
    expect(release).toBeDefined();
    store.edit((doc) => {
      doc.meta.title = "Latest edit";
    });
    setCheckpoint({ ...clean, dirty: true });
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    release?.();
    await starting;
    await flush();
    expect(decodeDesktopRecovery((await readRecovery(DOC_KEY)) ?? "")?.doc).toMatchObject({
      meta: { title: "Latest edit" },
    });
  });

  it("falls back to localStorage for a small recovery copy when IndexedDB is full", async () => {
    vi.stubGlobal(
      "indexedDB",
      createFakeIndexedDb({
        failWrite: (_key, value) => (value !== undefined ? quotaError() : null),
      }),
    );
    const { start, store, setCheckpoint, toast } = fixture({ kind: "new" });
    await start();
    store.edit((doc) => {
      doc.meta.title = "Small fallback";
    });
    setCheckpoint({ ...clean, dirty: true });
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(toast.error).not.toHaveBeenCalledWith("desktop.tabs.recoveryFailed");
    expect(write).toHaveBeenCalled();
    expect(recovered()?.doc).toMatchObject({ meta: { title: "Small fallback" } });
  });

  it("reports quota for a large recovery copy without writing localStorage", async () => {
    const title = "z".repeat(RECOVERY_LOCALSTORAGE_LIMIT + 1);
    const doc = emptyDoc();
    doc.meta.title = title;
    storage.set(DOC_KEY, encodeDesktopRecovery(doc, { ...clean, dirty: false }));
    vi.stubGlobal(
      "indexedDB",
      createFakeIndexedDb({
        failWrite: (_key, value) => (value !== undefined ? quotaError() : null),
      }),
    );
    const { start, store, setCheckpoint, toast } = fixture({ kind: "restore" });
    await start();
    store.edit((current) => {
      current.meta.title = `${current.meta.title}x`;
    });
    setCheckpoint({ ...clean, dirty: true });
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(toast.error).toHaveBeenCalledWith("desktop.tabs.recoveryFailed");
    expect(write).not.toHaveBeenCalled();
    expect(storage.get(DOC_KEY)).toBe(encodeDesktopRecovery(doc, { ...clean, dirty: false }));
  });

  it("settles a closing editor before flushing recovery and rescans follow-up dialogs", async () => {
    storage.set(DOC_KEY, encodeDesktopRecovery(emptyDoc(), clean));
    const { start, close, store, file, blockInput } = fixture({ kind: "restore" });
    await start();
    let settle!: () => void;
    const pending = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const waiting = vi.spyOn(dialogLifecycle, "waitForClosingDialogs").mockImplementationOnce(async () => {
      await pending;
      store.edit((doc) => {
        doc.meta.title = "Accepted before desktop close";
      }, "test-dialog");
    });
    try {
      const closing = close("window");
      await Promise.resolve();
      expect(blockInput).toHaveBeenLastCalledWith(true);
      expect(file.flush).not.toHaveBeenCalled();
      settle();
      expect(await closing).toEqual({ requestId: "close", ready: true });
      expect(blockInput).toHaveBeenLastCalledWith(true, true);
      expect(file.flush).toHaveBeenCalledOnce();
      expect(recovered()?.doc).toMatchObject({ meta: { title: "Accepted before desktop close" } });
    } finally {
      waiting.mockRestore();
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
    dialog = { inert: false };
  }
  const host = new Element();
  const previous = new Element();
  const alreadyInert = new Element();
  alreadyInert.inert = true;
  const existing = [previous, alreadyInert];
  vi.stubGlobal("HTMLElement", Element);
  const querySelectorAll = vi.fn(() => existing);
  vi.stubGlobal("document", { activeElement: previous, querySelectorAll });
  try {
    const lock = createDesktopInputLock(host as unknown as HTMLElement);
    lock(true);
    expect(querySelectorAll).toHaveBeenCalledWith("wa-dialog");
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

it("locks native top-layer dialogs, restores their prior inert state and rescans only on request", () => {
  class Element {
    inert = false;
    isConnected = true;
    focus = vi.fn();
    shadowRoot?: { activeElement: Element };
    dialog?: Element;
    constructor(readonly localName = "div") {}
  }
  const host = new Element();
  const previous = new Element("wa-dialog");
  const inner = new Element("dialog");
  const field = new Element("input");
  previous.dialog = inner;
  previous.shadowRoot = { activeElement: field };
  inner.inert = true;
  const existing = [previous];
  vi.stubGlobal("HTMLElement", Element);
  vi.stubGlobal("document", { activeElement: previous, querySelectorAll: () => existing });
  try {
    const lock = createDesktopInputLock(host as unknown as HTMLElement);
    lock(true);
    expect(previous.inert).toBe(true);
    const followup = new Element("wa-dialog");
    followup.dialog = new Element("dialog");
    existing.push(followup);
    lock(true, true);
    expect(followup.inert).toBe(true);
    expect(followup.dialog.inert).toBe(true);
    const confirmation = new Element("wa-dialog");
    confirmation.dialog = new Element("dialog");
    existing.push(confirmation);
    lock(true);
    expect(confirmation.inert).toBe(false);
    expect(confirmation.dialog.inert).toBe(false);
    lock(false);
    expect(host.inert).toBe(false);
    expect(previous.inert).toBe(false);
    expect(inner.inert).toBe(true);
    expect(followup.dialog.inert).toBe(false);
    expect(followup.inert).toBe(false);
    expect(field.focus).toHaveBeenCalledOnce();
    expect(previous.focus).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("also locks a native dialog rendered just after its host was locked", async () => {
  class Element {
    inert = false;
    isConnected = true;
    focus = vi.fn();
    dialog?: Element;
    updateComplete?: Promise<boolean>;
    constructor(readonly localName = "div") {}
  }
  const host = new Element();
  const modal = new Element("wa-dialog");
  let rendered!: (value: boolean) => void;
  modal.updateComplete = new Promise((resolve) => {
    rendered = resolve;
  });
  vi.stubGlobal("HTMLElement", Element);
  vi.stubGlobal("document", { activeElement: null, querySelectorAll: () => [modal] });
  try {
    const lock = createDesktopInputLock(host as unknown as HTMLElement);
    lock(true);
    expect(modal.inert).toBe(true);
    modal.dialog = new Element("dialog");
    rendered(true);
    await modal.updateComplete;
    expect(modal.dialog.inert).toBe(true);
    lock(false);
    expect(modal.dialog.inert).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
