import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeIndexedDb } from "./fake-indexeddb";

const quotaError = (): Error => Object.assign(new Error("full"), { name: "QuotaExceededError", code: 22 });

function setupStorage() {
  const map = new Map<string, string>();
  const setItem = vi.fn((key: string, value: string) => {
    map.set(key, value);
  });
  const removeItem = vi.fn((key: string) => {
    map.delete(key);
  });
  const getItem = vi.fn((key: string) => map.get(key) ?? null);
  vi.stubGlobal("localStorage", { getItem, setItem, removeItem });
  return { map, setItem, removeItem, getItem };
}

const KEY = "harness.doc.test";

describe("recovery storage", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
  });

  it("uses IndexedDB as the primary store and removes the legacy localStorage key", async () => {
    const storage = setupStorage();
    vi.stubGlobal("indexedDB", createFakeIndexedDb());
    const { readRecovery, writeRecovery } = await import("@/io/recovery");
    expect(await writeRecovery(KEY, "large document")).toBe("ok");
    expect(storage.map.has(KEY)).toBe(false);
    expect(await readRecovery(KEY)).toBe("large document");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("falls back to localStorage only for small documents without IndexedDB", async () => {
    const storage = setupStorage();
    const { RECOVERY_LOCALSTORAGE_LIMIT, readRecovery, writeRecovery } = await import("@/io/recovery");
    const small = "a".repeat(RECOVERY_LOCALSTORAGE_LIMIT);
    expect(await writeRecovery(KEY, small)).toBe("ok");
    expect(storage.map.get(KEY)).toBe(small);
    expect(await readRecovery(KEY)).toBe(small);

    const big = "b".repeat(RECOVERY_LOCALSTORAGE_LIMIT + 1);
    expect(await writeRecovery(KEY, big)).toBe("unavailable");
    expect(storage.map.get(KEY)).toBe(small);
  });

  it("migrates a legacy localStorage entry into IndexedDB and keeps foreign keys", async () => {
    const storage = setupStorage();
    storage.map.set(KEY, "legacy drawing");
    storage.map.set("other", "keep me");
    vi.stubGlobal("indexedDB", createFakeIndexedDb());
    const { readRecovery } = await import("@/io/recovery");
    expect(await readRecovery(KEY)).toBe("legacy drawing");
    expect(storage.map.has(KEY)).toBe(false);
    expect(storage.map.get("other")).toBe("keep me");
    // A second read comes from IndexedDB.
    expect(await readRecovery(KEY)).toBe("legacy drawing");
  });

  it("migrates unreadable legacy entries without dropping them", async () => {
    const storage = setupStorage();
    storage.map.set(KEY, "{not json");
    vi.stubGlobal("indexedDB", createFakeIndexedDb());
    const { readRecovery } = await import("@/io/recovery");
    expect(await readRecovery(KEY)).toBe("{not json");
    expect(storage.map.has(KEY)).toBe(false);
    expect(await readRecovery(KEY)).toBe("{not json");
  });

  it("reads the legacy key when IndexedDB cannot be opened", async () => {
    const storage = setupStorage();
    storage.map.set(KEY, "legacy");
    vi.stubGlobal("indexedDB", createFakeIndexedDb({ failOpen: new Error("unavailable") }));
    const { readRecovery } = await import("@/io/recovery");
    expect(await readRecovery(KEY)).toBe("legacy");
    expect(storage.map.get(KEY)).toBe("legacy");
  });

  it("returns quota for large documents when IndexedDB is full, and falls back for small ones", async () => {
    const storage = setupStorage();
    let full = true;
    vi.stubGlobal(
      "indexedDB",
      createFakeIndexedDb({
        failWrite: (_key, value) => (full && value !== undefined ? quotaError() : null),
      }),
    );
    const { RECOVERY_LOCALSTORAGE_LIMIT, readRecovery, writeRecovery } = await import("@/io/recovery");
    const big = "x".repeat(RECOVERY_LOCALSTORAGE_LIMIT + 1);
    expect(await writeRecovery(KEY, big)).toBe("quota");
    expect(storage.map.has(KEY)).toBe(false);

    expect(await writeRecovery(KEY, "small")).toBe("ok");
    expect(storage.map.get(KEY)).toBe("small");
    expect(await readRecovery(KEY)).toBe("small");

    full = false;
    expect(await writeRecovery(KEY, "fresh")).toBe("ok");
    expect(storage.map.has(KEY)).toBe(false);
    expect(await readRecovery(KEY)).toBe("fresh");
  });

  it("reports unavailable for non-quota write failures without falling back for large documents", async () => {
    setupStorage();
    vi.stubGlobal(
      "indexedDB",
      createFakeIndexedDb({
        failWrite: () => Object.assign(new Error("denied"), { name: "SecurityError" }),
      }),
    );
    const { RECOVERY_LOCALSTORAGE_LIMIT, writeRecovery } = await import("@/io/recovery");
    const big = "y".repeat(RECOVERY_LOCALSTORAGE_LIMIT + 1);
    expect(await writeRecovery(KEY, big)).toBe("unavailable");
  });

  it("never throws when storage rejects a write", async () => {
    const storage = setupStorage();
    storage.setItem.mockImplementation(() => {
      throw quotaError();
    });
    const { writeRecovery } = await import("@/io/recovery");
    expect(await writeRecovery(KEY, "small")).toBe("quota");
  });

  it("keeps the newest value on repeated writes and removes idempotently", async () => {
    setupStorage();
    vi.stubGlobal("indexedDB", createFakeIndexedDb());
    const { readRecovery, removeRecovery, writeRecovery } = await import("@/io/recovery");
    expect(await writeRecovery(KEY, "first")).toBe("ok");
    expect(await writeRecovery(KEY, "second")).toBe("ok");
    expect(await readRecovery(KEY)).toBe("second");
    await removeRecovery(KEY);
    await removeRecovery(KEY);
    expect(await readRecovery(KEY)).toBeNull();
  });

  it("uses the desktop recovery bridge when available", async () => {
    const storage = setupStorage();
    const read = vi.fn(() => Promise.resolve("desktop recovery"));
    const write = vi.fn((text: string) => Promise.resolve(text ? ("ok" as const) : ("quota" as const)));
    const remove = vi.fn(() => Promise.resolve());
    vi.resetModules();
    vi.stubGlobal("window", {
      harnessDesktop: {
        isDesktop: true,
        platform: "darwin",
        tabId: "main",
        recovery: { read, write, remove },
      },
    });
    const { readRecovery, removeRecovery, writeRecovery } = await import("@/io/recovery");
    expect(await readRecovery(KEY)).toBe("desktop recovery");
    expect(read).toHaveBeenCalledOnce();
    expect(await writeRecovery(KEY, "payload")).toBe("ok");
    expect(write).toHaveBeenCalledWith("payload");
    await removeRecovery(KEY);
    expect(remove).toHaveBeenCalledOnce();
    expect(storage.map.has(KEY)).toBe(false);
  });

  it("migrates a legacy desktop localStorage entry through the bridge and keeps it on failure", async () => {
    const storage = setupStorage();
    storage.map.set(KEY, "old desktop recovery");
    const read = vi.fn(() => Promise.resolve(null));
    let result: "ok" | "quota" = "quota";
    const write = vi.fn(() => Promise.resolve(result));
    const remove = vi.fn(() => Promise.resolve());
    vi.resetModules();
    vi.stubGlobal("window", {
      harnessDesktop: {
        isDesktop: true,
        platform: "darwin",
        tabId: "main",
        recovery: { read, write, remove },
      },
    });
    const { readRecovery } = await import("@/io/recovery");
    expect(await readRecovery(KEY)).toBe("old desktop recovery");
    expect(write).toHaveBeenCalledWith("old desktop recovery");
    expect(storage.map.get(KEY)).toBe("old desktop recovery");

    result = "ok";
    expect(await readRecovery(KEY)).toBe("old desktop recovery");
    expect(storage.map.has(KEY)).toBe(false);
  });
});
