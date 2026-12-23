/**
 * The drawing and its file, working together.
 *
 * `DiskFile` moves text; this decides when. It is where the rules live that
 * keep an autosave from doing damage:
 *
 * - edits are written a moment after they stop, never in the middle of a drag;
 * - a file changed from outside is never overwritten by an autosave: the
 *   writing stops, the Reload button lights up, and the person decides;
 * - a drawing that stops being the file's (new, sample) is unlinked first, or
 *   the next autosave would replace the file with something unrelated;
 * - undoing past a Reload, however it is done, does not write the drawing it
 *   replaced back over the file;
 * - the source of a migrated drawing stays read-only until saved as a new copy;
 * - writes go one at a time, in order, and a failed Save says so.
 */
import type { DialogsApi, FileApi, FilePauseReason, FileStatus, ToastApi } from "@/app/context";
import type { DesktopFileCheckpoint } from "@/app/desktop";
import { hasRevisionRelease, RevisionIntegrityError } from "@/core/production-revision";
import { Store } from "@/core/store";
import { DOC_VERSION } from "@/core/types";
import type { MessageKey, Translate } from "@/i18n";
import { DrawingArchiveError } from "../../shared/drawing-archive.mjs";
import { DrawingTooLargeError } from "../../shared/limits.mjs";
import { DiskFile, DiskFileError } from "./diskfile";
import type { DiskFileProblem, FileHandleLike, FilePlatform } from "./diskfile";
import {
  documentFileName,
  drawingBytes,
  readDrawingBytes,
  readDrawingRevisionBytes,
  saveDocToFile,
  serializeDocCompact,
} from "./file";
import type { DrawingArchiveState, DrawingFileFormat } from "./file";
import { ReloadGuard } from "./reloadguard";
import { createWriteQueue } from "./writequeue";

/** Quiet time after the last edit before it is written. */
const AUTOSAVE_MS = 700;

export interface FileSessionOptions {
  store: Store;
  toast: ToastApi;
  dialogs: DialogsApi;
  t: Translate;
  platform?: FilePlatform;
  openInTab?(): Promise<void>;
  /** how a document is opened where the browser cannot keep a link to the file */
  openWithoutLink(): void;
}

export interface FileSession extends FileApi {
  readonly requiresNewCopy: boolean;
  readonly format: DrawingFileFormat | null;
  readonly revision: string | null;
  readonly fileRevision: string | null;
  /** current save state, safe to read from the interface */
  status(): FileStatus;
  /** called after every change to the drawing */
  queueAutosave(): void;
  flush(): Promise<void>;
  openHandle(handle: FileHandleLike, revision?: string): Promise<void>;
  captureCheckpoint(): DesktopFileCheckpoint;
  restoreHandle(
    handle: FileHandleLike,
    recoveredDoc: unknown,
    checkpoint: DesktopFileCheckpoint,
    revision?: string,
  ): Promise<boolean>;
  restoreUnlinkedDirty(dirty: boolean): void;
  acceptPublishedRevision(fileRevision: string): Promise<boolean>;
  /**
   * Archive entries to carry into the next Save As or download. Used by the
   * browser fallback after opening `.hdraw` and by revision drafts (F1c).
   */
  setArchiveState(state: DrawingArchiveState | null): void;
  archiveState(): DrawingArchiveState | undefined;
}

const isLegacy = (parsed: unknown): boolean => {
  const version =
    typeof parsed === "object" && parsed !== null && "version" in parsed ? parsed.version : undefined;
  return typeof version !== "number" || version < DOC_VERSION;
};

const FILE_ERROR_KEYS: Record<DiskFileProblem, MessageKey> = {
  permission: "file.error.permission",
  "no-file": "file.error.noFile",
  "migrated-save-as": "file.error.migratedSaveAs",
  "folder-unavailable": "file.error.folderUnavailable",
  stale: "file.error.stale",
  "not-found": "file.error.notFound",
  exists: "file.error.exists",
  invalid: "file.error.invalid",
  "too-large": "file.error.tooLarge",
  io: "file.error.io",
};

