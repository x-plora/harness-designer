import type { AppContext } from "./context";
import type {
  DesktopFileCheckpoint,
  DesktopFileBridge,
  DesktopTabStartup,
  DesktopTabsBridge,
} from "./desktop";
import { emptyDoc } from "@/core/doc";
import { EquipmentIntegrityError } from "@/core/equipment";
import { hasRevisionRelease, RevisionIntegrityError } from "@/core/production-revision";
import { sampleDoc } from "@/core/sample";
import type { HarnessDoc } from "@/core/types";
import { getLocale, onLocaleChange } from "@/i18n";
import { desktopFileHandle } from "@/io/desktop-files";
import { serializeDocCompact } from "@/io/file";
import type { FileSession } from "@/io/filesession";
import { readRecovery, recoveryDigest, writeRecovery } from "@/io/recovery";
import { DOC_KEY } from "@/io/storage";
import { startingCatalogs } from "@/ui/catalog";
import { waitForClosingDialogs } from "@/ui/dialogs";
import { deepActiveElement } from "@/ui/focus";
import { focusedPopupDocument, setPopupInputBlocked } from "@/ui/popup-host";
import { onThemeChange, resolvedTheme } from "@/ui/theme";
import type WaDialog from "@awesome.me/webawesome/dist/components/dialog/dialog.js";

interface Recovery {
  doc: unknown;
  checkpoint: DesktopFileCheckpoint;
}

const unknownCheckpoint: DesktopFileCheckpoint = {
  attached: false,
  dirty: true,
  stale: false,
  requiresNewCopy: false,
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function drawing(value: unknown): boolean {
  return (
    record(value) &&
    Array.isArray(value.nodes) &&
    Array.isArray(value.segments) &&
    Array.isArray(value.tables)
  );
}

/** Old single-tab desktop recovery entries were stored as plain drawing JSON. */
export function decodeDesktopRecovery(raw: string): Recovery | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!record(value)) return null;
  if (value.recoveryVersion === undefined) {
    return drawing(value) ? { doc: value, checkpoint: { ...unknownCheckpoint } } : null;
  }
  if (value.recoveryVersion !== 1 || !drawing(value.doc)) return null;
  const c = value.checkpoint;
  const checkpoint =
    record(c) &&
    typeof c.attached === "boolean" &&
    typeof c.dirty === "boolean" &&
    typeof c.stale === "boolean" &&
    typeof c.requiresNewCopy === "boolean"
      ? {
          attached: c.attached,
          dirty: c.dirty,
          stale: c.stale,
          requiresNewCopy: c.requiresNewCopy,
          ...(typeof c.acceptedRevision === "string" && { acceptedRevision: c.acceptedRevision }),
        }
      : { ...unknownCheckpoint };
  return { doc: value.doc, checkpoint };
}

export function encodeDesktopRecovery(doc: HarnessDoc, checkpoint: DesktopFileCheckpoint): string {
  const drawing: unknown = hasRevisionRelease(doc) ? JSON.parse(serializeDocCompact(doc)) : doc;
  return JSON.stringify({ recoveryVersion: 1, doc: drawing, checkpoint });
}

/** Close confirmations may open after locking; only dialogs already open belong to the lock. */
export function createDesktopInputLock(host: HTMLElement): (blocked: boolean, rescan?: boolean) => void {
  const dialogs = new Map<HTMLElement, boolean>();
  let previousFocus: HTMLElement | null = null;
  const lock = (element: HTMLElement): void => {
    if (!dialogs.has(element)) dialogs.set(element, element.inert);
    element.inert = true;
  };
  return (blocked, rescan = false) => {
    if (host.inert === blocked && !(blocked && rescan)) return;
    if (blocked) {
      if (!host.inert) {
        previousFocus = deepActiveElement(focusedPopupDocument() ?? document);
        host.inert = true;
      }
      for (const dialog of document.querySelectorAll<WaDialog>("wa-dialog")) {
        lock(dialog);
        // A modal opened with showModal() escapes the inert flag on ancestors
        // (including the web component host). Lock the native dialog itself.
        if (dialog.dialog) {
          lock(dialog.dialog);
        } else {
          // A newly mounted WA host may still be rendering its shadow root.
          void dialog.updateComplete
            .then(() => {
              if (dialogs.has(dialog) && dialog.dialog) lock(dialog.dialog);
            })
            .catch((err: unknown) => console.error("[harness desktop] failed to lock dialog", err));
        }
      }
      setPopupInputBlocked(true, rescan);
    } else {
      host.inert = false;
      for (const [dialog, inert] of dialogs) dialog.inert = inert;
      dialogs.clear();
      setPopupInputBlocked(false);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      previousFocus = null;
    }
  };
}

