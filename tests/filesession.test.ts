import { afterEach, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { unzipSync, zipSync } from "fflate";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { readLibrarySource } from "../shared/component-library.mjs";
import type { ToastApi } from "@/app/context";
import { setLibraryComponents } from "@/core/component-library";
import { connectorEndTargets, connectorEndTerminalChoices } from "@/core/connector-end-protection";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import { emptyDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { draftFromRevision, prepareReleaseSnapshot } from "@/core/production-revision";
import { DOC_VERSION, type HarnessDoc } from "@/core/types";
import type { Translate } from "@/i18n";
import { DiskFileError } from "@/io/diskfile";
import type { DiskFileProblem, FileHandleLike } from "@/io/diskfile";
import { serializeDoc } from "@/io/file";
import {
  appendDrawingArchiveRevision,
  packDrawingArchive,
  unpackDrawingArchive,
} from "../shared/drawing-archive.mjs";
import { createFileSession, describeFileError } from "@/io/filesession";
import type { FileSession } from "@/io/filesession";

/**
 * The drawing and its file working together, the whole way through: a real
 * store, the real session and disk file, and a file that lives in memory.
 *
 * These are the paths that can lose work on disk, so they are tested as a
 * person meets them (Reload, Ctrl+Z, edit, Save, Open) and not one function at a
 * time. The clock is the test's: an autosave waits 700 ms and the file is looked
 * at every two seconds, and both are wound forward by hand.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    out.set(chunk, position);
    position += chunk.length;
  }
  return out;
}

function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function docFromBytes(bytes: Uint8Array): HarnessDoc {
  if (isZip(bytes)) {
    const entries = unzipSync(bytes);
    const document = entries["document.json"];
    if (!document) throw new Error("missing document.json");
    return JSON.parse(decoder.decode(document)) as HarnessDoc;
  }
  return JSON.parse(decoder.decode(bytes)) as HarnessDoc;
}

/** A file that lives in memory. Somebody else can rewrite it, or make writing to it fail. */
function memoryFile(initial: string | Uint8Array, name = "harness.json") {
  const state = {
    bytes: typeof initial === "string" ? encoder.encode(initial) : initial,
    modified: 1000,
    writes: 0,
    permission: "granted" as PermissionState,
    failWrites: false,
    get text(): string {
      return decoder.decode(state.bytes);
    },
    set text(value: string) {
      state.bytes = encoder.encode(value);
    },
  };
  const handle: FileHandleLike = {
    name,
    getFile: () => {
      const copy = new Uint8Array(state.bytes);
      return Promise.resolve(new File([copy.buffer], name, { lastModified: state.modified }));
    },
    createWritable: () => {
      if (state.failWrites) return Promise.reject(new Error("disk full"));
      const chunks: Uint8Array[] = [];
      return Promise.resolve({
        write: (data: Uint8Array) => {
          chunks.push(data);
          return Promise.resolve();
        },
        close: () => {
          state.bytes = concat(chunks);
          state.modified += 10;
          state.writes++;
          return Promise.resolve();
        },
      });
    },
    queryPermission: () => Promise.resolve(state.permission),
    requestPermission: () => Promise.resolve(state.permission),
  };
  const outside = (text: string | Uint8Array): void => {
    state.bytes = typeof text === "string" ? encoder.encode(text) : text;
    state.modified += 500;
  };
  const title = (): string => docFromBytes(state.bytes).meta.title;
  return { state, handle, outside, title };
}

const drawing = (title: string): string => JSON.stringify({ version: DOC_VERSION, meta: { title } });
const legacyDrawing = (title: string): string =>
  JSON.stringify({ version: DOC_VERSION - 1, meta: { title } });

const t = ((key: string) => key) as Translate;

describe("localized file errors", () => {
  it("maps all native failure codes without exposing the original message", () => {
    const cases: Record<DiskFileProblem, string> = {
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
    for (const [problem, key] of Object.entries(cases)) {
      expect(describeFileError(new DiskFileError(problem as DiskFileProblem, "English diagnostic"), t)).toBe(
        key,
      );
    }
  });

  it("localizes JSON syntax and browser errors using their type or standard name", () => {
    expect(describeFileError(new SyntaxError("Unexpected token"), t)).toBe("file.error.invalidJson");
    expect(describeFileError(new DOMException("Raw text", "NotAllowedError"), t)).toBe(
      "file.error.permission",
    );
    expect(describeFileError(new DOMException("Raw text", "NotFoundError"), t)).toBe("file.error.notFound");
    expect(describeFileError(new Error("disk full"), t)).toBe("file.error.io");
  });
});

function setup(options: { permission?: PermissionState; translate?: Translate } = {}) {
  vi.useFakeTimers();
  const file = memoryFile(drawing("mine"));
  if (options.permission) file.state.permission = options.permission;
  const second = memoryFile(drawing("other file"), "second.json");
  const pickers = { open: file.handle, save: second.handle };
  const folder = new Map<string, ReturnType<typeof memoryFile>>();
  const getFileHandle = vi.fn((name: string, opts?: { create: boolean }) => {
    const existing = folder.get(name);
    if (existing) return Promise.resolve(existing.handle);
    if (!opts?.create) return Promise.reject(new DOMException("not found", "NotFoundError"));
    const created = memoryFile("", name);
    folder.set(name, created);
    return Promise.resolve(created.handle);
  });
  const showDirectoryPicker = vi.fn(() => Promise.resolve({ getFileHandle }));
  const showOpenFilePicker = vi.fn(() => Promise.resolve([pickers.open]));
  const showSaveFilePicker = vi.fn(() => Promise.resolve(pickers.save));
  const documentHandlers = new Map<string, () => void>();

  vi.stubGlobal("window", {
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id?: ReturnType<typeof setTimeout>) => clearTimeout(id),
    setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
    clearInterval: (id?: ReturnType<typeof setInterval>) => clearInterval(id),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    showOpenFilePicker,
    showSaveFilePicker,
    showDirectoryPicker,
  });
  const page = {
    addEventListener: (name: string, cb: () => void) => documentHandlers.set(name, cb),
    visibilityState: "visible",
  };
  vi.stubGlobal("document", page);

  const toast = { show: vi.fn(), error: vi.fn() } satisfies ToastApi;
  const dialogs = {
    confirm: vi.fn(() => Promise.resolve(true)),
    alert: vi.fn(() => Promise.resolve()),
    prompt: vi.fn(() => Promise.resolve(null)),
    choose: vi.fn(() => Promise.resolve(null)),
  };
  const store = new Store();
  const session: FileSession = createFileSession({
    store,
    toast,
    dialogs,
    t: options.translate ?? t,
    openWithoutLink: vi.fn(),
  });
  store.setPersister(() => session.queueAutosave());

  return {
    file,
    second,
    pickers,
    folder,
    getFileHandle,
    showDirectoryPicker,
    showOpenFilePicker,
    showSaveFilePicker,
    store,
    session,
    toast,
    dialogs,
    /** how many times a message was shown, by its key */
    shown: (key: string): number => toast.show.mock.calls.filter((c) => c[0] === key).length,
    edit: (title: string): void => void store.edit((d) => void (d.meta.title = title)),
    screen: (): string => store.doc.meta.title ?? "",
    hide: () => {
      page.visibilityState = "hidden";
      documentHandlers.get("visibilitychange")?.();
    },
    /** time passes: long enough for an autosave, and for the watcher to look */
    pass: async (ms = 1000): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms);
    },
  };
}

