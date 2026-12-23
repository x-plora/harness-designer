import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopFileBridge,
  DesktopFileCheckpoint,
  DesktopFileError,
  DesktopFileResult,
  DesktopFileSnapshot,
} from "@/app/desktop";
import { emptyDoc } from "@/core/doc";
import { draftFromRevision, prepareReleaseSnapshot } from "@/core/production-revision";
import { Store } from "@/core/store";
import { DOC_VERSION } from "@/core/types";
import type { Translate } from "@/i18n";
import { createDesktopFilePlatform, desktopFileHandle } from "@/io/desktop-files";
import { serializeDoc } from "@/io/file";
import { createFileSession } from "@/io/filesession";
import {
  appendDrawingArchiveRevision,
  packDrawingArchive,
  unpackDrawingArchive,
} from "../shared/drawing-archive.mjs";

const ok = <T>(value: T): DesktopFileResult<T> => ({ ok: true, value });
const failed = (code: DesktopFileError): DesktopFileResult<never> => ({ ok: false, code, message: code });
const drawing = (title: string, version = DOC_VERSION): string =>
  JSON.stringify({ version, meta: { title } });
const t = ((key: string) => key) as Translate;

/** A mock main process with opaque tokens and compare-and-swap revisions. */
function setup(initial = drawing("source"), openInTab?: () => Promise<void>, translate = t) {
  vi.useFakeTimers();
  vi.stubGlobal("window", {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("document", { addEventListener: vi.fn() });

  const decoder = new TextDecoder();
  const makeEntry = (initial: string | Uint8Array) => {
    const entry = {
      bytes: typeof initial === "string" ? new TextEncoder().encode(initial) : initial,
      revision: 1,
      writes: 0,
      get text(): string {
        return decoder.decode(this.bytes);
      },
      set text(value: string) {
        this.bytes = new TextEncoder().encode(value);
      },
    };
    return entry;
  };
  const entries = new Map<string, ReturnType<typeof makeEntry>>();
  const tokens = new Map<string, string>();
  const protectedEntries = new Set<string>();
  let tokenNumber = 0;
  const grant = (name: string) => {
    const token = String(++tokenNumber);
    tokens.set(token, name);
    return { token, name };
  };
  const original = makeEntry(initial);
  entries.set("source.json", original);
  const target = makeEntry("");
  entries.set("target.json", target);
  const snapshot = (name: string): DesktopFileSnapshot => {
    const entry = entries.get(name)!;
    const bytes = entry.bytes;
    return {
      bytes,
      size: bytes.length,
      lastModified: entry.revision,
      revision: String(entry.revision),
    };
  };
  let beforeWrite = () => {};
  const external = (text: string): void => {
    original.text = text;
    original.revision++;
  };
  const bridge = {
    pickOpen: vi.fn<DesktopFileBridge["pickOpen"]>(() => Promise.resolve(ok(grant("source.json")))),
    pickSave: vi.fn<DesktopFileBridge["pickSave"]>(() => Promise.resolve(ok(grant("target.json")))),
    pickFolder: vi.fn<DesktopFileBridge["pickFolder"]>(() => Promise.resolve(ok(grant("folder")))),
    child: vi.fn<DesktopFileBridge["child"]>((folder, name, create) => {
      if (tokens.get(folder) !== "folder") return Promise.resolve(failed("invalid"));
      if (entries.has(name)) return Promise.resolve(create ? failed("exists") : ok(grant(name)));
      if (!create) return Promise.resolve(failed("not-found"));
      entries.set(name, makeEntry(""));
      return Promise.resolve(ok(grant(name)));
    }),
    read: vi.fn((token: string) => {
      const name = tokens.get(token);
      return Promise.resolve(name && entries.has(name) ? ok(snapshot(name)) : failed("not-found"));
    }),
    write: vi.fn((token: string, bytes: Uint8Array, expectedRevision: string) => {
      beforeWrite();
      const name = tokens.get(token)!;
      const entry = entries.get(name)!;
      if (protectedEntries.has(name)) return Promise.resolve(failed("permission"));
      if (String(entry.revision) !== expectedRevision) return Promise.resolve(failed("stale"));
      entry.bytes = bytes;
      entry.revision++;
      entry.writes++;
      return Promise.resolve(ok(snapshot(name)));
    }),
    sameEntry: vi.fn((a: string, b: string) => Promise.resolve(ok(tokens.get(a) === tokens.get(b)))),
    release: vi.fn((token: string) => {
      tokens.delete(token);
      return Promise.resolve(ok(null));
    }),
    protect: vi.fn((token: string) => {
      protectedEntries.add(tokens.get(token)!);
      return Promise.resolve(ok(null));
    }),
    bind: vi.fn<DesktopFileBridge["bind"]>(() => Promise.resolve(ok(null))),
  } satisfies DesktopFileBridge;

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
    openInTab,
    platform: createDesktopFilePlatform(bridge),
  });
  store.setPersister(() => session.queueAutosave());
  return {
    bridge,
    session,
    store,
    toast,
    dialogs,
    entries,
    original,
    target,
    protectedEntries,
    external,
    edit: (title: string) => store.edit((doc) => void (doc.meta.title = title)),
    raceWrite: (callback: () => void) => (beforeWrite = callback),
    grant,
    makeEntry,
    advance: (ms = 2000) => vi.advanceTimersByTimeAsync(ms),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("native file session", () => {
  it("opens a localized error dialog for a native failure and keeps the original diagnostic in the console", async () => {
    const translate: Translate = (key, params) => [key, params?.error].filter(Boolean).join(":");
    const s = setup(drawing("source"), undefined, translate);
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    s.bridge.pickOpen.mockResolvedValue({
      ok: false,
      code: "not-found",
      message: "Native English diagnostic",
    });
    await s.session.open();
    expect(s.dialogs.alert).toHaveBeenCalledWith({
      title: "topbar.open",
      body: "dialog.invalidFile:file.error.notFound",
    });
    expect(diagnostic).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ problem: "not-found", message: "Native English diagnostic" }),
    );
  });

  it("shows a localized JSON error for a malformed native file", async () => {
    const translate: Translate = (key, params) => [key, params?.error].filter(Boolean).join(":");
    const s = setup("{", undefined, translate);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await s.session.open();
    expect(s.dialogs.alert).toHaveBeenCalledWith({
      title: "topbar.open",
      body: "dialog.invalidFile:file.error.invalidJson",
    });
    expect(s.session.attached).toBe(false);
  });

  it("opens a supplied capability and serializes autosave through the native bridge", async () => {
    const s = setup();
    const token = s.grant("source.json");
    await s.session.openHandle(desktopFileHandle(s.bridge, token));
    expect(s.session.supported).toBe(true);
    expect(s.store.doc.meta.title).toBe("source");
    expect(s.bridge.bind).toHaveBeenLastCalledWith(token.token, "1");
    expect(s.session.captureCheckpoint()).toMatchObject({
      attached: true,
      dirty: false,
      acceptedRevision: "1",
    });
    s.edit("first edit");
    expect(s.session.captureCheckpoint().dirty).toBe(true);
    const observed = vi.fn(() => s.session.captureCheckpoint());
    s.session.onChange(observed);
    await s.session.flush();
    expect(s.original.writes).toBe(1);
    expect(s.bridge.write).toHaveBeenLastCalledWith(token.token, expect.any(Uint8Array), "1");
    expect(s.bridge.bind).toHaveBeenLastCalledWith(token.token, "2");
    expect(JSON.parse(s.original.text)).toMatchObject({ meta: { title: "first edit" } });
    expect(observed).toHaveLastReturnedWith(expect.objectContaining({ dirty: false, acceptedRevision: "2" }));
  });

  it("detects an outside edit without replacing the accepted binding revision", async () => {
    const s = setup();
    await s.session.open();
    s.external(drawing("external"));
    await s.advance();
    expect(s.session.stale).toBe(true);
    expect(s.bridge.bind).toHaveBeenCalledTimes(1);
    s.edit("local");
    await s.session.flush();
    expect(s.bridge.write).not.toHaveBeenCalled();
    await s.session.reload();
    expect(s.store.doc.meta.title).toBe("external");
    expect(s.bridge.bind).toHaveBeenLastCalledWith("1", "2");
  });

  it("uses the current revision when only metadata changed", async () => {
    const s = setup();
    await s.session.open();
    s.external(s.original.text);
    await s.advance();
    expect(s.session.stale).toBe(false);
    expect(s.bridge.bind).toHaveBeenCalledTimes(1);
    s.edit("local");
    await s.session.flush();
    expect(s.bridge.write).toHaveBeenLastCalledWith("1", expect.any(Uint8Array), "2");
    expect(s.original.writes).toBe(1);
  });

  it("never overwrites an outside edit racing autosave", async () => {
    const s = setup();
    await s.session.open();
    s.edit("local");
    s.raceWrite(() => s.external(drawing("external")));
    await s.session.flush();
    expect(s.session.stale).toBe(true);
    expect(s.original.writes).toBe(0);
    expect(s.original.text).toBe(drawing("external"));
  });

  it("checks a new external revision against explicit Save confirmation", async () => {
    const s = setup();
    await s.session.open();
    s.external(drawing("external"));
    await s.advance();
    s.edit("local");
    s.dialogs.confirm.mockImplementation(() => {
      s.external(drawing("new external change"));
      return Promise.resolve(true);
    });
    s.toast.show.mockClear();
    await s.session.save();
    expect(s.original.text).toBe(drawing("new external change"));
    expect(s.original.writes).toBe(0);
    expect(s.bridge.write).toHaveBeenLastCalledWith("1", expect.any(Uint8Array), "2");
    expect(s.session.stale).toBe(true);
    expect(s.toast.show).toHaveBeenCalledWith("toast.fileChanged", expect.any(Object));
    expect(s.toast.show).not.toHaveBeenCalledWith("toast.saved");
    s.dialogs.confirm.mockResolvedValue(true);
    await s.session.save();
    expect(s.bridge.write).toHaveBeenLastCalledWith("1", expect.any(Uint8Array), "3");
    expect(s.original.writes).toBe(1);
    expect(s.session.stale).toBe(false);
  });

  it("creates an exclusive migrated copy and directs subsequent saves to it", async () => {
    const source = drawing("legacy", DOC_VERSION - 1);
    const s = setup(source);
    await s.session.open();
    expect(s.session.requiresNewCopy).toBe(true);
    expect(s.protectedEntries).toContain("source.json");
    s.edit("edited");
    await s.session.flush();
    await s.session.save();
    expect(s.original.text).toBe(source);
    expect(s.bridge.write).not.toHaveBeenCalled();
    expect(s.bridge.pickSave).not.toHaveBeenCalled();
    // Simulate another process claiming the first proposed filename.
    s.bridge.child.mockResolvedValueOnce(failed("not-found"));
    s.bridge.child.mockImplementationOnce((_folder, name) => {
      s.entries.set(name, s.makeEntry("occupied"));
      return Promise.resolve(failed("exists"));
    });
    await s.session.saveAs();
    expect(s.session.requiresNewCopy).toBe(false);
    expect(s.session.name).toMatch(/-2\.hdraw$/);
    expect(s.original.writes).toBe(0);
    expect(s.original.text).toBe(source);
    expect(s.bridge.bind).toHaveBeenLastCalledWith("3", "2");
    expect(s.bridge.release).toHaveBeenCalledWith("1");
    expect(s.entries.get(s.session.name!)?.writes).toBe(1);
    s.edit("after copy");
    await s.session.flush();
    expect(s.entries.get(s.session.name!)?.writes).toBe(2);
    expect(s.original.writes).toBe(0);
    expect([...s.entries.values()].find((entry) => entry.text === "occupied")?.writes).toBe(0);
  });

  it("resumes pending autosave on the previous binding after a failed Save as", async () => {
    const s = setup();
    await s.session.open();
    s.edit("local");
    s.bridge.write.mockResolvedValueOnce(failed("stale"));
    await s.session.saveAs();
    expect(s.session.name).toBe("source.json");
    expect(s.bridge.bind).toHaveBeenCalledTimes(1);
    expect(s.bridge.release).toHaveBeenCalledWith("2");
    expect(s.target.writes).toBe(0);
    await s.advance(700);
    expect(s.original.writes).toBe(1);
    expect(JSON.parse(s.original.text)).toMatchObject({ meta: { title: "local" } });
  });

  it("keeps the previous file on picker cancellation and links only the written target", async () => {
    const s = setup();
    await s.session.open();
    s.edit("local");
    s.bridge.pickSave.mockResolvedValueOnce(ok(null));
    await s.session.saveAs();
    expect(s.session.name).toBe("source.json");
    expect(s.bridge.write).not.toHaveBeenCalled();
    expect(s.bridge.bind).toHaveBeenCalledTimes(1);
    await s.advance(700);
    expect(s.original.writes).toBe(1);
    expect(JSON.parse(s.original.text)).toMatchObject({ meta: { title: "local" } });
    await s.session.saveAs();
    expect(s.target.writes).toBe(1);
    expect(s.session.name).toBe("target.json");
    expect(s.bridge.bind).toHaveBeenLastCalledWith("2", "2");
    expect(s.bridge.release).toHaveBeenCalledWith("1");
    s.edit("later");
    await s.session.flush();
    expect(s.target.writes).toBe(2);
    expect(s.original.writes).toBe(1);
  });

  it("opens and restores a selected archive revision read-only through the desktop bridge", async () => {
    const base = new Store();
    base.load(emptyDoc());
    const release = await prepareReleaseSnapshot(base.doc, "A", "Engineer", "en");
    const working = draftFromRevision(release.doc, "B");
    const packed = await packDrawingArchive(JSON.parse(serializeDoc(working)), {
      revisions: [{ id: "A", text: release.text }],
    });
    const s = setup();
    s.entries.set("drawing.hdraw", s.makeEntry(packed));
    const token = s.grant("drawing.hdraw");
    await s.session.openHandle(desktopFileHandle(s.bridge, token), "A");
    expect(s.store.readOnly).toBe(true);
    expect(s.store.doc.meta.revision).toBe("A");
    expect(s.session.revision).toBe("A");
    expect(s.session.format).toBe("hdraw");
    expect(s.session.autosaving).toBe(false);
    expect(s.protectedEntries).toContain("drawing.hdraw");
    s.edit("blocked");
    await s.session.flush();
    expect(s.bridge.write).not.toHaveBeenCalled();
    expect(s.entries.get("drawing.hdraw")?.writes).toBe(0);

    const restored = setup();
    const restoreToken = restored.grant("drawing.hdraw");
    restored.entries.set("drawing.hdraw", restored.makeEntry(packed));
    expect(
      await restored.session.restoreHandle(
        desktopFileHandle(restored.bridge, restoreToken),
        undefined,
        { attached: true, dirty: false, stale: false, requiresNewCopy: true, acceptedRevision: "1" },
        "A",
      ),
    ).toBe(true);
    expect(restored.store.readOnly).toBe(true);
    expect(restored.store.doc.meta.revision).toBe("A");
    expect(restored.session.revision).toBe("A");
    expect(restored.session.autosaving).toBe(false);
  });

  it("accepts a published archive revision over the desktop bridge without a false stale write", async () => {
    const base = new Store();
    base.load(emptyDoc());
    const release = await prepareReleaseSnapshot(base.doc, "A", "Engineer", "en");
    const working = draftFromRevision(release.doc, "B");
    const initial = await packDrawingArchive(JSON.parse(serializeDoc(working)), {
      revisions: [{ id: "A", text: release.text }],
    });
    const next = await prepareReleaseSnapshot(working, "B", "Engineer", "en");
    const published = (await appendDrawingArchiveRevision(initial, next.text)).bytes;
    const s = setup();
    s.entries.set("drawing.hdraw", s.makeEntry(initial));
    const token = s.grant("drawing.hdraw");
    await s.session.openHandle(desktopFileHandle(s.bridge, token));
    const entry = s.entries.get("drawing.hdraw")!;
    entry.bytes = published;
    entry.revision++;
    expect(await s.session.acceptPublishedRevision("2")).toBe(true);
    expect(s.session.stale).toBe(false);
    s.edit("After publication");
    await s.session.flush();
    expect(entry.writes).toBe(1);
    const saved = await unpackDrawingArchive(entry.bytes);
    expect(saved.revisions.map(({ id }) => id)).toEqual(["A", "B"]);
    expect(saved.document).toMatchObject({ meta: { title: "After publication" } });
    expect(token.token).toBeTruthy();
  });

  it("does not adopt a failed Open or late native Reload after detach", async () => {
    const s = setup();
    await s.session.open();
    s.bridge.read.mockResolvedValueOnce(failed("permission"));
    await s.session.open();
    expect(s.session.name).toBe("source.json");
    expect(s.bridge.release).toHaveBeenCalledWith("2");
    expect(s.bridge.bind).toHaveBeenCalledTimes(1);

    let finish!: (result: DesktopFileResult<DesktopFileSnapshot>) => void;
    s.bridge.read.mockImplementationOnce(
      () => new Promise<DesktopFileResult<DesktopFileSnapshot>>((resolve) => (finish = resolve)),
    );
    const pending = s.session.reload();
    await Promise.resolve();
    s.session.detach();
    s.edit("another drawing");
    finish(
      ok({
        bytes: new TextEncoder().encode(drawing("late read")),
        size: 12,
        lastModified: 1,
        revision: "1",
      }),
    );
    await pending;
    await s.session.flush();
    expect(s.session.attached).toBe(false);
    expect(s.store.doc.meta.title).toBe("another drawing");
    expect(s.bridge.bind).toHaveBeenLastCalledWith(null);
    expect(s.bridge.release).toHaveBeenCalledWith("1");
  });
});