function emptyDrawing(app: AppContext): HarnessDoc {
  return { ...emptyDoc(), tables: startingCatalogs(app) };
}

/** The checkpoint belongs to its recovery copy, not to an independently newer binding. */
export function restoredCheckpoint(
  startup: DesktopTabStartup,
  recovery?: DesktopFileCheckpoint,
): DesktopFileCheckpoint {
  const requiresNewCopy = recovery?.requiresNewCopy === true || startup.sourceState?.protected === true;
  if (recovery) {
    return {
      ...recovery,
      attached: true,
      dirty: recovery.dirty || !recovery.attached,
      stale: recovery.stale || !recovery.attached,
      requiresNewCopy,
    };
  }
  return {
    attached: true,
    dirty: false,
    stale: false,
    requiresNewCopy,
    ...(startup.sourceState && { acceptedRevision: startup.sourceState.revision }),
  };
}

async function loadTab(
  app: AppContext,
  file: FileSession,
  files: DesktopFileBridge,
  tabs: DesktopTabsBridge,
  tabId: string,
): Promise<{ unreadable: boolean; raw: string | null }> {
  const { store, t, toast } = app;
  const startup = await tabs.startup();
  if (startup.kind === "new" || startup.kind === "sample") {
    store.load(startup.kind === "new" ? emptyDrawing(app) : sampleDoc(t), { reason: "init" });
    return { unreadable: false, raw: null };
  }
  if (startup.kind === "open" && startup.source) {
    await file.openHandle(desktopFileHandle(files, startup.source), startup.revision);
    if (!file.attached) store.load(emptyDrawing(app), { reason: "init" });
    return { unreadable: false, raw: null };
  }

  const raw = await readRecovery(DOC_KEY);
  const recovery = raw === null ? null : decodeDesktopRecovery(raw);
  const name = startup.sourceName ?? startup.source?.name ?? t("desktop.tabs.untitled");
  const recoveredWork = recovery !== null && (recovery.checkpoint.dirty || recovery.checkpoint.stale);
  let announcedRecovery = false;
  const unreadable = raw !== null && !recovery;
  if (unreadable) toast.error(t("desktop.tabs.restoreFailed", { name }));
  if (startup.source) {
    const restored = await file.restoreHandle(
      desktopFileHandle(files, startup.source),
      recovery?.doc,
      restoredCheckpoint(startup, recovery?.checkpoint),
      startup.revision,
    );
    if (restored) {
      if (recoveredWork && !file.stale) toast.show(t("desktop.tabs.recovered", { name }), { duration: 8000 });
      return { unreadable: false, raw };
    }
    if (file.attached) file.detach();
    if (!unreadable) toast.error(t("desktop.tabs.restoreFailed", { name }));
  } else if (startup.sourceName && recovery) {
    announcedRecovery = true;
    toast.show(t("desktop.tabs.sourceUnavailable", { name }), { duration: 8000 });
  } else if (!recovery && !unreadable && (tabId !== "main" || startup.sourceName)) {
    toast.error(t("desktop.tabs.restoreFailed", { name }));
  }

  if (recovery) {
    store.load(recovery.doc, { reason: "restore" });
    file.restoreUnlinkedDirty(recovery.checkpoint.dirty || recovery.checkpoint.attached);
    if (!announcedRecovery && recoveredWork) {
      toast.show(t("desktop.tabs.recovered", { name }), { duration: 8000 });
    }
  } else {
    store.load(
      tabId === "main" && raw === null && !startup.source && !startup.sourceName
        ? sampleDoc(t)
        : emptyDrawing(app),
      {
        reason: "init",
      },
    );
  }
  return { unreadable, raw };
}

