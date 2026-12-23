/**
 * The file on disk the drawing belongs to.
 *
 * A browser tab normally cannot write to a file it opened: saving is a download
 * into some folder, and the drawing lives only in `localStorage`, which belongs
 * to one address and one port. Where the browser offers the File System Access
 * API the tab can hold a handle to the real file instead, and that buys three
 * things at once: every edit can be written back (no "forgot to save"), the file
 * can be read again on demand, and the tab can notice when something else (an
 * editor, a script, an assistant) has changed the file underneath it.
 *
 * Nothing here knows about the document model: it moves bytes. The caller gives
 * it the encoded drawing and gets bytes back, which keeps this testable with a
 * handle made of plain objects.
 */

import { DrawingArchiveError, inspectDrawingArchive } from "../../shared/drawing-archive.mjs";
import { DrawingTooLargeError, MAX_DRAWING_BYTES } from "../../shared/limits.mjs";

const encoder = new TextEncoder();
const EMPTY = new Uint8Array(0);

function bytesEqual(first: Uint8Array, second: Uint8Array): boolean {
  if (first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++) {
    if (first[index] !== second[index]) return false;
  }
  return true;
}

/** What is used of a writable stream: the real one has far more. */
interface WritableLike {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<FileSnapshot | void>;
}

/** The part of a browser File or native snapshot this module reads. */
export interface FileSnapshot {
  size: number;
  lastModified: number;
  revision?: string;
  bytes?(): Promise<Uint8Array>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}