type Setup = ReturnType<typeof setup>;

describe("localized file picker filters", () => {
  it("uses the current translated description for both opening and saving a drawing", async () => {
    let description = "Чертёж жгута";
    const s = setup({ translate: (key) => (key === "file.jsonType" ? description : key) });
    await s.session.open();
    expect(s.showOpenFilePicker).toHaveBeenCalledWith({
      types: [
        {
          description,
          accept: { "application/json": [".json"], "application/zip": [".hdraw"] },
        },
      ],
      multiple: false,
    });

    description = "Disegno cablaggio";
    await s.session.saveAs();
    expect(s.showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({
        types: [
          {
            description,
            accept: { "application/json": [".json"], "application/zip": [".hdraw"] },
          },
        ],
      }),
    );
    expect(s.second.title()).toBe("mine");
  });
});

describe("approved revision files", () => {
  it("opens the signed revision without saving it, blocks editing and both Save commands", async () => {
    const s = setup();
    await s.session.open();
    const release = await prepareReleaseSnapshot(s.store.doc, "B", "Engineer", "en");
    s.file.outside(release.text);
    await s.session.reload();
    expect(s.store.readOnly).toBe(true);
    expect(s.session.autosaving).toBe(false);
    expect(s.session.captureCheckpoint().dirty).toBe(false);
    s.edit("cannot change");
    await s.pass();
    await s.session.save();
    await s.session.saveAs();
    expect(s.toast.error).toHaveBeenCalledWith("file.error.revisionReadOnly");
    expect(s.file.state.writes).toBe(0);
    expect(s.file.state.text).toBe(release.text);
    expect(s.showSaveFilePicker).not.toHaveBeenCalled();
    expect(s.showDirectoryPicker).not.toHaveBeenCalled();
    // The newly numbered draft is detached. Its browser Save As creates an exclusive new file.
    const draft = draftFromRevision(s.store.doc, "C");
    s.session.detach();
    s.store.load(draft);
    s.pickers.save = s.file.handle;
    await s.session.saveAs();
    expect(s.store.readOnly).toBe(false);
    expect(s.session.attached).toBe(true);
    expect(s.file.state.text).toBe(release.text);
    expect(s.file.state.writes).toBe(0);
    expect(s.showSaveFilePicker).not.toHaveBeenCalled();
    expect(s.showDirectoryPicker).toHaveBeenCalledOnce();
    const copy = [...s.folder.values()][0]!;
    expect(docFromBytes(copy.state.bytes).revisionInfo).toEqual({
      projectId: release.doc.revisionInfo!.projectId,
      parentId: "B",
    });
  });

  it("keeps a detached revision draft and reports failure if safe browser folder selection is unavailable", async () => {
    const s = setup();
    await s.session.open();
    const release = await prepareReleaseSnapshot(s.store.doc, "B", "Engineer", "en");
    s.file.outside(release.text);
    await s.session.reload();
    const draft = draftFromRevision(s.store.doc, "C");
    s.session.detach();
    s.store.load(draft);
    Object.defineProperty(window, "showDirectoryPicker", { value: undefined });
    await s.session.saveAs();
    expect(s.toast.error).toHaveBeenCalledWith("toast.saveFailed");
    expect(s.showSaveFilePicker).not.toHaveBeenCalled();
    expect(s.session.attached).toBe(false);
    expect(s.store.doc.meta.revision).toBe("C");
    expect(s.file.state.text).toBe(release.text);
  });

  it("keeps the approved drawing when Reload reads a checksum mismatch", async () => {
    const s = setup();
    await s.session.open();
    const release = await prepareReleaseSnapshot(s.store.doc, "B", "Engineer", "en");
    s.file.outside(release.text);
    await s.session.reload();
    const tampered = structuredClone(release.doc);
    tampered.meta.title = "tampered";
    s.file.outside(JSON.stringify(tampered));
    await s.session.reload();
    expect(s.dialogs.alert).toHaveBeenCalledWith(expect.objectContaining({ body: "dialog.invalidFile" }));
    expect(s.store.doc.meta.title).toBe("mine");
    expect(s.store.readOnly).toBe(true);
    expect(s.session.stale).toBe(true);
    await s.session.save();
    expect(s.file.state.writes).toBe(0);
  });

  it("refuses an explicit browser overwrite when a draft target became an approved snapshot", async () => {
    const s = setup();
    await s.session.open();
    const release = await prepareReleaseSnapshot(s.store.doc, "B", "Engineer", "en");
    s.edit("local draft edit");
    s.file.outside(release.text);
    await s.session.save();
    expect(s.dialogs.confirm).toHaveBeenCalled();
    expect(s.toast.error).toHaveBeenCalledWith("toast.saveFailed");
    expect(s.file.state.text).toBe(release.text);
    expect(s.file.state.writes).toBe(0);
  });
});

describe("component definition migration on disk", () => {
  it.each(["save", "saveAs", "autosave"] as const)(
    "writes the new component section through %s",
    async (action) => {
      const s = setup();
      const doc = emptyDoc();
      const connector = connectorTypeChoices(doc).find(({ id }) => id === "delphi-15300027")!;
      placeTypedConnector(doc, t, connector, { x: 0, y: 0 }, { x: 0, y: 0 });
      const legacy = JSON.stringify(doc);
      s.file.outside(legacy);
      await s.session.open();
      await s.pass();
      expect(s.file.state.text).toBe(legacy);
      if (action === "autosave") {
        s.edit("Updated");
        await s.pass();
      } else {
        await s.session[action]();
      }
      const saved = docFromBytes((action === "saveAs" ? s.second : s.file).state.bytes);
      expect(saved.connectorTypes).toBeUndefined();
      expect(saved.components).toMatchObject([{ id: connector.id, type: "connector" }]);
      expect(saved.tables).toEqual(s.store.doc.tables);
      if (action === "saveAs") expect(s.file.state.text).toBe(legacy);
    },
  );
});

const aptivHousing = "aptiv-33504115-black";
const previousTerminalIds = ["10781041"];
const currentTerminalIds = ["10863984", "10865152", "10863985"];

function pinTerminalIds(doc: HarnessDoc): string[] {
  const nodeId = doc.nodes[0]!.id;
  const contactId = connectorEndTargets(doc, nodeId).find(({ label }) => label === "5A")!.contactId;
  return connectorEndTerminalChoices(doc, nodeId, contactId)
    .map(({ id }) => id)
    .sort();
}