const ARCHIVE_ERROR_KEYS: Record<string, MessageKey> = {
  "unsupported-version": "file.error.archiveVersion",
  "invalid-asset": "file.error.archiveAsset",
  "invalid-revision": "file.error.archiveRevision",
};

/** Localize file failures by their stable code rather than the browser or main-process message. */
export function describeFileError(err: unknown, t: Translate): string {
  if (err instanceof RevisionIntegrityError) return t("file.error.revisionIntegrity");
  if (
    err instanceof DrawingTooLargeError ||
    (typeof err === "object" && err !== null && "code" in err && err.code === "too-large")
  ) {
    return t("file.error.tooLarge");
  }
  if (err instanceof DrawingArchiveError) {
    return t(ARCHIVE_ERROR_KEYS[err.code] ?? "file.error.archiveDamaged");
  }
  if (err instanceof DiskFileError) return t(FILE_ERROR_KEYS[err.problem] ?? "file.error.io");
  if (err instanceof SyntaxError) return t("file.error.invalidJson");
  if (err instanceof DOMException) {
    switch (err.name) {
      case "NotAllowedError":
      case "SecurityError":
      case "NoModificationAllowedError":
        return t("file.error.permission");
      case "NotFoundError":
        return t("file.error.notFound");
      case "InvalidModificationError":
      case "InvalidStateError":
      case "TypeMismatchError":
        return t("file.error.invalid");
    }
  }
  return t("file.error.io");
}

