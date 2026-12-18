import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const KEY = "harness.locale";
const values = new Map<string, string>();
const storage = {
  getItem: vi.fn((key: string) => values.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
};

function system(...languages: string[]): void {
  vi.stubGlobal("navigator", { languages, language: languages[0] ?? "" });
}

beforeEach(() => {
  vi.resetModules();
  values.clear();
  storage.getItem.mockClear();
  storage.setItem.mockClear();
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", undefined);
  vi.stubGlobal("document", undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe("automatic locale selection", () => {
  test("matches ordered language preferences at whole BCP47 subtags", async () => {
    system("italian", "enochian", "ru--RU", "rU-Latn-RU", "it-IT");
    const i18n = await import("@/i18n");
    expect(i18n.detectLocale()).toBe("ru");
    expect(i18n.locales()).toContain("ru");
    system("es-ES", "IT-iT", "ru-RU");
    expect(i18n.detectLocale()).toBe("it");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  test("uses exact tags before parent tags, allowing runtime languages to become available", async () => {
    system("pt-BR", "it-IT");
    const i18n = await import("@/i18n");
    i18n.syncLocaleFromStorage();
    expect(i18n.getLocale()).toBe("it");
    i18n.registerLocale("pt", "Português", {});
    expect(i18n.getLocale()).toBe("pt");
    i18n.registerLocale("pt-BR", "Português (Brasil)", {});
    expect(i18n.getLocale()).toBe("pt-BR");
    i18n.registerLocale("PT-br", "Português", { sample: "Olá" });
    expect(i18n.locales().filter((locale) => locale.toLowerCase() === "pt-br")).toEqual(["pt-BR"]);
    expect(i18n.t("sample")).toBe("Olá");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  test("gets the Electron system list ahead of Chromium languages", async () => {
    system("ru-RU");
    vi.stubGlobal("window", {
      harnessDesktop: { isDesktop: true, preferredSystemLanguages: ["fr-CA", "it-IT", "ru-RU"] },
    });
    const i18n = await import("@/i18n");
    expect(i18n.detectLocale()).toBe("it");
    values.set(KEY, "RU");
    expect(i18n.detectLocale()).toBe("ru");
  });

  test("falls back to English for unsupported or absent language preferences", async () => {
    system("zh-Hans-CN", "ja-JP", "italian");
    const i18n = await import("@/i18n");
    expect(i18n.detectLocale()).toBe("en");
    vi.stubGlobal("navigator", undefined);
    expect(i18n.detectLocale()).toBe("en");
    i18n.syncLocaleFromStorage();
    expect(i18n.getLocale()).toBe("en");
  });

  test("honors a saved plugin preference when it is registered later", async () => {
    system("ru-RU");
    values.set(KEY, "PT-br");
    const i18n = await import("@/i18n");
    i18n.syncLocaleFromStorage();
    expect(i18n.getLocale()).toBe("ru");
    i18n.registerLocale("pt-BR", "Português", {});
    expect(i18n.getLocale()).toBe("pt-BR");
    expect(values.get(KEY)).toBe("PT-br");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  test("stores a manual selection even when the displayed language is already that locale", async () => {
    system("ru-RU", "en-US");
    const document = { documentElement: { lang: "" } };
    vi.stubGlobal("document", document);
    const i18n = await import("@/i18n");
    i18n.syncLocaleFromStorage();
    expect(document.documentElement.lang).toBe("ru");
    expect(storage.setItem).not.toHaveBeenCalled();
    i18n.setLocale("RU");
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(KEY, "ru");
    system("it-IT", "en-US");
    i18n.syncLocaleFromStorage();
    expect(i18n.getLocale()).toBe("ru");
    values.delete(KEY);
    i18n.syncLocaleFromStorage();
    expect(i18n.getLocale()).toBe("it");
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  test("keeps a manual choice for the session if localStorage is unavailable", async () => {
    system("ru-RU");
    vi.stubGlobal("localStorage", undefined);
    const i18n = await import("@/i18n");
    i18n.syncLocaleFromStorage();
    i18n.setLocale("en");
    i18n.registerLocale("de", "Deutsch", {});
    expect(i18n.getLocale()).toBe("en");
    expect(i18n.detectLocale()).toBe("en");
  });

  test("keeps a manual choice when a write fails over an older readable preference", async () => {
    system("en-US");
    values.set(KEY, "it");
    const i18n = await import("@/i18n");
    i18n.syncLocaleFromStorage();
    storage.setItem.mockImplementationOnce(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    i18n.setLocale("ru");
    expect(i18n.getLocale()).toBe("ru");
    expect(values.get(KEY)).toBe("it");
    i18n.syncLocaleFromStorage();
    expect(i18n.getLocale()).toBe("ru");

    values.set(KEY, "en");
    i18n.syncLocaleFromStorage({ key: KEY, storageArea: {} } as StorageEvent);
    expect(i18n.getLocale()).toBe("ru");
    i18n.syncLocaleFromStorage({ key: KEY, storageArea: storage } as unknown as StorageEvent);
    expect(i18n.getLocale()).toBe("en");
  });
});