function drawingWithPreviousHousingRule(): HarnessDoc {
  const store = new Store();
  store.edit((doc) => {
    const connector = connectorTypeChoices(doc).find(({ id }) => id === aptivHousing)!;
    placeTypedConnector(doc, t, connector, { x: 0, y: 0 }, { x: 0, y: 0 });
    doc.meta.title = "On disk";
  });
  const doc = store.snapshot();
  const component = doc.components!.find(({ id }) => id === aptivHousing)!;
  const properties = component.properties as { compatibleTerminalIdsByPin: Record<string, string[]> };
  properties.compatibleTerminalIdsByPin["5A"] = previousTerminalIds;
  store.load(doc);
  expect(pinTerminalIds(store.doc)).toEqual(previousTerminalIds);
  return store.snapshot();
}

describe("refreshing connector snapshots from the library", () => {
  it.each([
    ["open", "save"],
    ["open", "autosave"],
    ["reload", "save"],
    ["reload", "autosave"],
    ["restore", "save"],
    ["restore", "autosave"],
  ] as const)("keeps %s clean and persists the current rule through %s", async (load, save) => {
    const s = setup();
    const doc = drawingWithPreviousHousingRule();
    const previousText = serializeDoc(doc);
    if (load === "reload") await s.session.open();
    s.file.outside(previousText);
    if (load === "restore") {
      const recovery = { ...doc, meta: { ...doc.meta, title: "Earlier recovery" } };
      expect(
        await s.session.restoreHandle(s.file.handle, recovery, {
          attached: true,
          dirty: false,
          stale: false,
          requiresNewCopy: false,
        }),
      ).toBe(true);
    } else if (load === "reload") {
      await s.session.reload();
    } else {
      await s.session.openHandle(s.file.handle);
    }
    expect(s.screen()).toBe("On disk");
    expect(pinTerminalIds(s.store.doc)).toEqual([...currentTerminalIds].sort());
    expect(s.session.captureCheckpoint()).toMatchObject({ attached: true, dirty: false, stale: false });
    await s.pass(4000);
    await s.session.flush();
    expect(s.file.state.writes).toBe(0);
    expect(s.file.state.text).toBe(previousText);

    if (save === "autosave") {
      s.edit("Edited title");
      await s.pass();
      expect(s.file.title()).toBe("Edited title");
    } else {
      await s.session.save();
    }
    expect(s.file.state.writes).toBe(1);
    const saved = JSON.parse(s.file.state.text) as HarnessDoc;
    expect(
      saved.components?.find(({ id, type }) => id === aptivHousing && type === "connector"),
    ).toMatchObject({
      properties: { compatibleTerminalIdsByPin: { "5A": currentTerminalIds } },
    });
    expect(s.session.captureCheckpoint().dirty).toBe(false);
    await s.session.openHandle(s.file.handle);
    expect(pinTerminalIds(s.store.doc)).toEqual([...currentTerminalIds].sort());
    await s.pass();
    expect(s.file.state.writes).toBe(1);
  });

  it("recognizes a completed write from dirty recovery using the saved rule", async () => {
    const s = setup();
    const doc = drawingWithPreviousHousingRule();
    s.file.outside(serializeDoc(doc));
    expect(
      await s.session.restoreHandle(s.file.handle, doc, {
        attached: true,
        dirty: true,
        stale: false,
        requiresNewCopy: false,
        acceptedRevision: "previous-revision",
      }),
    ).toBe(true);
    expect(s.session.captureCheckpoint()).toMatchObject({ attached: true, dirty: false, stale: false });
    expect(pinTerminalIds(s.store.doc)).toEqual(previousTerminalIds);
    await s.pass(4000);
    expect(s.file.state.writes).toBe(0);
  });

  it("preserves unsaved recovery and its old rule in a stale tab", async () => {
    const s = setup();
    const doc = drawingWithPreviousHousingRule();
    s.file.outside(serializeDoc(doc));
    const recovery = { ...doc, meta: { ...doc.meta, title: "Unsaved work" } };
    expect(
      await s.session.restoreHandle(s.file.handle, recovery, {
        attached: true,
        dirty: true,
        stale: true,
        requiresNewCopy: false,
      }),
    ).toBe(true);
    expect(s.screen()).toBe("Unsaved work");
    expect(pinTerminalIds(s.store.doc)).toEqual(previousTerminalIds);
    expect(s.session.captureCheckpoint()).toMatchObject({ dirty: true, stale: true });
    await s.pass(4000);
    expect(s.file.state.writes).toBe(0);
  });

  it("keeps an approved drawing's saved rule on Open, Reload and clean restore", async () => {
    const s = setup();
    const doc = drawingWithPreviousHousingRule();
    const release = await prepareReleaseSnapshot(doc, "B", "Engineer", "en");
    s.file.outside(release.text);
    await s.session.openHandle(s.file.handle);
    expect(s.store.readOnly).toBe(true);
    expect(pinTerminalIds(s.store.doc)).toEqual(previousTerminalIds);
    await s.session.reload();
    expect(pinTerminalIds(s.store.doc)).toEqual(previousTerminalIds);
    s.session.detach();
    expect(
      await s.session.restoreHandle(s.file.handle, undefined, {
        attached: true,
        dirty: false,
        stale: false,
        requiresNewCopy: true,
      }),
    ).toBe(true);
    expect(s.store.readOnly).toBe(true);
    expect(pinTerminalIds(s.store.doc)).toEqual(previousTerminalIds);
    expect(s.session.captureCheckpoint()).toMatchObject({ dirty: false, stale: false });
    await s.pass(4000);
    expect(s.file.state.writes).toBe(0);
    expect(s.file.state.text).toBe(release.text);
  });
});

/** Opens the file and lets whatever that raised settle. */
async function opened(): Promise<Setup> {
  const s = setup();
  await s.session.open();
  await s.pass();
  return s;
}