const checkpoint = (changes: Partial<DesktopFileCheckpoint> = {}): DesktopFileCheckpoint => ({
  attached: true,
  dirty: true,
  stale: false,
  requiresNewCopy: false,
  acceptedRevision: "1",
  ...changes,
});

describe("native session recovery", () => {
  const recovered: unknown = JSON.parse(drawing("recovered"));
  const restore = (s: ReturnType<typeof setup>, state = checkpoint()) =>
    s.session.restoreHandle(desktopFileHandle(s.bridge, s.grant("source.json")), recovered, state);

  it("tracks unlinked edits and keeps dirty recovered work until it is saved or replaced", async () => {
    const s = setup();
    expect(s.session.captureCheckpoint()).toMatchObject({ attached: false, dirty: false });
    s.edit("new work");
    expect(s.session.captureCheckpoint().dirty).toBe(true);
    s.store.load(recovered, { reason: "restore" });
    s.session.restoreUnlinkedDirty(true);
    expect(s.session.captureCheckpoint().dirty).toBe(true);
    await s.session.saveAs();
    expect(s.session.captureCheckpoint()).toMatchObject({ attached: true, dirty: false });
    s.session.detach();
    s.store.load({}, { reason: "new" });
    expect(s.session.captureCheckpoint()).toMatchObject({ attached: false, dirty: false });
  });

  it("delegates native Open to the tab manager without replacing the active editor", async () => {
    const openInTab = vi.fn(() => Promise.resolve());
    const s = setup(drawing("source"), openInTab);
    await s.session.openHandle(desktopFileHandle(s.bridge, s.grant("source.json")));
    s.edit("local changes");
    await s.session.open();
    expect(openInTab).toHaveBeenCalledOnce();
    expect(s.bridge.pickOpen).not.toHaveBeenCalled();
    expect(s.session.attached).toBe(true);
    expect(s.store.doc.meta.title).toBe("local changes");
  });

  it("resumes dirty work only against the accepted disk revision", async () => {
    const s = setup();
    expect(await restore(s)).toBe(true);
    expect(s.store.doc.meta.title).toBe("recovered");
    expect(s.session.captureCheckpoint()).toEqual(checkpoint());
    expect(s.bridge.bind).toHaveBeenLastCalledWith("1", "1");
    await s.advance(700);
    expect(s.original.writes).toBe(1);
    expect(JSON.parse(s.original.text)).toMatchObject({ meta: { title: "recovered" } });
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ dirty: false, acceptedRevision: "2" }));
  });

  it("keeps the recovery dirty if its first autosave fails", async () => {
    const s = setup();
    expect(await restore(s)).toBe(true);
    s.bridge.write.mockResolvedValueOnce(failed("permission"));
    await s.advance(700);
    expect(s.session.captureCheckpoint()).toEqual(checkpoint());
    expect(s.original.writes).toBe(0);
    expect(s.toast.error).toHaveBeenCalledWith("toast.autosaveFailed");
    await s.session.flush();
    expect(s.original.writes).toBe(1);
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ dirty: false, acceptedRevision: "2" }));
  });

  it("accepts a completed write whose recovery checkpoint still has the previous revision", async () => {
    const s = setup();
    s.external(drawing("recovered"));
    expect(await restore(s)).toBe(true);
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ dirty: false, acceptedRevision: "2" }));
    expect(s.bridge.bind).toHaveBeenLastCalledWith("1", "2");
    await s.advance();
    expect(s.bridge.write).not.toHaveBeenCalled();
  });

  it("keeps conflicting recovery stale without binding a newer disk revision", async () => {
    const s = setup();
    s.external(drawing("outside"));
    expect(await restore(s)).toBe(true);
    expect(s.store.doc.meta.title).toBe("recovered");
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ stale: true }));
    expect(s.bridge.bind).not.toHaveBeenCalled();
    await s.advance(4000);
    expect(s.original.text).toBe(drawing("outside"));
    expect(s.bridge.write).not.toHaveBeenCalled();
    await s.session.reload();
    expect(s.store.doc.meta.title).toBe("outside");
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ dirty: false, acceptedRevision: "2" }));
  });

  it("adopts a changed disk drawing when recovery was clean", async () => {
    const s = setup();
    s.external(drawing("latest"));
    expect(await restore(s, checkpoint({ dirty: false }))).toBe(true);
    expect(s.store.doc.meta.title).toBe("latest");
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ dirty: false, acceptedRevision: "2" }));
    expect(s.bridge.bind).toHaveBeenLastCalledWith("1", "2");
    await s.advance();
    expect(s.bridge.write).not.toHaveBeenCalled();
  });

  it("keeps an existing stale pause after restoration, even if the revision matches", async () => {
    const s = setup();
    expect(await restore(s, checkpoint({ stale: true }))).toBe(true);
    expect(s.store.doc.meta.title).toBe("recovered");
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ stale: true }));
    await s.advance(4000);
    expect(s.bridge.write).not.toHaveBeenCalled();
  });

  it("retains migration protection from an accepted checkpoint", async () => {
    const s = setup();
    expect(await restore(s, checkpoint({ requiresNewCopy: true }))).toBe(true);
    expect(s.session.requiresNewCopy).toBe(true);
    expect(s.session.captureCheckpoint().dirty).toBe(true);
    await s.advance(4000);
    await s.session.save();
    expect(s.bridge.write).not.toHaveBeenCalled();
    expect(s.bridge.protect).toHaveBeenCalledWith("1");
    await s.session.reload();
    expect(s.session.requiresNewCopy).toBe(true);
  });
  it("detects migration protection when restoring a raw legacy source", async () => {
    const legacy = setup(drawing("old raw format", DOC_VERSION - 1));
    expect(await restore(legacy, checkpoint({ dirty: false }))).toBe(true);
    expect(legacy.session.requiresNewCopy).toBe(true);
    expect(legacy.store.doc.meta.title).toBe("old raw format");
  });

  it.each(["not-found", "permission"] as const)(
    "preserves clean recovery as dirty when read fails: %s",
    async (code) => {
      const s = setup();
      s.bridge.read.mockResolvedValue(failed(code));
      expect(await restore(s, checkpoint({ dirty: false }))).toBe(true);
      expect(s.session.name).toBe("source.json");
      expect(s.store.doc.meta.title).toBe("recovered");
      expect(s.session.captureCheckpoint()).toEqual(checkpoint({ stale: true }));
      expect(s.bridge.bind).not.toHaveBeenCalled();
      expect(s.toast.show).toHaveBeenCalledWith("desktop.tabs.sourceUnavailable", expect.any(Object));
      await s.advance(4000);
      await s.session.save();
      expect(s.bridge.write).not.toHaveBeenCalled();
    },
  );

  it("keeps usable recovery when the disk has invalid JSON", async () => {
    const s = setup("a truncated document");
    expect(await restore(s, checkpoint({ dirty: false }))).toBe(true);
    expect(s.store.doc.meta.title).toBe("recovered");
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ stale: true }));
    await s.advance(4000);
    expect(s.bridge.write).not.toHaveBeenCalled();
  });

  it("retains the accepted checkpoint after an invalid Reload", async () => {
    const s = setup();
    await s.session.open();
    s.external("malformed");
    await s.session.reload();
    expect(s.store.doc.meta.title).toBe("source");
    expect(s.session.captureCheckpoint()).toEqual(checkpoint({ dirty: false, stale: true }));
    expect(s.bridge.bind).toHaveBeenCalledTimes(1);
  });

  it("rejects a missing source without recovery instead of adopting an empty drawing", async () => {
    const s = setup();
    s.bridge.read.mockResolvedValue(failed("not-found"));
    expect(
      await s.session.restoreHandle(
        desktopFileHandle(s.bridge, s.grant("source.json")),
        undefined,
        checkpoint({ dirty: false }),
      ),
    ).toBe(false);
    expect(s.session.captureCheckpoint()).toMatchObject({ attached: false, dirty: false, stale: false });
    expect(s.bridge.release).toHaveBeenCalledWith("1");
    expect(s.toast.show).not.toHaveBeenCalledWith("desktop.tabs.sourceUnavailable", expect.any(Object));
    await s.advance();
    expect(s.bridge.write).not.toHaveBeenCalled();
  });
});