async function snapshotBytes(file: FileSnapshot): Promise<Uint8Array> {
  if (typeof file.bytes === "function") return file.bytes();
  if (typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
  throw new DiskFileError("invalid", "the file snapshot does not provide bytes");
}

/** The part of `FileSystemFileHandle` this module relies on. */
export interface FileHandleLike {
  readonly name: string;
  readonly capability?: string;
  getFile(): Promise<FileSnapshot>;
  createWritable(options?: { expectedRevision: string }): Promise<WritableLike>;
  isSameEntry?(other: FileHandleLike): Promise<boolean>;
  queryPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  bind?(revision?: string): Promise<void>;
  protect?(): Promise<void>;
  release?(): Promise<void>;
}

export interface FolderHandleLike {
  getFileHandle(name: string, options?: { create: boolean }): Promise<FileHandleLike>;
  release?(): Promise<void>;
}

export interface FilePlatform {
  showOpenFilePicker?: (options?: object) => Promise<FileHandleLike[]>;
  showSaveFilePicker?: (options?: object) => Promise<FileHandleLike>;
  showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<FolderHandleLike>;
  unbind?(): Promise<void>;
}

/** Result of reconciling a restored drawing with the current disk snapshot. */
interface RestoredDrawing {
  acceptDisk: boolean;
  docText?: string;
  docKey?: string;
  stale: boolean;
  protectedSource: boolean;
}

interface RestoredSnapshot {
  bytes: Uint8Array;
  revision?: string;
}

export interface SavePayload {
  bytes: Uint8Array;
  docKey: string;
}

const drawingTypes = (description: string) => [
  { description, accept: { "application/json": [".json"], "application/zip": [".hdraw"] } },
];

/** How often the file is looked at, besides whenever the window gets focus back. */
const WATCH_MS = 2000;

/** The user closed the picker: not an error, and nothing worth telling them. */
const isCancel = (err: unknown): boolean => err instanceof DOMException && err.name === "AbortError";

const stampOf = (file: FileSnapshot): string => file.revision ?? `${file.lastModified}:${file.size}`;

/**
 * The cases a person can be told about in their own language: the caller turns
 * the code into a message, since this module knows no language.
 */
export type DiskFileProblem =
  | "permission"
  | "no-file"
  | "migrated-save-as"
  | "folder-unavailable"
  | "stale"
  | "not-found"
  | "exists"
  | "invalid"
  | "too-large"
  | "io";

const problemMessage: Record<DiskFileProblem, string> = {
  permission: "write permission was not granted",
  "no-file": "no file is attached",
  "migrated-save-as": "the source of a migrated drawing is read-only",
  "folder-unavailable": "the browser cannot pick a folder",
  stale: "the file changed before it could be saved",
  "not-found": "the file no longer exists",
  exists: "a file with that name already exists",
  invalid: "the file operation is invalid",
  "too-large": "the drawing file is too large",
  io: "the file operation failed",
};

export class DiskFileError extends Error {
  constructor(
    readonly problem: DiskFileProblem,
    message = problemMessage[problem],
  ) {
    super(message);
  }
}

/** Runs a job on its own turn: the caller's queue, so that reads do not overlap writes. */
type Exclusive = <T>(job: () => Promise<T>) => Promise<T>;

export class DiskFile {
  private handle: FileHandleLike | null = null;
  private revision = 0;
  private protectedSource = false;
  /** modification time and size as of the last time this tab read or wrote the file */
  private stamp = "";
  private savedRevision: string | undefined;
  private observedRevision: string | undefined;
  /** the file's contents as of that same moment */
  private fileBytes: Uint8Array = EMPTY;
  /** compact logical form of the drawing as last written or loaded */
  private docKey: string | null = null;
  private changed = false;
  private canWrite = false;
  private timer: number | undefined;
  private listeners = new Set<() => void>();
  private exclusive: Exclusive = (job) => job();

  constructor(
    private readonly platform: FilePlatform = typeof window === "undefined"
      ? {}
      : (window as unknown as FilePlatform),
    private readonly jsonTypeDescription: () => string = () => "Harness drawing",
  ) {}

  /**
   * Makes the reads that nobody asked for at a given moment (the timer, the
   * window getting focus, Reload) wait their turn behind the writes, and so
   * never see the file half written. The caller's write queue goes here.
   */
  serializeWith(run: Exclusive): void {
    this.exclusive = run;
  }

  /** True where the browser can open and save files in place. */
  static supported(platform?: FilePlatform): boolean {
    const w = platform ?? (typeof window === "undefined" ? undefined : (window as unknown as FilePlatform));
    return typeof w?.showOpenFilePicker === "function" && typeof w.showSaveFilePicker === "function";
  }

  get attached(): boolean {
    return this.handle !== null;
  }
  get name(): string | null {
    return this.handle?.name ?? null;
  }
  get attachmentVersion(): number {
    return this.revision;
  }
  get acceptedRevision(): string | undefined {
    return this.handle ? this.savedRevision : undefined;
  }
  get requiresNewCopy(): boolean {
    return this.protectedSource;
  }
  /** Something other than this tab has changed the file since this tab last saw it. */
  get isStale(): boolean {
    return this.changed;
  }
  /** Edits can be written to the file as they are made. */
  get canAutosave(): boolean {
    return this.handle !== null && this.canWrite && !this.changed && !this.protectedSource;
  }

  isDirty(docKey: string): boolean {
    return this.docKey !== docKey;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /* ---------------- attaching ---------------- */

  /** Shows the open dialog. Resolves to the file's bytes, or null if it was dismissed. */
  async pick(receive?: (bytes: Uint8Array) => void | Promise<void>): Promise<Uint8Array | null> {
    const w = this.platform;
    if (!w.showOpenFilePicker) return null;
    const revision = this.revision;
    let handles: FileHandleLike[];
    try {
      handles = await w.showOpenFilePicker({
        types: drawingTypes(this.jsonTypeDescription()),
        multiple: false,
      });
    } catch (err) {
      if (isCancel(err)) return null;
      throw err;
    }
    const handle = handles[0];
    if (!handle) return null;
    if (revision !== this.revision) {
      await this.release(handle);
      return null;
    }
    return this.attach(handle, receive);
  }

  /**
   * Shows the save dialog and writes the drawing there. Resolves false if the
   * dialog was dismissed, in which case nothing is attached or written.
   */
  async pickToSave(suggestedName: string, bytes: Uint8Array, docKey?: string): Promise<boolean> {
    if (this.protectedSource) throw new DiskFileError("migrated-save-as");
    const w = this.platform;
    if (!w.showSaveFilePicker) return false;
    const revision = this.revision;
    let handle: FileHandleLike;
    try {
      handle = await w.showSaveFilePicker({
        suggestedName,
        types: drawingTypes(this.jsonTypeDescription()),
      });
    } catch (err) {
      if (isCancel(err)) return false;
      throw err;
    }
    let linked = false;
    try {
      if (revision !== this.revision) return false;
      if (!(await this.askToWrite(handle))) throw new DiskFileError("permission");
      const before = await handle.getFile();
      if (revision !== this.revision) return false;
      linked = await this.saveNewHandle(handle, { bytes, docKey: docKey ?? "" }, before.revision, revision);
      return linked;
    } finally {
      if (!linked) await this.release(handle);
    }
  }

  /** A save-file picker can truncate an existing file before returning its handle. */
  async pickFolderToSaveCopy(
    suggestedName: string,
    getPayload: () => SavePayload | Promise<SavePayload>,
  ): Promise<boolean> {
    const source = this.handle;
    const revision = this.revision;
    const w = this.platform;
    if (!w.showDirectoryPicker) throw new DiskFileError("folder-unavailable");
    let folder: FolderHandleLike;
    try {
      folder = await w.showDirectoryPicker({ mode: "readwrite" });
    } catch (err) {
      if (isCancel(err)) return false;
      throw err;
    }

    return this.exclusive(async () => {
      if (revision !== this.revision) return false;
      // Separate tabs can choose the same folder before either sees the other's file.
      const extension = /\.json$/i.test(suggestedName) ? "json" : "hdraw";
      const basename = `${suggestedName.replace(/\.(?:json|hdraw)$/i, "")}-${crypto.randomUUID()}`;
      for (let number = 1; revision === this.revision; number++) {
        const name = `${basename}${number === 1 ? "" : `-${number}`}.${extension}`;
        try {
          await this.release(await folder.getFileHandle(name));
          continue;
        } catch (err) {
          if (!(err instanceof DOMException)) throw err;
          if (err.name === "TypeMismatchError") continue; // a folder already uses the name
          if (err.name !== "NotFoundError") throw err;
        }

        let copy: FileHandleLike;
        try {
          copy = await folder.getFileHandle(name, { create: true });
        } catch (err) {
          if (err instanceof DiskFileError && err.problem === "exists") continue;
          throw err;
        }
        let linked = false;
        try {
          if (
            source &&
            (copy === source || (await (copy.isSameEntry?.(source) ?? source.isSameEntry?.(copy))))
          )
            continue;
          const before = await copy.getFile();
          if (before.size !== 0) continue;
          if (revision !== this.revision) return false;
          linked = await this.saveNewHandle(copy, await getPayload(), before.revision, revision);
          return linked;
        } finally {
          if (!linked && copy !== source) await this.release(copy);
        }
      }
      return false;
    }).finally(async () => {
      try {
        await folder.release?.();
      } catch (err) {
        console.error("[harness] failed to release native folder", err);
      }
    });
  }

  /** Keep the previous binding until the new selection has really been written. */
  private async saveNewHandle(
    handle: FileHandleLike,
    payload: SavePayload,
    expectedRevision: string | undefined,
    revision: number,
  ): Promise<boolean> {
    const written = await this.writeBytes(handle, payload.bytes, expectedRevision);
    const file = written ?? (await handle.getFile());
    const matches = bytesEqual(await snapshotBytes(file), payload.bytes);
    if (revision !== this.revision) return false;
    if (matches) await handle.bind?.(file.revision);
    if (revision !== this.revision) return false;
    const previous = this.handle;
    this.useHandle(handle, true);
    this.docKey = payload.docKey;
    this.fileBytes = payload.bytes;
    if (matches) {
      this.stamp = stampOf(file);
      this.savedRevision = this.observedRevision = file.revision;
    } else {
      this.flagChanged();
    }
    if (previous !== handle) await this.release(previous);
    this.emit();
    return true;
  }

  /** Attaches a handle and returns what the file holds. */
  attach(
    handle: FileHandleLike,
    receive?: (bytes: Uint8Array) => void | Promise<void>,
  ): Promise<Uint8Array | null> {
    const revision = this.revision;
    return this.exclusive(async () => {
      let linked = false;
      try {
        if (revision !== this.revision) return null;
        const writable = await this.askToWrite(handle);
        const contents = await this.readContents(handle, revision);
        if (!contents || revision !== this.revision) return null;
        const previous = this.handle;
        // Replacing the binding is safe only once the selected entry has been read.
        this.useHandle(handle, writable);
        linked = true;
        const attachedRevision = this.revision;
        try {
          const bytes = await this.acceptRead(contents, receive);
          await this.bindAccepted(handle, contents.file.revision);
          if (attachedRevision === this.revision) this.emit();
          return attachedRevision === this.revision ? bytes : null;
        } finally {
          if (previous !== handle) await this.release(previous);
        }
      } finally {
        if (!linked) await this.release(handle);
      }
    });
  }

  /**
   * Restored native capabilities are already bound to their persisted revision.
   * A missing or unreadable entry must still be attached so Reload can retry it.
   */
  restore(
    handle: FileHandleLike,
    acceptedRevision: string | undefined,
    receive: (snapshot: RestoredSnapshot | null) => RestoredDrawing | Promise<RestoredDrawing>,
  ): Promise<boolean> {
    const revision = this.revision;
    return this.exclusive(async () => {
      let linked = false;
      try {
        if (revision !== this.revision) return false;
        const writable = await this.askToWrite(handle);
        const contents = await this.readContents(handle, revision).catch(() => null);
        if (revision !== this.revision) return false;
        const state = await receive(contents && { bytes: contents.bytes, revision: contents.file.revision });
        if (revision !== this.revision) return false;
        const previous = this.handle;
        this.useHandle(handle, writable);
        linked = true;
        const attachedRevision = this.revision;
        this.protectedSource = state.protectedSource;
        this.changed = state.stale;
        this.savedRevision = acceptedRevision;
        this.docKey = state.docKey ?? state.docText ?? "";
        if (state.acceptDisk && contents) {
          this.stamp = stampOf(contents.file);
          this.savedRevision = this.observedRevision = contents.file.revision;
          this.fileBytes = contents.bytes;
        }
        try {
          try {
            if (this.protectedSource) await handle.protect?.();
            if (attachedRevision !== this.revision) return false;
            if (state.acceptDisk && contents) await handle.bind?.(this.savedRevision);
          } catch (err) {
            if (attachedRevision !== this.revision) return false;
            this.changed = true;
            console.error("[harness] failed to accept restored file", err);
          }
          if (attachedRevision !== this.revision) return false;
          this.emit();
          return true;
        } finally {
          if (previous !== handle) await this.release(previous);
        }
      } finally {
        if (!linked) await this.release(handle);
      }
    });
  }

  private useHandle(handle: FileHandleLike, writable: boolean): void {
    this.revision++;
    this.handle = handle;
    this.canWrite = writable;
    this.protectedSource = false;
    this.changed = false;
    this.stamp = "";
    this.savedRevision = undefined;
    this.observedRevision = undefined;
    this.fileBytes = EMPTY;
    this.docKey = null;
    this.startWatching();
  }

  private async askToWrite(handle: FileHandleLike): Promise<boolean> {
    try {
      if ((await handle.queryPermission?.({ mode: "readwrite" })) === "granted") return true;
      return (await handle.requestPermission?.({ mode: "readwrite" })) === "granted";
    } catch {
      return false;
    }
  }

  /** Lets go of the file: the drawing is no longer the file's, and edits stop being written. */
  detach(): void {
    this.revision++;
    if (!this.handle) return;
    const handle = this.handle;
    this.handle = null;
    this.canWrite = false;
    this.protectedSource = false;
    this.changed = false;
    window.clearInterval(this.timer);
    this.timer = undefined;
    window.removeEventListener("focus", this.onFocus);
    this.emit();
    if (this.platform.unbind || handle.release) {
      void this.exclusive(async () => {
        try {
          await this.platform.unbind?.();
        } finally {
          await this.release(handle);
        }
      }).catch((err: unknown) => console.error("[harness] failed to unlink native file", err));
    }
  }

  private async release(handle: FileHandleLike | null): Promise<void> {
    try {
      await handle?.release?.();
    } catch (err) {
      console.error("[harness] failed to release native file", err);
    }
  }

  private async bindAccepted(handle: FileHandleLike, revision: string | undefined): Promise<void> {
    if (this.protectedSource) await handle.protect?.();
    await handle.bind?.(revision);
  }

  /* ---------------- reading ---------------- */

  /** Reads the file again. The tab now has everything the file has. */
  readBytes(receive?: (bytes: Uint8Array) => void | Promise<void>): Promise<Uint8Array | null> {
    const revision = this.revision;
    return this.exclusive(async () => {
      if (revision !== this.revision) return null;
      const handle = this.requireHandle();
      const contents = await this.readContents(handle, revision);
      if (!contents || revision !== this.revision) return null;
      const wasStale = this.changed;
      const bytes = await this.acceptRead(contents, receive);
      await this.bindAccepted(handle, contents.file.revision);
      if (revision === this.revision && (wasStale || handle.capability !== undefined)) this.emit();
      return revision === this.revision ? bytes : null;
    });
  }

  private async readContents(
    handle: FileHandleLike,
    revision: number,
  ): Promise<{ file: FileSnapshot; bytes: Uint8Array } | null> {
    if (revision !== this.revision) return null;
    try {
      const file = await handle.getFile();
      if (file.size > MAX_DRAWING_BYTES) throw new DrawingTooLargeError();
      const bytes = await snapshotBytes(file);
      return revision === this.revision ? { file, bytes } : null;
    } catch (err) {
      if (revision !== this.revision) return null;
      throw err;
    }
  }

  private async acceptRead(
    { file, bytes }: { file: FileSnapshot; bytes: Uint8Array },
    receive?: (bytes: Uint8Array) => void | Promise<void>,
  ): Promise<Uint8Array> {
    // Keep the accepted fingerprint and drawing baseline if parsing/loading fails.
    const previousDocKey = this.docKey;
    this.docKey = null;
    try {
      await receive?.(bytes);
    } catch (err) {
      this.docKey = previousDocKey;
      throw err;
    }
    this.stamp = stampOf(file);
    this.savedRevision = this.observedRevision = file.revision;
    this.fileBytes = bytes;
    this.changed = false;
    return bytes;
  }

  /**
   * Puts the outside-change flag back. For a file that was read and could not be
   * used: reading it cleared the flag, but the tab still does not have its
   * contents, so autosave must not go on to overwrite them.
   */
  flagChanged(): void {
    if (!this.handle || this.changed) return;
    this.changed = true;
    this.emit();
  }

  /**
   * Tells the file that the drawing in the tab is, as it stands, what was read.
   *
   * The tab normalizes what it loads, so its own serialization rarely matches
   * the file byte for byte. Without this the first edit-free save after a load
   * would rewrite a file nobody had changed.
   */
  markLoaded(docText: string, docKey = docText): void {
    this.docKey = docKey;
  }

  /**
   * Accepts an external archive mutation committed by the main process (revision
   * publication) as this tab's own file baseline without reloading the drawing.
   */
  async acceptPublished(
    revision: string,
    verify: (bytes: Uint8Array) => boolean | Promise<boolean>,
  ): Promise<boolean> {
    const handle = this.handle;
    if (!handle) return false;
    const current = this.revision;
    return this.exclusive(async () => {
      if (current !== this.revision || !this.handle) return false;
      let file: FileSnapshot;
      let bytes: Uint8Array;
      try {
        file = await handle.getFile();
        if (file.revision !== undefined && file.revision !== revision) return false;
        bytes = await snapshotBytes(file);
        if (!(await verify(bytes))) return false;
      } catch {
        return false;
      }
      if (current !== this.revision) return false;
      this.stamp = stampOf(file);
      this.savedRevision = this.observedRevision = file.revision ?? revision;
      this.fileBytes = bytes;
      this.changed = false;
      this.emit();
      return true;
    });
  }

  /** Keeps the original handle read-only through reload and history changes. */
  protectOriginal(): void {
    if (this.protectedSource) return;
    this.protectedSource = true;
    this.emit();
  }

  /* ---------------- writing ---------------- */

  /**
   * Writes the drawing. Unless `force` is set it refuses to overwrite a file
   * somebody else has changed in the meantime: that is checked first, here, so
   * that no caller can forget to.
   */
  async write(
    data: Uint8Array | string,
    force = false,
    expectedRevision?: string,
    docKey?: string,
  ): Promise<"written" | "skipped" | "stale"> {
    const handle = this.requireHandle();
    const revision = this.revision;
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    const key = docKey ?? (typeof data === "string" ? data : null);
    if (this.protectedSource) {
      if (force) throw new DiskFileError("migrated-save-as");
      return "skipped";
    }
    if (!force) {
      if (!this.canWrite) return "skipped";
      if (key !== null && key === this.docKey) return "skipped";
      if (await this.checkNow()) return "stale";
      expectedRevision = this.observedRevision;
    }
    if (revision !== this.revision) return "skipped";
    if (handle.capability !== undefined && expectedRevision === undefined) {
      this.flagChanged();
      return "stale";
    }
    if (!(await this.askToWrite(handle))) {
      if (revision !== this.revision) return "skipped";
      this.canWrite = false;
      this.emit();
      throw new DiskFileError("permission");
    }
    if (revision !== this.revision) return "skipped";
    this.canWrite = true;
    let file: FileSnapshot;
    try {
      file = (await this.writeBytes(handle, bytes, expectedRevision)) ?? (await handle.getFile());
    } catch (err) {
      if (err instanceof DiskFileError && err.problem === "stale") {
        if (revision === this.revision) this.flagChanged();
        return "stale";
      }
      throw err;
    }
    if (revision !== this.revision) return "skipped";
    // another program may have written between our close and this read: its
    // stamp is not ours to take, or the watcher would take its change for ours
    const matches = file.size === bytes.length && bytesEqual(await snapshotBytes(file), bytes);
    if (revision !== this.revision) return "skipped";
    if (!matches) {
      this.docKey = key;
      await this.checkNow();
      return "written";
    }
    await handle.bind?.(file.revision);
    if (revision !== this.revision) return "skipped";
    this.stamp = stampOf(file);
    this.savedRevision = this.observedRevision = file.revision;
    this.fileBytes = bytes;
    this.docKey = key;
    const wasStale = this.changed;
    this.changed = false;
    if (wasStale || handle.capability !== undefined) this.emit();
    return "written";
  }

  private async writeBytes(
    handle: FileHandleLike,
    bytes: Uint8Array,
    expectedRevision?: string,
  ): Promise<FileSnapshot | undefined> {
    // The main process protects native targets independently. Browser handles
    // can still point at an approved snapshot selected for a draft's Save As.
    if (handle.capability === undefined) {
      const current = await handle.getFile();
      if (current.size > MAX_DRAWING_BYTES) throw new DrawingTooLargeError();
      try {
        const inspection = inspectDrawingArchive(await snapshotBytes(current));
        if (inspection.released || inspection.legacy) throw new DiskFileError("permission");
      } catch (error) {
        if (error instanceof DiskFileError) throw error;
        if (error instanceof DrawingArchiveError) {
          if (error.code === "too-large") throw new DrawingTooLargeError();
          throw new DiskFileError("permission");
        }
        throw error;
      }
    }
    const out = await handle.createWritable(
      expectedRevision === undefined ? undefined : { expectedRevision },
    );
    let closed: FileSnapshot | void;
    try {
      await out.write(bytes);
    } finally {
      closed = await out.close();
    }
    return closed ?? undefined;
  }

  /* ---------------- watching ---------------- */

  /**
   * Looks at the file and says whether it differs from what this tab last saw.
   *
   * A newer timestamp alone is not taken as a change: cloud-sync clients touch
   * files without altering them, and a button that lights up for nothing soon
   * stops meaning anything. The contents are compared before it does.
   */
  check(): Promise<boolean> {
    return this.exclusive(() => this.checkNow());
  }

  /** Captures the revision presented for explicit overwrite confirmation. */
  prepareSave(): Promise<{ stale: boolean; expectedRevision?: string }> {
    return this.exclusive(async () => {
      const stale = await this.checkNow();
      return { stale, expectedRevision: this.observedRevision };
    });
  }

  /** `check` for when the turn is already ours: a write looks first. */
  private async checkNow(): Promise<boolean> {
    const handle = this.handle;
    if (!handle) return false;
    const revision = this.revision;
    let file: FileSnapshot;
    try {
      file = await handle.getFile();
    } catch {
      if (revision !== this.revision) return false;
      this.observedRevision = undefined;
      if (handle.capability !== undefined) this.flagChanged();
      return this.changed; // moved, deleted or locked
    }
    if (revision !== this.revision) return false;
    this.observedRevision = file.revision;
    if (file.size > MAX_DRAWING_BYTES) {
      if (!this.changed) {
        this.changed = true;
        this.emit();
      }
      return true;
    }
    const stamp = stampOf(file);
    if (stamp === this.stamp) return this.changed;
    let bytes: Uint8Array;
    try {
      bytes = await snapshotBytes(file);
    } catch {
      return revision === this.revision && this.changed;
    }
    if (revision !== this.revision) return false;
    if (bytesEqual(bytes, this.fileBytes)) {
      this.stamp = stamp;
      return this.changed;
    }
    if (!this.changed) {
      this.changed = true;
      this.emit();
    }
    return true;
  }

  private onFocus = (): void => {
    void this.check();
  };

  private startWatching(): void {
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.check(), WATCH_MS);
    window.removeEventListener("focus", this.onFocus);
    window.addEventListener("focus", this.onFocus);
  }

  private requireHandle(): FileHandleLike {
    if (!this.handle) throw new DiskFileError("no-file");
    return this.handle;
  }
}