/** The file was changed from outside and the window has Reloaded: the screen holds the outside drawing. */
async function reloaded(s: Setup): Promise<void> {
  s.file.outside(drawing("theirs"));
  await s.session.reload();
  await s.pass();
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("autosave", () => {
  it("keeps an opened drawing clean when a previously absent library appears", async () => {
    const { components } = await readLibrarySource(
      fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
    );
    setLibraryComponents([]);
    try {
      const s = setup();
      s.file.outside(
        JSON.stringify({
          ...emptyDoc(),
          nodes: [
            {
              id: "bare",
              kind: "connector",
              name: "C1",
              style: "none",
              endProtection: { contacts: [{ contactId: "", terminalId: "G155" }] },
            },
          ],
        }),
      );
      await s.session.open();
      expect(s.session.captureCheckpoint().dirty).toBe(false);
      setLibraryComponents(components);
      expect(s.session.captureCheckpoint().dirty).toBe(false);
      await s.pass();
      expect(s.file.state.writes).toBe(0);
      s.edit("edited title");
      await s.pass();
      expect(s.file.state.writes).toBe(1);
      expect((JSON.parse(s.file.state.text) as HarnessDoc).components).toEqual([]);
    } finally {
      setLibraryComponents(components);
    }
  });

  it("writes an edit a moment after it is made, not at once, and not when nothing changed", async () => {
    const s = await opened();
    expect(s.file.state.writes).toBe(0);
    s.edit("edited");
    await s.pass(100);
    expect(s.file.state.writes).toBe(0);
    await s.pass(800);
    expect(s.file.state.writes).toBe(1);
    expect(s.file.title()).toBe("edited");
    await s.pass(5000);
    expect(s.file.state.writes).toBe(1);
  });

  it("writes only the last of several quick edits", async () => {
    const s = await opened();
    for (const title of ["a", "b", "c"]) {
      s.edit(title);
      await s.pass(200);
    }
    await s.pass(1000);
    expect(s.file.state.writes).toBe(1);
    expect(s.file.title()).toBe("c");
  });

  it("does not write when write permission was refused", async () => {
    const s = setup({ permission: "denied" });
    await s.session.open();
    s.edit("edited");
    await s.pass(2000);
    expect(s.session.autosaving).toBe(false);
    expect(s.file.state.writes).toBe(0);
  });

  it("says once when a write fails, and goes on when it works again", async () => {
    const s = await opened();
    s.file.state.failWrites = true;
    s.edit("a");
    await s.pass(1000);
    s.edit("b");
    await s.pass(1000);
    expect(s.toast.error.mock.calls.filter((c) => c[0] === "toast.autosaveFailed")).toHaveLength(1);
    s.file.state.failWrites = false;
    s.edit("c");
    await s.pass(1000);
    expect(s.file.title()).toBe("c");
  });
});

describe("a change made from outside", () => {
  it("stops autosave, which would overwrite it, and says so once", async () => {
    const s = await opened();
    s.file.outside(drawing("theirs"));
    await s.pass(2100); // the watcher looks every two seconds
    expect(s.session.stale).toBe(true);
    s.edit("a");
    s.edit("b");
    await s.pass(2000);
    expect(s.file.state.writes).toBe(0);
    expect(s.file.title()).toBe("theirs");
    expect(s.shown("toast.fileChanged")).toBe(1);
  });

  it("is brought in by Reload, which writes nothing and lets autosave go on", async () => {
    const s = await opened();
    await reloaded(s);
    expect(s.screen()).toBe("theirs");
    expect(s.session.stale).toBe(false);
    expect(s.file.state.writes).toBe(0);
    s.edit("after");
    await s.pass();
    expect(s.file.title()).toBe("after");
  });
});

describe("Ctrl+Z after a Reload never puts the old drawing back on the file", () => {
  it.each([150, 500])("Reload, Ctrl+Z, then an edit %i ms later", async (later) => {
    const s = await opened();
    await reloaded(s);
    s.store.undo();
    await s.pass(later);
    s.edit("late");
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);
    expect(s.file.title()).toBe("theirs");
    expect(s.session.stale).toBe(true);
    expect(s.shown("toast.undoReload")).toBe(1);
  });

  it("Reload, an edit that was saved, then Ctrl+Z twice", async () => {
    const s = await opened();
    await reloaded(s);
    s.edit("edited");
    await s.pass();
    expect(s.file.state.writes).toBe(1);
    s.store.undo();
    s.store.undo();
    expect(s.screen()).toBe("mine");
    await s.pass(3000);
    expect(s.file.state.writes).toBe(1);
    expect(s.file.title()).toBe("edited");
    expect(s.shown("toast.undoReload")).toBe(1);
  });

  it("Reload, an edit, and two Ctrl+Z inside the autosave delay", async () => {
    const s = await opened();
    await reloaded(s);
    s.edit("edited");
    s.store.undo();
    s.store.undo();
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);
    expect(s.file.title()).toBe("theirs");
  });

  it("a Redo does not let it go", async () => {
    const s = await opened();
    await reloaded(s);
    s.store.undo();
    s.store.redo();
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);
    expect(s.session.autosaving).toBe(false);
  });

  it("holds against many edits after the undo", async () => {
    const s = await opened();
    await reloaded(s);
    s.store.undo();
    for (const title of ["a", "b", "c", "d"]) {
      s.edit(title);
      await s.pass(300);
    }
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);
    expect(s.file.title()).toBe("theirs");
  });

  it("still holds after a second Reload that found nothing new", async () => {
    const s = await opened();
    await reloaded(s);
    await s.session.reload(); // the file has not changed since
    await s.pass();
    s.store.undo(); // back to the drawing the first Reload brought in: the file's own
    s.store.undo(); // back to the one it replaced
    await s.pass(3000);
    expect(s.screen()).toBe("mine");
    expect(s.file.state.writes).toBe(0);
    expect(s.file.title()).toBe("theirs");
    expect(s.session.stale).toBe(true);
  });
});

describe("what lets the hold go", () => {
  /** Reload, then Ctrl+Z: the drawing on screen is the one the Reload replaced, and the file is on hold. */
  async function held(): Promise<Setup> {
    const s = await opened();
    await reloaded(s);
    s.store.undo();
    s.edit("late");
    await s.pass(2000);
    expect(s.file.state.writes).toBe(0);
    expect(s.session.autosaving).toBe(false);
    s.toast.show.mockClear();
    return s;
  }

  it("the next Reload does, at once: no second toast, no amber button, edits are written", async () => {
    const s = await held();
    await s.session.reload();
    await s.pass();
    expect(s.session.stale).toBe(false);
    expect(s.session.autosaving).toBe(true);
    expect(s.shown("toast.undoReload")).toBe(0);
    expect(s.shown("toast.fileChanged")).toBe(0);
    expect(s.shown("toast.reloaded")).toBe(1);
    s.edit("after");
    await s.pass();
    expect(s.file.state.writes).toBe(1);
    expect(s.file.title()).toBe("after");
  });

  it("opening the file does, and the toast does not say anything about undoing", async () => {
    const s = await held();
    await s.session.open();
    await s.pass();
    expect(s.session.stale).toBe(false);
    expect(s.session.autosaving).toBe(true);
    expect(s.shown("toast.undoReload")).toBe(0);
    expect(s.shown("toast.openedFile")).toBe(1);
    s.edit("after");
    await s.pass();
    expect(s.file.title()).toBe("after");
  });

  it("a Save that was confirmed does: the file gets what is on screen, and then autosave goes on", async () => {
    const s = await held();
    await s.session.save();
    expect(s.dialogs.confirm).toHaveBeenCalledTimes(1);
    expect(s.file.title()).toBe("late");
    expect(s.session.stale).toBe(false);
    s.edit("after");
    await s.pass();
    expect(s.file.title()).toBe("after");
  });

  it("a Save that was not confirmed does not: nothing is written and it stays on hold", async () => {
    const s = await held();
    s.dialogs.confirm.mockResolvedValueOnce(false);
    await s.session.save();
    expect(s.file.state.writes).toBe(0);
    s.edit("after");
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);
    expect(s.file.title()).toBe("theirs");
  });

  it("Save as does: the drawing goes to the new file, and autosave follows it there", async () => {
    const s = await held();
    await s.session.saveAs();
    expect(s.second.title()).toBe("late");
    expect(s.session.name).toBe("second.json");
    expect(s.file.state.writes).toBe(0);
    s.edit("after");
    await s.pass();
    expect(s.second.title()).toBe("after");
    expect(s.file.title()).toBe("theirs");
  });

  it("unlinking the file does: nothing is written to it, and the next file starts clean", async () => {
    const s = await held();
    s.session.detach();
    expect(s.session.attached).toBe(false);
    s.edit("elsewhere");
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);
    await s.session.open();
    await s.pass();
    s.edit("again");
    await s.pass();
    expect(s.file.title()).toBe("again");
  });

  it("nothing else does: time, further edits and the watcher leave it on hold", async () => {
    const s = await held();
    for (let i = 0; i < 5; i++) {
      s.edit(`edit ${i}`);
      await s.pass(2500);
    }
    expect(s.file.state.writes).toBe(0);
    expect(s.session.autosaving).toBe(false);
    expect(s.file.title()).toBe("theirs");
  });
});