export function createFileSession(options: FileSessionOptions): FileSession {
  const { store, toast, dialogs, t } = options;
  const disk = new DiskFile(options.platform, () => t("file.jsonType"));
  const guard = new ReloadGuard();
  const queue = createWriteQueue();
  // what the file is asked at any other moment waits behind the writes
  disk.serializeWith(queue);
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const fn of listeners) fn();
  };
  let timer: number | undefined;
  let failedOnce = false;
  let autosaveFailed = false;
  let dirtyState = false;
  let pauseReason: FilePauseReason = null;
  let savedAt: number | null = null;
  let pausedTold = false;
  /** the drawing is being replaced by what the file holds: the autosave that raises has nothing to write */
  let loading = false;
  let linkedFormat: DrawingFileFormat = "hdraw";
  let linkedArchive: DrawingArchiveState | undefined;
  let carriedArchive: DrawingArchiveState | undefined;
  let selectedRevision: string | undefined;
  let unlinkedBaseline: string | null = serializeDocCompact(store.doc);
  store.on("load", () => {
    if (!disk.attached && !loading) unlinkedBaseline = serializeDocCompact(store.doc);
  });

  const base = (): string => disk.name ?? "";
  const archiveForLinked = (): DrawingArchiveState | undefined =>
    linkedFormat === "hdraw" ? linkedArchive : undefined;
  const archiveForNewFile = (): DrawingArchiveState | undefined => linkedArchive ?? carriedArchive;

  const scheduleAutosave = (): void => {
    if (!disk.attached || loading || disk.requiresNewCopy || store.readOnly) return;
    // asked at every change, not when the write is due: an edit made after an
    // undo past a Reload would otherwise bring the position back up in time
    if (guard.wouldRevert(store.historyPosition)) {
      holdForUndo();
      return;
    }
    if (disk.isStale) {
      tellPaused();
      return;
    }
    if (!disk.canAutosave) return;
    emit();
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), AUTOSAVE_MS);
  };

  const flush = (): Promise<void> => {
    window.clearTimeout(timer);
    timer = undefined;
    const revision = disk.attachmentVersion;
    return queue(async () => {
      if (revision !== disk.attachmentVersion || store.readOnly || !disk.canAutosave) return;
      if (guard.wouldRevert(store.historyPosition)) {
        holdForUndo();
        return;
      }
      try {
        const doc = store.doc;
        const docKey = serializeDocCompact(doc);
        const bytes = await drawingBytes(doc, {
          format: linkedFormat,
          ...(archiveForLinked() ? { archive: archiveForLinked() } : {}),
        });
        if (revision !== disk.attachmentVersion || store.readOnly || !disk.canAutosave) return;
        const result = await disk.write(bytes, false, undefined, docKey);
        failedOnce = false;
        if (result !== "stale") dirtyState = false;
        if (result === "written") {
          autosaveFailed = false;
          savedAt = Date.now();
        }
        if (result === "stale") tellPaused();
        emit();
      } catch (err) {
        console.error("[harness] autosave to file failed", err);
        if (!failedOnce) toast.error(t("toast.autosaveFailed"));
        failedOnce = true;
        autosaveFailed = true;
        emit();
      }
    });
  };

  /**
   * An undo has put back the drawing a Reload replaced. Writing it would take the
   * changes that Reload read out of the file, so autosave stops, as it does for
   * any change from outside, and the person chooses: Reload, or Save to overwrite.
   */
  const holdForUndo = (): void => {
    window.clearTimeout(timer);
    timer = undefined;
    pauseReason = "undo";
    disk.flagChanged();
    emit();
    if (pausedTold) return;
    pausedTold = true;
    toast.show(t("toast.undoReload"), { duration: 8000 });
  };

  /** Said once per outside change: the button is lit, but nobody watches a button. */
  const tellPaused = (): void => {
    if (pauseReason !== "undo") pauseReason = "external";
    emit();
    if (pausedTold) return;
    pausedTold = true;
    toast.show(t("toast.fileChanged"), { duration: 8000 });
  };

  disk.onChange(() => {
    if (!disk.isStale) {
      pausedTold = false;
      pauseReason = null;
    }
    emit();
  });

  /** Loads bytes read from the file as the drawing; throws if it is not a drawing. */
  const adopt = async (bytes: Uint8Array, reason: "open" | "reload", revision?: string): Promise<void> => {
    const result =
      revision !== undefined
        ? await readDrawingRevisionBytes(bytes, revision)
        : await readDrawingBytes(bytes);
    const parsed: unknown = result.doc;
    if (isLegacy(parsed) || hasRevisionRelease(parsed)) disk.protectOriginal();
    window.clearTimeout(timer);
    timer = undefined;
    const before = serializeDocCompact(store.doc);
    // `load` raises an autosave, which would find the guard still tripped by the undo
    // that the Reload or Open is putting right, and put the file straight back on hold
    loading = true;
    try {
      store.load(parsed, reason === "open" ? { reason } : { reason, resetHistory: false });
    } finally {
      loading = false;
    }
    linkedFormat = result.format;
    linkedArchive = result.format === "hdraw" ? result.archive : undefined;
    selectedRevision = revision;
    const after = serializeDocCompact(store.doc);
    // the drawing now is the file: the autosave that load queued has nothing to write
    disk.markLoaded(after);
    if (reason === "reload") guard.arm(before, after, store.historyPosition);
    else guard.clear();
    autosaveFailed = false;
    dirtyState = false;
    savedAt = Date.now();
    emit();
  };

  const complain = (title: string, err: unknown): Promise<void> => {
    console.error("[harness] failed to read drawing", err);
    return dialogs.alert({
      title,
      body: t("dialog.invalidFile", { error: describeFileError(err, t) }),
    });
  };

  /** A Save the person asked for did not happen: the file is not up to date, and they must know. */
  const reportSaveFailure = (err: unknown): void => {
    console.error("[harness] save to file failed", err);
    autosaveFailed = true;
    emit();
    toast.error(t("toast.saveFailed", { error: describeFileError(err, t) }));
  };

  const openWith = async (
    read: (receive: (contents: Uint8Array) => Promise<void>) => Promise<Uint8Array | null>,
    revision?: string,
  ): Promise<void> => {
    const startingRevision = disk.attachmentVersion;
    let loadedRevision: number | undefined;
    try {
      const bytes = await read(async (contents) => {
        loadedRevision = disk.attachmentVersion;
        await adopt(contents, "open", revision);
      });
      if (bytes === null) return;
    } catch (err) {
      if ((loadedRevision ?? startingRevision) !== disk.attachmentVersion) return;
      if (loadedRevision !== undefined) disk.detach();
      await complain(t("topbar.open"), err);
      return;
    }
    toast.show(t("toast.openedFile", { name: base() }));
  };

  // a tab that goes to the background is the last chance to write before it may be discarded
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && timer !== undefined) void flush();
  });

  const session: FileSession = {
    get attached() {
      return disk.attached;
    },
    get name() {
      return disk.name;
    },
    get supported() {
      return DiskFile.supported(options.platform);
    },
    get autosaving() {
      return !store.readOnly && disk.canAutosave;
    },
    get requiresNewCopy() {
      return disk.requiresNewCopy;
    },
    get stale() {
      return disk.isStale;
    },
    get format() {
      return disk.attached ? linkedFormat : null;
    },
    get revision() {
      return selectedRevision ?? null;
    },
    get fileRevision() {
      return disk.attached ? (disk.acceptedRevision ?? null) : null;
    },
    status(): FileStatus {
      const paused = disk.attached && disk.isStale;
      return {
        dirty: dirtyState,
        paused,
        pauseReason: paused ? (pauseReason ?? "external") : null,
        autosaveFailed,
        savedAt,
      };
    },
    onChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    flush,
    openHandle: (handle, revision) => openWith((receive) => disk.attach(handle, receive), revision),

    captureCheckpoint(): DesktopFileCheckpoint {
      const docText = serializeDocCompact(store.doc);
      return {
        attached: disk.attached,
        dirty: disk.attached ? disk.isDirty(docText) : docText !== unlinkedBaseline,
        stale: disk.isStale,
        requiresNewCopy: disk.requiresNewCopy,
        acceptedRevision: disk.acceptedRevision,
      };
    },

    restoreUnlinkedDirty(dirty: boolean): void {
      unlinkedBaseline = dirty ? null : serializeDocCompact(store.doc);
      dirtyState = dirty;
      emit();
    },

    async restoreHandle(handle, recoveredDoc, checkpoint, revision): Promise<boolean> {
      window.clearTimeout(timer);
      timer = undefined;
      guard.clear();
      loading = true;
      let unavailable = false;
      let restored: boolean;
      let restoredFormat: DrawingFileFormat | undefined;
      let restoredArchive: DrawingArchiveState | undefined;
      try {
        restored = await disk.restore(handle, checkpoint.acceptedRevision, async (snapshot) => {
          let protectedSource = checkpoint.requiresNewCopy;
          let diskDoc: Store | undefined;
          if (snapshot) {
            try {
              const result =
                revision !== undefined
                  ? await readDrawingRevisionBytes(snapshot.bytes, revision)
                  : await readDrawingBytes(snapshot.bytes);
              const parsed: unknown = result.doc;
              protectedSource ||= isLegacy(parsed) || hasRevisionRelease(parsed);
              // Normalize a saved baseline without replacing unsaved recovery or its history.
              const saved = new Store();
              saved.load(parsed, { reason: "restore" });
              diskDoc = saved;
              restoredFormat = result.format;
              restoredArchive = result.format === "hdraw" ? result.archive : undefined;
            } catch {
              // Invalid source content must never replace a usable recovery.
            }
          }
          unavailable = !diskDoc;
          if (!diskDoc && recoveredDoc === undefined) throw new Error("No usable source or recovery drawing");
          if (diskDoc && (recoveredDoc === undefined || (!checkpoint.dirty && !checkpoint.stale))) {
            store.load(JSON.parse(serializeDocCompact(diskDoc.doc)), {
              reason: "restore",
              refreshLibraryComponents: true,
            });
            return {
              acceptDisk: true,
              docText: serializeDocCompact(store.doc),
              stale: false,
              protectedSource,
            };
          }
          store.load(recoveredDoc, { reason: "restore" });
          const diskText = diskDoc ? serializeDocCompact(diskDoc.doc) : undefined;
          const recoveredText = serializeDocCompact(store.doc);
          const matches =
            diskText !== undefined &&
            ((checkpoint.acceptedRevision !== undefined &&
              snapshot?.revision === checkpoint.acceptedRevision) ||
              (!checkpoint.stale && diskText === recoveredText));
          return {
            acceptDisk: matches,
            docText: matches ? diskText : !checkpoint.dirty && diskDoc ? recoveredText : undefined,
            stale: checkpoint.stale || !matches,
            protectedSource,
          };
        });
      } catch (err) {
        console.error("[harness] failed to restore file session", err);
        return false;
      } finally {
        loading = false;
      }
      if (restored) {
        linkedFormat = restoredFormat ?? (/\.json$/i.test(handle.name) ? "json" : "hdraw");
        linkedArchive = restoredFormat === "hdraw" ? restoredArchive : undefined;
        selectedRevision = revision;
        autosaveFailed = false;
        savedAt = Date.now();
        if (unavailable) {
          pauseReason = "external";
          pausedTold = true;
          toast.show(t("desktop.tabs.sourceUnavailable", { name: handle.name }), { duration: 8000 });
        } else if (disk.isStale) {
          tellPaused();
        } else if (disk.canAutosave) {
          scheduleAutosave();
        }
        emit();
      }
      return restored;
    },

    queueAutosave(): void {
      if (!disk.attached || loading || store.readOnly) return;
      dirtyState = true;
      scheduleAutosave();
    },

    setArchiveState(state: DrawingArchiveState | null): void {
      carriedArchive = state ?? undefined;
    },

    archiveState(): DrawingArchiveState | undefined {
      return archiveForNewFile();
    },

    async acceptPublishedRevision(fileRevision: string): Promise<boolean> {
      if (typeof fileRevision !== "string" || !disk.attached) return false;
      const version = disk.attachmentVersion;
      let archive: DrawingArchiveState | undefined;
      const accepted = await disk.acceptPublished(fileRevision, async (bytes) => {
        const result = await readDrawingBytes(bytes);
        if (result.format !== "hdraw") return false;
        archive = result.archive;
        return true;
      });
      if (!accepted || version !== disk.attachmentVersion || !archive) return false;
      linkedFormat = "hdraw";
      linkedArchive = archive;
      return true;
    },

    async open(): Promise<void> {
      if (options.openInTab) {
        await options.openInTab();
        return;
      }
      if (!DiskFile.supported(options.platform)) {
        // the plain file input cannot give back a file to write to
        disk.detach();
        linkedFormat = "hdraw";
        linkedArchive = undefined;
        carriedArchive = undefined;
        options.openWithoutLink();
        return;
      }
      await openWith((receive) => disk.pick(receive));
    },

    async save(): Promise<void> {
      window.clearTimeout(timer);
      timer = undefined;
      if (store.readOnly) {
        toast.error(t("file.error.revisionReadOnly"));
        return;
      }
      try {
        if (disk.attached) {
          if (disk.requiresNewCopy) {
            toast.error(t("file.error.migratedSaveAs"));
            return;
          }
          const revision = disk.attachmentVersion;
          const decision = await disk.prepareSave();
          if (revision !== disk.attachmentVersion) return;
          if (decision.stale || guard.wouldRevert(store.historyPosition)) {
            const ok = await dialogs.confirm({
              title: t("dialog.overwrite.title"),
              body: t("dialog.overwrite.body", { name: base() }),
              confirmLabel: t("dialog.overwrite.confirm"),
              cancelLabel: t("dialog.cancel"),
              danger: true,
            });
            if (!ok) return;
          }
          // what is on screen when the turn comes, not what was when Save was pressed
          const saved = await queue(async () => {
            if (revision !== disk.attachmentVersion || store.readOnly) return false;
            const doc = store.doc;
            const docKey = serializeDocCompact(doc);
            const bytes = await drawingBytes(doc, {
              format: linkedFormat,
              ...(archiveForLinked() ? { archive: archiveForLinked() } : {}),
            });
            if (revision !== disk.attachmentVersion || store.readOnly) return false;
            const result = await disk.write(bytes, true, decision.expectedRevision, docKey);
            if (result === "stale") {
              pausedTold = true;
              toast.show(t("toast.fileChanged"), { duration: 8000 });
            }
            return result === "written";
          });
          if (!saved) return;
          guard.clear();
          autosaveFailed = false;
          dirtyState = false;
          savedAt = Date.now();
          emit();
          toast.show(t("toast.savedFile", { name: base() }));
          return;
        }
      } catch (err) {
        reportSaveFailure(err);
        return;
      }
      await session.saveAs();
    },

    async saveAs(): Promise<void> {
      if (store.readOnly) {
        toast.error(t("file.error.revisionReadOnly"));
        return;
      }
      const hadPendingAutosave = timer !== undefined;
      const revision = disk.attachmentVersion;
      window.clearTimeout(timer);
      timer = undefined;
      try {
        const migrating = disk.requiresNewCopy;
        // A detached draft of an approved revision must not let a browser's
        // Save picker truncate the original before returning the selected handle.
        const detachedRevisionDraft =
          !options.platform && !disk.attached && !!store.doc.revisionInfo?.parentId;
        const archive = archiveForNewFile();
        if (!DiskFile.supported(options.platform) && !detachedRevisionDraft) {
          await saveDocToFile(store.doc, archive);
          if (archive) carriedArchive = archive;
          linkedFormat = "hdraw";
          toast.show(t("toast.saved"));
          return;
        }
        const safeCopy = migrating || detachedRevisionDraft;
        const getPayload = async () => {
          if (store.readOnly) throw new DiskFileError("permission");
          const doc = store.doc;
          const docKey = serializeDocCompact(doc);
          const bytes = await drawingBytes(doc, { format: "hdraw", ...(archive ? { archive } : {}) });
          return { bytes, docKey };
        };
        const ok = safeCopy
          ? await disk.pickFolderToSaveCopy(documentFileName(store.doc, "hdraw"), getPayload)
          : await queue(async () => {
              if (store.readOnly) return false;
              const doc = store.doc;
              const payload = await getPayload();
              if (store.readOnly) return false;
              return disk.pickToSave(documentFileName(doc, "hdraw"), payload.bytes, payload.docKey);
            });
        if (ok) {
          guard.clear();
          if (session.attached) {
            linkedFormat = "hdraw";
            linkedArchive = archive;
            carriedArchive = undefined;
          }
          autosaveFailed = false;
          dirtyState = false;
          savedAt = Date.now();
          emit();
          // Edits can follow the snapshot while the migrated copy is being written.
          if (safeCopy || options.platform) scheduleAutosave();
          toast.show(t("toast.savedFile", { name: base() }));
        }
      } catch (err) {
        reportSaveFailure(err);
      } finally {
        // A cancelled or failed native Save as leaves edits with the old file.
        if (options.platform && hadPendingAutosave && revision === disk.attachmentVersion) {
          scheduleAutosave();
        }
      }
    },

    async reload(): Promise<void> {
      if (!disk.attached) return;
      window.clearTimeout(timer);
      timer = undefined;
      const revision = disk.attachmentVersion;
      try {
        const bytes = await disk.readBytes((contents) => adopt(contents, "reload", selectedRevision));
        if (bytes === null) return;
      } catch (err) {
        if (revision !== disk.attachmentVersion) return;
        // read, but not usable: keep what is on screen, and keep the file safe from autosave
        disk.flagChanged();
        if (pauseReason === null) pauseReason = "external";
        emit();
        await complain(t("topbar.reload"), err);
        return;
      }
      toast.show(t("toast.reloaded", { name: base() }));
    },

    detach(): void {
      window.clearTimeout(timer);
      timer = undefined;
      guard.clear();
      if (disk.attached) unlinkedBaseline = null;
      linkedFormat = "hdraw";
      linkedArchive = undefined;
      carriedArchive = undefined;
      selectedRevision = undefined;
      autosaveFailed = false;
      pauseReason = null;
      savedAt = null;
      dirtyState = false;
      disk.detach();
      emit();
    },
  };
  return session;
}