interface DesktopSessionOptions {
  app: AppContext;
  file: FileSession;
  files: DesktopFileBridge;
  tabs: DesktopTabsBridge;
  tabId: string;
  onActivate(): void;
  beforeClose(): void;
  setInputBlocked(blocked: boolean, rescan?: boolean): void;
}

/** Installs tab-specific recovery after the document and its optional file binding are restored. */
export async function startDesktopSession({
  app,
  file,
  files,
  tabs,
  tabId,
  onActivate,
  beforeClose,
  setInputBlocked,
}: DesktopSessionOptions): Promise<void> {
  const { store, dialogs, t, toast } = app;
  let timer: number | undefined;
  let lastDigest: string | null = null;
  let lastState = "";
  let warned = false;
  let ready = false;
  let unreadableRecovery = false;
  let pendingClose: string | null = null;
  let persistVersion = 0;
  let writeChain: Promise<void> = Promise.resolve();
  const updateInput = (): void => setInputBlocked(!ready || pendingClose !== null);
  const releaseClose = (requestId: string): void => {
    if (pendingClose !== requestId) return;
    pendingClose = null;
    updateInput();
  };
  updateInput();

  const title = (): string => {
    const base =
      file.name ||
      store.doc.meta.partNumber.trim() ||
      store.doc.meta.title.trim() ||
      t("desktop.tabs.untitled");
    return file.revision ? `${base} · ${t("revision.readOnlyLabel", { id: file.revision })}` : base;
  };
  const publish = (checkpoint = file.captureCheckpoint()): void => {
    if (!ready) return;
    const state = {
      title: title(),
      attached: checkpoint.attached,
      dirty: checkpoint.dirty,
      stale: checkpoint.stale,
      requiresNewCopy: checkpoint.requiresNewCopy,
      ...(file.revision ? { revision: file.revision } : {}),
      locale: getLocale(),
      theme: resolvedTheme(),
      labels: {
        aria: t("desktop.tabs.aria"),
        new: t("cmd.new"),
        close: t("desktop.tabs.close", { name: "{name}" }),
        dirty: t("desktop.tabs.dirty"),
        stale: t("desktop.tabs.stale"),
        protectedSource: t("desktop.tabs.protectedSource"),
      },
    };
    const key = JSON.stringify(state);
    if (key === lastState) return;
    lastState = key;
    void tabs.updateState(state).catch((err: unknown) => {
      if (lastState === key) lastState = "";
      console.error("[harness desktop] failed to update tab state", err);
    });
  };

  const persist = (force = false): Promise<boolean> => {
    window.clearTimeout(timer);
    timer = undefined;
    const checkpoint = file.captureCheckpoint();
    publish(checkpoint);
    // Keep an unreadable old snapshot until the user actually edits the drawing.
    if (unreadableRecovery) return Promise.resolve(true);
    let text: string;
    try {
      text = encodeDesktopRecovery(store.doc, checkpoint);
    } catch (err) {
      console.error("[harness desktop] failed to encode recovery", err);
      if (!warned || force) toast.error(t("desktop.tabs.recoveryFailed"));
      warned = true;
      return Promise.resolve(false);
    }
    const digest = recoveryDigest(text);
    const version = ++persistVersion;
    const write = async (): Promise<boolean> => {
      if (version !== persistVersion && !force) return true;
      if (!force && digest === lastDigest) return true;
      const result = await writeRecovery(DOC_KEY, text);
      if (result !== "ok") {
        if (!warned || force) toast.error(t("desktop.tabs.recoveryFailed"));
        warned = true;
        return false;
      }
      lastDigest = digest;
      warned = false;
      return true;
    };
    const next = writeChain.then(write, write);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next.catch((err: unknown) => {
      console.error("[harness desktop] failed to save recovery", err);
      if (!warned || force) toast.error(t("desktop.tabs.recoveryFailed"));
      warned = true;
      return false;
    });
  };

  const schedule = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      void persist();
    }, 250);
  };

  const initialized = loadTab(app, file, files, tabs, tabId)
    .catch(async (err: unknown) => {
      console.error("[harness desktop] failed to restore tab", err);
      toast.error(
        err instanceof RevisionIntegrityError
          ? t("file.error.revisionIntegrity")
          : t("desktop.tabs.restoreFailed", { name: t("desktop.tabs.untitled") }),
      );
      const raw = await readRecovery(DOC_KEY);
      const recovery = raw === null ? null : decodeDesktopRecovery(raw);
      if (recovery) {
        if (file.attached) file.detach();
        try {
          store.load(recovery.doc, { reason: "restore" });
          file.restoreUnlinkedDirty(!store.readOnly);
        } catch (error) {
          if (error instanceof RevisionIntegrityError) toast.error(t("file.error.revisionIntegrity"));
          else if (!(error instanceof EquipmentIntegrityError)) throw error;
          store.load(emptyDrawing(app), { reason: "init" });
          return { unreadable: true, raw }; // do not overwrite the unreadable recovery entry
        }
      } else {
        store.load(emptyDrawing(app), { reason: "init" });
      }
      return { unreadable: raw !== null && !recovery, raw };
    })
    .then(async ({ unreadable, raw }) => {
      unreadableRecovery = unreadable;
      if (raw !== null) lastDigest = recoveryDigest(raw);
      ready = true;
      store.setPersister(() => {
        unreadableRecovery = false;
        file.queueAutosave();
        schedule();
      });
      file.onChange(schedule);
      onLocaleChange(() => publish());
      onThemeChange(() => publish());
      await persist();
      updateInput();
    });

  tabs.onActivate(() => {
    onActivate();
    publish();
  });
  tabs.onCloseAborted(releaseClose);
  tabs.onPrepareClose((request) => {
    void (async () => {
      if (pendingClose !== null) {
        if (pendingClose === request.requestId) return;
        await tabs.closeResult({ requestId: request.requestId, ready: false });
        return;
      }
      pendingClose = request.requestId;
      const current = (): boolean => pendingClose === request.requestId;
      let accepted = false;
      try {
        await initialized;
        if (!current()) return;
        beforeClose();
        if (!current()) return;
        updateInput();
        // A confirm action can already have been chosen when the native tab
        // close arrives. Settle that result and its application edits before
        // flushing recovery, even if the dialog is still animating away.
        await waitForClosingDialogs();
        if (!current()) return;
        // A settled choice may open a follow-up editor. It belongs to this
        // lock too, unlike the close confirmation created just below.
        setInputBlocked(true, true);
        await file.flush();
        if (!current()) return;
        if (request.reason === "window") {
          accepted = await persist(true);
        } else {
          const checkpoint = file.captureCheckpoint();
          if (!checkpoint.dirty && !checkpoint.stale) {
            accepted = true;
          } else {
            const choice = await dialogs.choose<"save" | "discard">({
              title: t("desktop.tabs.closeTitle"),
              body: t("desktop.tabs.closeBody", { name: title() }),
              choices: [
                { label: t("topbar.save"), value: "save" },
                { label: t("desktop.tabs.discard"), value: "discard" },
              ],
            });
            if (!current()) return;
            if (choice === "discard") accepted = true;
            if (choice === "save") {
              if (file.requiresNewCopy) await file.saveAs();
              else await file.save();
              if (!current()) return;
              const saved = file.captureCheckpoint();
              accepted = !saved.dirty && !saved.stale;
            }
          }
          // Keep the recovery copy until Main commits the removal of this tab.
          await persist();
        }
      } catch (err) {
        if (current()) {
          accepted = false;
          console.error("[harness desktop] failed to close tab", err);
          toast.error(t("desktop.tabs.recoveryFailed"));
        }
      } finally {
        if (current()) {
          if (!accepted) releaseClose(request.requestId);
          try {
            await tabs.closeResult({ requestId: request.requestId, ready: accepted });
          } catch (err) {
            releaseClose(request.requestId);
            console.error("[harness desktop] close acknowledgement failed", err);
          }
        }
      }
    })().catch((err: unknown) => console.error("[harness desktop] close acknowledgement failed", err));
  });

  await initialized;
}