describe("a Reload that finds nothing to protect", () => {
  it("leaves undo alone: it writes the earlier drawing, which is the file's own history", async () => {
    const s = await opened();
    await s.session.reload(); // the file says what the screen says
    await s.pass();
    s.edit("x");
    await s.pass();
    expect(s.file.title()).toBe("x");
    s.store.undo();
    await s.pass();
    expect(s.file.title()).toBe("mine");
    expect(s.shown("toast.undoReload")).toBe(0);
  });
});

describe("a file that is not a drawing", () => {
  it("is not loaded: the screen stays, the file is not written, and a good file recovers", async () => {
    const s = await opened();
    s.file.outside("this is not json");
    await s.session.reload();
    expect(s.dialogs.alert).toHaveBeenCalledTimes(1);
    expect(s.screen()).toBe("mine");
    expect(s.session.stale).toBe(true);
    s.edit("edited");
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);

    s.file.outside(drawing("repaired"));
    await s.session.reload();
    await s.pass();
    expect(s.screen()).toBe("repaired");
    expect(s.session.stale).toBe(false);
    s.edit("after");
    await s.pass();
    expect(s.file.title()).toBe("after");
  });

  it("does not let go of a hold that a Reload could not finish", async () => {
    const s = await opened();
    await reloaded(s);
    s.store.undo();
    s.edit("late");
    await s.pass(2000);
    s.file.outside("this is not json");
    await s.session.reload();
    s.edit("again");
    await s.pass(3000);
    expect(s.file.state.writes).toBe(0);
    expect(s.session.autosaving).toBe(false);
  });
});

describe("Save", () => {
  it("says why it failed, and writes nothing", async () => {
    const s = await opened();
    s.file.state.failWrites = true;
    await s.session.save();
    expect(s.toast.error).toHaveBeenCalledTimes(1);
    expect(s.toast.error.mock.calls[0]?.[0]).toBe("toast.saveFailed");
    expect(s.file.state.writes).toBe(0);
  });

  it("asks before overwriting a file that was changed from outside, and writes on a yes", async () => {
    const s = await opened();
    s.file.outside(drawing("theirs"));
    await s.pass(2100);
    s.edit("mine again");
    await s.session.save();
    expect(s.dialogs.confirm).toHaveBeenCalledTimes(1);
    expect(s.file.title()).toBe("mine again");
  });
});

