import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopFileBridge,
  DesktopFileError,
  DesktopFileResult,
  DesktopFileSnapshot,
} from "@/app/desktop";
import { Store } from "@/core/store";
import { DOC_VERSION } from "@/core/types";
import type { Translate } from "@/i18n";
import { createDesktopFilePlatform, desktopFileHandle } from "@/io/desktop-files";
import { createFileSession } from "@/io/filesession";

const ok = <T>(value: T): DesktopFileResult<T> => ({ ok: true, value });
const failed = (code: DesktopFileError): DesktopFileResult<never> => ({ ok: false, code, message: code });
const drawing = (title: string, version = DOC_VERSION): string =>
  JSON.stringify({ version, meta: { title } });
const t = ((key: string) => key) as Translate;

/** A mock main process with opaque tokens and compare-and-swap revisions. */
function setup(initial = drawing("source")) {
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

  const entries = new Map<string, { text: string; revision: number; writes: number }>();
  const tokens = new Map<string, string>();
  const protectedEntries = new Set<string>();
  let tokenNumber = 0;
  const grant = (name: string) => {
    const token = String(++tokenNumber);
    tokens.set(token, name);
    return { token, name };
  };
  const original = { text: initial, revision: 1, writes: 0 };
  entries.set("source.json", original);
  const target = { text: "", revision: 1, writes: 0 };
  entries.set("target.json", target);
  const snapshot = (name: string): DesktopFileSnapshot => {
    const entry = entries.get(name)!;
    return {
      text: entry.text,
      size: new TextEncoder().encode(entry.text).length,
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
      entries.set(name, { text: "", revision: 1, writes: 0 });
      return Promise.resolve(ok(grant(name)));
    }),
    read: vi.fn((token: string) => {
      const name = tokens.get(token);
      return Promise.resolve(name && entries.has(name) ? ok(snapshot(name)) : failed("not-found"));
    }),
    write: vi.fn((token: string, text: string, expectedRevision: string) => {
      beforeWrite();
      const name = tokens.get(token)!;
      const entry = entries.get(name)!;
      if (protectedEntries.has(name)) return Promise.resolve(failed("permission"));
      if (String(entry.revision) !== expectedRevision) return Promise.resolve(failed("stale"));
      entry.text = text;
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
    t,
    openWithoutLink: vi.fn(),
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
    advance: (ms = 2000) => vi.advanceTimersByTimeAsync(ms),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("native file session", () => {
  it("opens a supplied capability and serializes autosave through the native bridge", async () => {
    const s = setup();
    const token = s.grant("source.json");
    await s.session.openHandle(desktopFileHandle(s.bridge, token));
    expect(s.session.supported).toBe(true);
    expect(s.store.doc.meta.title).toBe("source");
    expect(s.bridge.bind).toHaveBeenLastCalledWith(token.token, "1");
    s.edit("first edit");
    await s.session.flush();
    expect(s.original.writes).toBe(1);
    expect(s.bridge.write).toHaveBeenLastCalledWith(token.token, expect.any(String), "1");
    expect(s.bridge.bind).toHaveBeenLastCalledWith(token.token, "2");
    expect(JSON.parse(s.original.text)).toMatchObject({ meta: { title: "first edit" } });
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
    expect(s.bridge.write).toHaveBeenLastCalledWith("1", expect.any(String), "2");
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
    expect(s.bridge.write).toHaveBeenLastCalledWith("1", expect.any(String), "2");
    expect(s.session.stale).toBe(true);
    expect(s.toast.show).toHaveBeenCalledWith("toast.fileChanged", expect.any(Object));
    expect(s.toast.show).not.toHaveBeenCalledWith("toast.saved");
    s.dialogs.confirm.mockResolvedValue(true);
    await s.session.save();
    expect(s.bridge.write).toHaveBeenLastCalledWith("1", expect.any(String), "3");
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
      s.entries.set(name, { text: "occupied", revision: 1, writes: 0 });
      return Promise.resolve(failed("exists"));
    });
    await s.session.saveAs();
    expect(s.session.requiresNewCopy).toBe(false);
    expect(s.session.name).toMatch(/-2\.json$/);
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
    finish(ok({ text: drawing("late read"), size: 12, lastModified: 1, revision: "1" }));
    await pending;
    await s.session.flush();
    expect(s.session.attached).toBe(false);
    expect(s.store.doc.meta.title).toBe("another drawing");
    expect(s.bridge.bind).toHaveBeenLastCalledWith(null);
    expect(s.bridge.release).toHaveBeenCalledWith("1");
  });
});
