import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopFileBridge } from "@/app/desktop";
import { normalizeDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { DOC_VERSION } from "@/core/types";
import type { Translate } from "@/i18n";
import { DiskFile, DiskFileError } from "@/io/diskfile";
import type { FileHandleLike, FileSnapshot } from "@/io/diskfile";
import { desktopFileHandle } from "@/io/desktop-files";
import { readDocFile } from "@/io/file";
import { createFileSession, describeFileError } from "@/io/filesession";
import {
  DrawingTooLargeError,
  MAX_COLLECTION_ITEMS,
  MAX_DRAWING_BYTES,
  MAX_TABLE_ROWS,
} from "../shared/limits.mjs";

const drawing = (title: string): string => JSON.stringify({ version: DOC_VERSION, meta: { title } });
const t = ((key: string) => key) as Translate;

function stubBrowser(): void {
  vi.stubGlobal("window", {
    setInterval: () => 1,
    clearInterval: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    setTimeout: () => 1,
    clearTimeout: () => undefined,
  });
  vi.stubGlobal("document", { addEventListener: () => undefined });
}

function sessionFor(handle: FileHandleLike, translate: Translate = t) {
  const store = new Store();
  const toast = { show: vi.fn(), error: vi.fn() };
  const dialogs = {
    confirm: vi.fn(() => Promise.resolve(true)),
    alert: vi.fn(() => Promise.resolve()),
    prompt: vi.fn(() => Promise.resolve(null)),
    choose: vi.fn(() => Promise.resolve(null)),
  };
  const session = createFileSession({
    store,
    toast,
    dialogs,
    t: translate,
    openWithoutLink: vi.fn(),
    platform: {
      showOpenFilePicker: () => Promise.resolve([handle]),
      showSaveFilePicker: () => Promise.resolve(handle),
    },
  });
  return { store, toast, dialogs, session };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function handleWith(getFile: () => Promise<FileSnapshot>, name = "drawing.json"): FileHandleLike {
  return {
    name,
    getFile,
    createWritable: () => Promise.reject(new Error("unused")),
    queryPermission: () => Promise.resolve("granted"),
    requestPermission: () => Promise.resolve("granted"),
  };
}

describe("drawing limits", () => {
  it("exposes stable limits and a localizable too-large error", () => {
    expect(MAX_DRAWING_BYTES).toBe(64 * 1024 * 1024);
    expect(MAX_COLLECTION_ITEMS).toBeGreaterThan(0);
    expect(MAX_TABLE_ROWS).toBeGreaterThan(0);
    const error = new DrawingTooLargeError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("DrawingTooLargeError");
    expect(error.code).toBe("too-large");
    expect(describeFileError(error, t)).toBe("file.error.tooLarge");
    expect(describeFileError(new DiskFileError("too-large"), t)).toBe("file.error.tooLarge");
    expect(describeFileError({ code: "too-large" }, t)).toBe("file.error.tooLarge");
  });

  it("rejects a browser file above the size limit before reading it", async () => {
    class FailingFileReader {
      constructor() {
        throw new Error("FileReader must not be used");
      }
    }
    vi.stubGlobal("FileReader", FailingFileReader);
    const file = { name: "huge.json", size: MAX_DRAWING_BYTES + 1 } as File;
    await expect(readDocFile(file)).rejects.toBeInstanceOf(DrawingTooLargeError);
  });

  it("rejects a large snapshot in DiskFile before reading its bytes", async () => {
    const bytes = vi.fn(() => Promise.resolve(new TextEncoder().encode(drawing("large"))));
    const handle = handleWith(
      () => Promise.resolve({ size: MAX_DRAWING_BYTES + 1, lastModified: 1, bytes }),
      "huge.json",
    );
    const disk = new DiskFile({});
    await expect(disk.attach(handle)).rejects.toBeInstanceOf(DrawingTooLargeError);
    expect(bytes).not.toHaveBeenCalled();
    expect(disk.attached).toBe(false);
  });

  it("marks a large outside change stale without reading it or overwriting it", async () => {
    stubBrowser();
    const initial = drawing("mine");
    let snapshot: FileSnapshot = {
      size: new TextEncoder().encode(initial).length,
      lastModified: 1000,
      bytes: () => Promise.resolve(new TextEncoder().encode(initial)),
    };
    const disk = new DiskFile({});
    await disk.attach(handleWith(() => Promise.resolve(snapshot)));
    const bytes = vi.fn(() => Promise.resolve(new TextEncoder().encode(drawing("large"))));
    snapshot = { size: MAX_DRAWING_BYTES + 1, lastModified: 2000, bytes };
    expect(await disk.check()).toBe(true);
    expect(disk.isStale).toBe(true);
    expect(bytes).not.toHaveBeenCalled();
    expect(await disk.write(drawing("overwrite"))).toBe("stale");
    expect(bytes).not.toHaveBeenCalled();
  });
});

describe("file session size errors", () => {
  it("shows a localized error and keeps the drawing when opening a large snapshot", async () => {
    stubBrowser();
    const translate: Translate = (key, params) => [key, params?.error].filter(Boolean).join(":");
    const bytes = vi.fn(() => Promise.resolve(new TextEncoder().encode(drawing("large"))));
    const handle = handleWith(
      () => Promise.resolve({ size: MAX_DRAWING_BYTES + 1, lastModified: 1, bytes }),
      "huge.json",
    );
    const s = sessionFor(handle, translate);
    const before = JSON.stringify(s.store.doc);
    await s.session.open();
    expect(bytes).not.toHaveBeenCalled();
    expect(s.dialogs.alert).toHaveBeenCalledWith({
      title: "topbar.open",
      body: "dialog.invalidFile:file.error.tooLarge",
    });
    expect(s.session.attached).toBe(false);
    expect(JSON.stringify(s.store.doc)).toBe(before);
  });

  it("shows a localized error on Reload without replacing the drawing with a large snapshot", async () => {
    stubBrowser();
    const translate: Translate = (key, params) => [key, params?.error].filter(Boolean).join(":");
    const initial = drawing("mine");
    let snapshot: FileSnapshot = {
      size: new TextEncoder().encode(initial).length,
      lastModified: 1000,
      bytes: () => Promise.resolve(new TextEncoder().encode(initial)),
    };
    const handle = handleWith(() => Promise.resolve(snapshot));
    const s = sessionFor(handle, translate);
    await s.session.open();
    expect(s.store.doc.meta.title).toBe("mine");
    const previous = JSON.stringify(s.store.doc);
    const bytes = vi.fn(() => Promise.resolve(new TextEncoder().encode(drawing("large"))));
    snapshot = { size: MAX_DRAWING_BYTES + 1, lastModified: 2000, bytes };
    await s.session.reload();
    expect(bytes).not.toHaveBeenCalled();
    expect(s.dialogs.alert).toHaveBeenCalledWith({
      title: "topbar.reload",
      body: "dialog.invalidFile:file.error.tooLarge",
    });
    expect(s.session.stale).toBe(true);
    expect(JSON.stringify(s.store.doc)).toBe(previous);
    expect(s.toast.show).not.toHaveBeenCalledWith("toast.reloaded", expect.anything());
  });

  it("maps a native too-large result to the localized file error", async () => {
    const bridge = {
      read: vi.fn(() => Promise.resolve({ ok: false, code: "too-large", message: "Native diagnostic" })),
    } as unknown as DesktopFileBridge;
    const handle = desktopFileHandle(bridge, { token: "token", name: "huge.json" });
    const error = await handle.getFile().then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(DiskFileError);
    expect(error).toMatchObject({ problem: "too-large" });
    expect(describeFileError(error, t)).toBe("file.error.tooLarge");
  });
});

describe("normalizeDoc structure limits", () => {
  it("rejects oversized top-level collections before traversing them", () => {
    const oversized = new Array(MAX_COLLECTION_ITEMS + 1);
    for (const field of [
      "nodes",
      "segments",
      "inlines",
      "tables",
      "contacts",
      "wires",
      "components",
      "equipment",
    ]) {
      expect(() => normalizeDoc({ [field]: oversized })).toThrow(DrawingTooLargeError);
    }
  });

  it("rejects a table above the row limit", () => {
    expect(() =>
      normalizeDoc({ tables: [{ id: "t1", kind: "table", rows: new Array(MAX_TABLE_ROWS + 1) }] }),
    ).toThrow(DrawingTooLargeError);
  });

  it("accepts valid drawings and the exact collection boundary", () => {
    const valid = normalizeDoc({
      version: DOC_VERSION,
      nodes: [
        { id: "n1", x: 10, y: 20 },
        { id: "n2", x: 30, y: 40 },
      ],
      segments: [{ id: "s1", a: "n1", b: "n2" }],
      tables: [{ id: "t1", kind: "table", head: ["Cavity"], rows: [["1"], ["2"]] }],
    });
    expect(valid.nodes).toHaveLength(2);
    expect(valid.segments).toHaveLength(1);
    expect(valid.tables[0]?.rows).toEqual([["1"], ["2"]]);

    const atLimit = Array.from({ length: MAX_COLLECTION_ITEMS }, () => ({ id: "" }));
    expect(normalizeDoc({ nodes: atLimit }).nodes).toHaveLength(0);
  });
});