describe("saving a migrated drawing", () => {
  async function openedLegacy(text = legacyDrawing("mine")): Promise<Setup> {
    const s = setup();
    s.file.outside(text);
    await s.session.open();
    return s;
  }

  it.each([legacyDrawing("mine"), JSON.stringify({ meta: { title: "mine" } })])(
    "keeps the original bytes with edits, background autosave and direct Save (%s)",
    async (source) => {
      const s = await openedLegacy(source);
      expect(s.screen()).toBe("mine");
      expect(s.session.attached).toBe(true);
      expect(s.session.autosaving).toBe(false);
      s.edit("edited");
      s.hide();
      await s.pass(2500);
      await s.session.save();
      expect(s.file.state.text).toBe(source);
      expect(s.file.state.writes).toBe(0);
      expect(s.showSaveFilePicker).not.toHaveBeenCalled();
      expect(s.showDirectoryPicker).not.toHaveBeenCalled();
      expect(s.toast.error).toHaveBeenCalledWith("file.error.migratedSaveAs");
    },
  );

  it("uses a unique name in the selected folder and sends later autosaves only there", async () => {
    const s = await openedLegacy();
    const uuid = "00000000-0000-4000-8000-000000000001";
    vi.spyOn(crypto, "randomUUID").mockReturnValue(uuid);
    const occupied = `mine-${uuid}.hdraw`;
    const unique = `mine-${uuid}-2.hdraw`;
    const existing = memoryFile(drawing("other"), occupied);
    s.folder.set(occupied, existing);
    await s.session.saveAs();
    expect(s.showDirectoryPicker).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(s.showSaveFilePicker).not.toHaveBeenCalled();
    expect(s.session.name).toBe(unique);
    expect(s.session.autosaving).toBe(true);
    expect(s.folder.get(unique)?.title()).toBe("mine");
    expect(docFromBytes(s.folder.get(unique)!.state.bytes)).toMatchObject({ version: DOC_VERSION });
    expect(existing.state.writes).toBe(0);
    s.edit("after");
    await s.pass();
    expect(s.folder.get(unique)?.title()).toBe("after");
    expect(s.file.state.text).toBe(legacyDrawing("mine"));
    expect(s.file.state.writes).toBe(0);
  });

  it("checks whether a newly obtained entry aliases the protected source", async () => {
    const s = await openedLegacy();
    const alias = {
      ...s.file.handle,
      isSameEntry: (other: FileHandleLike) => Promise.resolve(other === s.file.handle),
    };
    s.getFileHandle.mockRejectedValueOnce(new DOMException("not found", "NotFoundError"));
    s.getFileHandle.mockResolvedValueOnce(alias);
    await s.session.saveAs();
    expect(s.session.name).toMatch(/^mine-[a-f\d-]{36}-2\.hdraw$/i);
    expect(s.file.state.text).toBe(legacyDrawing("mine"));
    expect(s.file.state.writes).toBe(0);
  });

  it("autosaves edits made while the new copy is being written once the copy is linked", async () => {
    const s = await openedLegacy();
    const copy = memoryFile("", "mine.json");
    const createWritable = copy.handle.createWritable;
    let finishWrite!: () => void;
    copy.handle.createWritable = vi.fn(async () => {
      await new Promise<void>((resolve) => (finishWrite = resolve));
      return createWritable();
    });
    s.getFileHandle.mockRejectedValueOnce(new DOMException("not found", "NotFoundError"));
    s.getFileHandle.mockResolvedValueOnce(copy.handle);
    const saving = s.session.saveAs();
    await s.pass(0);
    expect(copy.handle.createWritable).toHaveBeenCalledTimes(1);
    s.edit("while saving");
    copy.handle.createWritable = createWritable;
    finishWrite();
    await saving;
    expect(copy.title()).toBe("mine");
    await s.pass();
    expect(copy.title()).toBe("while saving");
    expect(s.file.state.writes).toBe(0);
  });

  it("reports unavailable folder selection without falling back to the truncating picker", async () => {
    const s = await openedLegacy();
    Object.assign(window, { showDirectoryPicker: undefined });
    await s.session.saveAs();
    expect(s.toast.error).toHaveBeenCalledWith("toast.saveFailed");
    expect(s.showSaveFilePicker).not.toHaveBeenCalled();
    expect(s.file.state.writes).toBe(0);
  });

  it("keeps the source protected if the folder picker is dismissed or writing the copy fails", async () => {
    const s = await openedLegacy();
    s.showDirectoryPicker.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"));
    await s.session.saveAs();
    expect(s.toast.error).not.toHaveBeenCalled();
    expect(s.session.name).toBe("harness.json");
    expect(s.session.autosaving).toBe(false);
    const failed = memoryFile("", "mine.json");
    failed.state.failWrites = true;
    s.getFileHandle.mockRejectedValueOnce(new DOMException("not found", "NotFoundError"));
    s.getFileHandle.mockResolvedValueOnce(failed.handle);
    await s.session.saveAs();
    expect(s.toast.error.mock.calls[0]?.[0]).toBe("toast.saveFailed");
    expect(s.session.name).toBe("harness.json");
    expect(s.session.autosaving).toBe(false);
    expect(s.file.state.text).toBe(legacyDrawing("mine"));
    expect(s.file.state.writes).toBe(0);
  });

  it("protects the source through Reload and undo even after another app upgrades its contents", async () => {
    const s = await openedLegacy();
    s.file.outside(drawing("from outside"));
    await s.session.reload();
    expect(s.screen()).toBe("from outside");
    s.store.undo();
    expect(s.screen()).toBe("mine");
    s.edit("after");
    await s.pass(3000);
    await s.session.save();
    expect(s.file.state.text).toBe(drawing("from outside"));
    expect(s.file.state.writes).toBe(0);
  });

  it("does not retarget a pending confirmed Save to a newly opened legacy file", async () => {
    const s = await opened();
    s.file.outside(drawing("changed"));
    await s.pass(2100);
    let confirm!: (confirmed: boolean) => void;
    s.dialogs.confirm.mockImplementationOnce(() => new Promise((resolve) => (confirm = resolve)));
    const saving = s.session.save();
    await s.pass(0);
    expect(s.dialogs.confirm).toHaveBeenCalledTimes(1);
    s.second.outside(legacyDrawing("other file"));
    s.pickers.open = s.second.handle;
    await s.session.open();
    confirm(true);
    await saving;
    await s.pass();
    expect(s.session.name).toBe("second.json");
    expect(s.second.state.text).toBe(legacyDrawing("other file"));
    expect(s.second.state.writes).toBe(0);
  });

  it("reloads a legacy replacement before a pending save can overwrite it", async () => {
    const s = await opened();
    s.file.outside(drawing("changed"));
    await s.pass(2100);
    let confirm!: (confirmed: boolean) => void;
    s.dialogs.confirm.mockImplementationOnce(() => new Promise((resolve) => (confirm = resolve)));
    const saving = s.session.save();
    await s.pass(0);
    expect(s.dialogs.confirm).toHaveBeenCalledTimes(1);
    s.file.outside(legacyDrawing("from outside"));
    await s.session.reload();
    confirm(true);
    await saving;
    expect(s.file.state.text).toBe(legacyDrawing("from outside"));
    expect(s.file.state.writes).toBe(0);
  });

  it("keeps a failed Open from routing the next Save to the unread legacy file", async () => {
    const s = await opened();
    const source = legacyDrawing("legacy source");
    s.second.outside(source);
    const read = s.second.handle.getFile;
    s.second.handle.getFile = vi.fn().mockRejectedValueOnce(new Error("locked")).mockImplementation(read);
    s.pickers.open = s.second.handle;
    await s.session.open();
    expect(s.dialogs.alert).toHaveBeenCalledTimes(1);
    expect(s.screen()).toBe("mine");
    expect(s.session.name).toBe("harness.json");
    s.edit("current drawing");
    await s.session.save();
    expect(s.file.title()).toBe("current drawing");
    expect(s.second.state.text).toBe(source);
    expect(s.second.state.writes).toBe(0);
  });

  it.each([false, true])("ignores an old Reload after New, including read failures: %s", async (fails) => {
    const s = await openedLegacy();
    let finish!: () => void;
    const read = vi.fn(
      () =>
        new Promise<File>((resolve, reject) => {
          finish = () => {
            if (fails) reject(new Error("locked"));
            else resolve(new File([legacyDrawing("from disk")], "harness.json"));
          };
        }),
    );
    s.file.handle.getFile = read;
    const reloading = s.session.reload();
    await s.pass(0);
    expect(read).toHaveBeenCalledTimes(1);
    s.session.detach();
    s.store.load({ version: DOC_VERSION, meta: { title: "new drawing" } });
    finish();
    await reloading;
    expect(s.screen()).toBe("new drawing");
    expect(s.session.attached).toBe(false);
    expect(s.shown("toast.reloaded")).toBe(0);
    expect(s.dialogs.alert).not.toHaveBeenCalled();
    expect(s.file.state.writes).toBe(0);
  });

  it("keeps simultaneous copies from separate sessions distinct in the same folder", async () => {
    const s = await openedLegacy();
    const otherStore = new Store();
    const other = createFileSession({
      store: otherStore,
      toast: s.toast,
      dialogs: s.dialogs,
      t,
      openWithoutLink: vi.fn(),
    });
    s.second.outside(legacyDrawing("mine"));
    s.pickers.open = s.second.handle;
    await other.open();
    s.store.edit((doc) => void (doc.meta.description = "first copy"));
    otherStore.edit((doc) => void (doc.meta.description = "second copy"));
    const getFileHandle = s.getFileHandle.getMockImplementation()!;
    let checks = 0;
    let checkedBoth!: () => void;
    const both = new Promise<void>((resolve) => (checkedBoth = resolve));
    s.getFileHandle.mockImplementation(async (name, opts) => {
      if (!opts?.create) {
        if (++checks === 2) checkedBoth();
        await both;
      }
      return getFileHandle(name, opts);
    });

    await Promise.all([s.session.saveAs(), other.saveAs()]);
    expect(s.session.name).not.toBe(other.name);
    expect(s.folder.size).toBe(2);
    expect(docFromBytes(s.folder.get(s.session.name!)!.state.bytes)).toMatchObject({
      meta: { description: "first copy" },
    });
    expect(docFromBytes(s.folder.get(other.name!)!.state.bytes)).toMatchObject({
      meta: { description: "second copy" },
    });
    expect(s.file.state.writes + s.second.state.writes).toBe(0);
  });
});

describe("hdraw files", () => {
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

  async function archiveFixture(title: string) {
    const base = normalizedDoc();
    base.meta.partNumber = "PN-77";
    base.meta.title = "Revision base";
    const release = await prepareReleaseSnapshot(base, "A", "Engineer", "en");
    const working = draftFromRevision(release.doc, "B");
    working.meta.title = title;
    const hash = bytesToHex(sha256(encoder.encode(SVG)));
    const assets = { [hash]: SVG };
    const packed = await packDrawingArchive(JSON.parse(serializeDoc(working)), {
      revisions: [{ id: "A", text: release.text }],
      assets,
    });
    return { packed, working, assets, release };
  }

  function normalizedDoc(): HarnessDoc {
    const store = new Store();
    store.load(emptyDoc());
    return store.doc;
  }

  it("opens .hdraw, autosaves JSON-preserving revisions and assets, and keeps binary stale/reload/undo rules", async () => {
    const fixture = await archiveFixture("Working");
    const initialContents = await unpackDrawingArchive(fixture.packed);
    const s = setup();
    const file = memoryFile(fixture.packed, "drawing.hdraw");
    s.pickers.open = file.handle;
    await s.session.open();
    expect(s.session.name).toBe("drawing.hdraw");
    expect(s.screen()).toBe("Working");
    expect(s.session.autosaving).toBe(true);

    s.edit("Edited in hdraw");
    await s.pass();
    expect(file.state.writes).toBe(1);
    const saved = await unpackDrawingArchive(file.state.bytes);
    expect(saved.document).toMatchObject({ meta: { title: "Edited in hdraw" } });
    expect(saved.revisions.map(({ id, bytes }) => ({ id, bytes }))).toEqual(
      initialContents.revisions.map(({ id, bytes }) => ({ id, bytes })),
    );
    expect(saved.assets).toEqual(fixture.assets);
    expect(s.session.captureCheckpoint().dirty).toBe(false);

    const outside = await archiveFixture("Outside");
    file.outside(outside.packed);
    await s.pass(2100);
    expect(s.session.stale).toBe(true);
    s.edit("local");
    await s.pass();
    expect(file.state.writes).toBe(1);
    await s.session.reload();
    expect(s.screen()).toBe("Outside");
    expect(s.session.stale).toBe(false);

    const reloaded = await archiveFixture("After reload");
    file.outside(reloaded.packed);
    await s.session.reload();
    s.store.undo();
    s.edit("undo edit");
    await s.pass(3000);
    expect(file.state.writes).toBe(1);
    expect(s.screen()).toBe("undo edit");
    expect(s.session.stale).toBe(true);
  });

  it("writes a new hdraw from Save As and carries archive revisions on later autosaves", async () => {
    const fixture = await archiveFixture("Working");
    const s = setup();
    const source = memoryFile(fixture.packed, "drawing.hdraw");
    const target = memoryFile("", "copy.hdraw");
    s.pickers.open = source.handle;
    s.pickers.save = target.handle;
    await s.session.open();
    s.edit("Saved elsewhere");
    await s.session.saveAs();
    expect(s.session.name).toBe("copy.hdraw");
    expect(target.state.writes).toBe(1);
    const first = await unpackDrawingArchive(target.state.bytes);
    expect(first.document).toMatchObject({ meta: { title: "Saved elsewhere" } });
    expect(first.revisions).toHaveLength(1);
    expect(first.revisions[0]!.bytes).toEqual(
      (await unpackDrawingArchive(fixture.packed)).revisions[0]!.bytes,
    );
    expect(first.assets).toEqual(fixture.assets);

    s.edit("Later edit");
    await s.pass();
    expect(target.state.writes).toBe(2);
    const second = await unpackDrawingArchive(target.state.bytes);
    expect(second.document).toMatchObject({ meta: { title: "Later edit" } });
    expect(second.revisions).toHaveLength(1);
    expect(second.assets).toEqual(fixture.assets);
  });

  it("keeps the archive history in a browser download after fallback open", async () => {
    const fixture = await archiveFixture("Downloaded");
    const contents = await unpackDrawingArchive(fixture.packed);
    const s = setup();
    const plainDrawing = { ...fixture.working };
    delete plainDrawing.revisionInfo;
    s.store.load({ ...plainDrawing, meta: { ...plainDrawing.meta, title: "Downloaded" } });
    s.session.detach();
    s.session.setArchiveState({ revisions: contents.revisions, assets: contents.assets });

    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.showOpenFilePicker = undefined;
    win.showSaveFilePicker = undefined;
    let blob: Blob | undefined;
    let filename = "";
    const anchor = {
      href: "",
      download: "",
      rel: "",
      style: {} as Record<string, string>,
      click() {
        filename = this.download;
      },
      remove() {},
    };
    const page = (globalThis as unknown as { document: Record<string, unknown> }).document;
    page.createElement = () => anchor;
    page.body = { appendChild: vi.fn() };
    vi.stubGlobal("URL", {
      createObjectURL: (value: Blob) => {
        blob = value;
        return "blob:test";
      },
      revokeObjectURL: vi.fn(),
    });

    s.edit("Downloaded edit");
    await s.session.saveAs();
    expect(filename).toBe("PN-77.hdraw");
    const saved = await unpackDrawingArchive(new Uint8Array(await blob!.arrayBuffer()));
    expect(saved.document).toMatchObject({ meta: { title: "Downloaded edit" } });
    expect(saved.revisions).toHaveLength(1);
    expect(saved.assets).toEqual(fixture.assets);
  });

  it("opens a revision selector read-only and carries the archive history into a new draft", async () => {
    const fixture = await archiveFixture("Working");
    const contents = await unpackDrawingArchive(fixture.packed);
    const s = setup();
    const source = memoryFile(fixture.packed, "drawing.hdraw");
    await s.session.openHandle(source.handle, "A");
    expect(s.store.readOnly).toBe(true);
    expect(s.store.doc.meta.revision).toBe("A");
    expect(s.session.revision).toBe("A");
    expect(s.session.format).toBe("hdraw");
    expect(s.session.autosaving).toBe(false);
    expect(s.session.requiresNewCopy).toBe(true);
    expect(s.session.captureCheckpoint().dirty).toBe(false);
    s.edit("cannot change");
    await s.pass();
    await s.session.save();
    await s.session.saveAs();
    expect(s.toast.error).toHaveBeenCalledWith("file.error.revisionReadOnly");
    expect(source.state.writes).toBe(0);
    expect(s.session.archiveState()).toEqual({ revisions: contents.revisions, assets: contents.assets });

    const draft = draftFromRevision(s.store.doc, "C");
    const archive = s.session.archiveState();
    s.session.detach();
    s.session.setArchiveState(archive ?? null);
    s.store.load(draft, { reason: "new-revision" });
    await s.session.saveAs();
    expect(s.folder.size).toBe(1);
    const copy = [...s.folder.values()][0]!;
    expect(copy.state.writes).toBe(1);
    const saved = await unpackDrawingArchive(copy.state.bytes);
    expect(saved.document).toMatchObject({
      meta: { revision: "C" },
      revisionInfo: { projectId: fixture.release.doc.revisionInfo!.projectId, parentId: "A" },
    });
    expect(saved.revisions.map(({ id, bytes }) => ({ id, bytes }))).toEqual(
      contents.revisions.map(({ id, bytes }) => ({ id, bytes })),
    );
    expect(saved.assets).toEqual(fixture.assets);
  });

  it("restores a revision selector as read-only without writing or autosaving", async () => {
    const fixture = await archiveFixture("Working");
    const s = setup();
    const source = memoryFile(fixture.packed, "drawing.hdraw");
    expect(
      await s.session.restoreHandle(
        source.handle,
        undefined,
        { attached: true, dirty: false, stale: false, requiresNewCopy: true, acceptedRevision: "1" },
        "A",
      ),
    ).toBe(true);
    expect(s.store.doc.meta.revision).toBe("A");
    expect(s.store.readOnly).toBe(true);
    expect(s.session.revision).toBe("A");
    expect(s.session.requiresNewCopy).toBe(true);
    s.edit("blocked");
    await s.pass(4000);
    expect(source.state.writes).toBe(0);
    expect(s.session.stale).toBe(false);
  });

  it("accepts a published archive revision as its own baseline and keeps the new revision on autosave", async () => {
    const fixture = await archiveFixture("Working");
    const releaseB = await prepareReleaseSnapshot(fixture.working, "B", "Engineer", "en");
    const published = (await appendDrawingArchiveRevision(fixture.packed, releaseB.text)).bytes;
    const s = setup();
    const file = memoryFile(fixture.packed, "drawing.hdraw");
    s.pickers.open = file.handle;
    await s.session.open();
    file.outside(published);
    expect(await s.session.acceptPublishedRevision("next-revision")).toBe(true);
    expect(s.session.stale).toBe(false);
    s.edit("Edited after publication");
    await s.pass();
    expect(file.state.writes).toBe(1);
    const saved = await unpackDrawingArchive(file.state.bytes);
    expect(saved.document).toMatchObject({ meta: { title: "Edited after publication" } });
    expect(saved.revisions.map(({ id }) => id)).toEqual(["A", "B"]);
    expect(saved.assets).toEqual(fixture.assets);
  });

  it("keeps a linked .json file as JSON while saveAs defaults to .hdraw", async () => {
    const s = setup();
    await s.session.open();
    s.edit("JSON edit");
    await s.pass();
    expect(s.file.state.text.startsWith("{")).toBe(true);
    expect(JSON.parse(s.file.state.text)).toMatchObject({ meta: { title: "JSON edit" } });
    await s.session.saveAs();
    expect(isZip(s.second.state.bytes)).toBe(true);
    expect((await unpackDrawingArchive(s.second.state.bytes)).document).toMatchObject({
      meta: { title: "JSON edit" },
    });
  });

  it("reports damaged and unsupported archives with archive errors", async () => {
    const translate: Translate = (key, params) => [key, params?.error].filter(Boolean).join(":");
    const s = setup({ translate });
    const damaged = memoryFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), "broken.hdraw");
    s.pickers.open = damaged.handle;
    await s.session.open();
    expect(s.dialogs.alert).toHaveBeenCalledWith({
      title: "topbar.open",
      body: "dialog.invalidFile:file.error.archiveDamaged",
    });
    expect(s.session.attached).toBe(false);

    const manifest = {
      format: "hdraw",
      formatVersion: 2,
      document: "document.json",
      documentSha256: "0".repeat(64),
      revisions: [],
      assets: [],
    };
    const unsupported = zipSync({
      "manifest.json": encoder.encode(JSON.stringify(manifest)),
      "document.json": encoder.encode("{}"),
    });
    const future = memoryFile(unsupported, "future.hdraw");
    s.pickers.open = future.handle;
    await s.session.open();
    expect(s.dialogs.alert).toHaveBeenLastCalledWith({
      title: "topbar.open",
      body: "dialog.invalidFile:file.error.archiveVersion",
    });
    expect(s.session.attached).toBe(false);
  });
});

describe("save status", () => {
  it("reports dirty, failure and saved transitions and notifies subscribers", async () => {
    const s = setup();
    const changes: string[] = [];
    const off = s.session.onChange(() => changes.push(JSON.stringify(s.session.status())));
    expect(s.session.status()).toMatchObject({
      dirty: false,
      paused: false,
      pauseReason: null,
      autosaveFailed: false,
      savedAt: null,
    });
    await s.session.open();
    await s.pass();
    expect(s.session.status()).toMatchObject({ dirty: false, paused: false, autosaveFailed: false });
    expect(s.session.status().savedAt).not.toBeNull();
    expect(changes.length).toBeGreaterThan(0);

    s.edit("dirty");
    expect(s.session.status()).toMatchObject({ dirty: true, paused: false });
    await s.pass();
    expect(s.session.status()).toMatchObject({ dirty: false, autosaveFailed: false });

    s.file.state.failWrites = true;
    s.edit("fails");
    await s.pass();
    expect(s.session.status()).toMatchObject({ dirty: true, autosaveFailed: true });

    s.file.state.failWrites = false;
    s.edit("works");
    await s.pass();
    expect(s.session.status()).toMatchObject({ dirty: false, autosaveFailed: false });
    off();
  });

  it("reports an outside change and an undo rollback as pauses until the file is taken or overwritten", async () => {
    const s = await opened();
    s.file.outside(drawing("theirs"));
    await s.pass(2100);
    expect(s.session.status()).toMatchObject({ paused: true, pauseReason: "external" });

    await s.session.save();
    expect(s.session.status()).toMatchObject({ paused: false, pauseReason: null });

    s.file.outside(drawing("again"));
    await s.session.reload();
    s.store.undo();
    await s.pass(200);
    expect(s.session.status()).toMatchObject({ paused: true, pauseReason: "undo" });

    await s.session.reload();
    expect(s.session.status()).toMatchObject({ paused: false, pauseReason: null });
  });
});
