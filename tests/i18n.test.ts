import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { it } from "@/i18n/it";
import {
  addMessages,
  addPluginMessages,
  BUILTIN_LOCALES,
  getLocale,
  locales,
  missingKeys,
  onLocaleChange,
  registerLocale,
  registerPluginLocale,
  removePluginMessages,
  setLocale,
  t,
} from "@/i18n";
import { it as messagesIt } from "@/i18n/it";
import { en as messagesEn } from "@/i18n/en";
import { ru as messagesRu } from "@/i18n/ru";

/**
 * The keys are captured when the module loads, so the tests that add messages,
 * for fallback or plugins, cannot skew the comparison between dictionaries.
 */
const missingBuiltins = Object.fromEntries(BUILTIN_LOCALES.map((locale) => [locale, missingKeys(locale)]));
const dictionaries = { it: messagesIt, en: messagesEn, ru: messagesRu };
const translations = [messagesEn, messagesRu] as const;

beforeAll(() => setLocale("it"));
afterAll(() => {
  setLocale("en");
});

describe("dictionary coverage", () => {
  test("no Italian key is missing from a built-in language", () => {
    for (const locale of BUILTIN_LOCALES) expect(missingBuiltins[locale]).toEqual([]);
  });

  test("no built-in key exists beyond the Italian ones", () => {
    for (const dictionary of translations) {
      const extra = Object.keys(dictionary).filter((key) => !(key in messagesIt));
      expect(extra).toEqual([]);
    }
  });

  test("no message is empty", () => {
    const vuote = Object.values(dictionaries)
      .flatMap((dictionary) => Object.entries(dictionary))
      .filter(([, value]) => String(value).trim() === "")
      .map(([key]) => key);
    expect(vuote).toEqual([]);
  });

  test("parameter placeholders and markup match in each built-in language", () => {
    const placeholders = (s: string): string[] => (s.match(/\{\w+\}/g) ?? []).sort();
    const tags = (s: string): string[] => (s.match(/<\/?[A-Za-z][^>]*>/g) ?? []).sort();
    for (const dictionary of translations) {
      const diverse: string[] = [];
      for (const [key, valueIt] of Object.entries(messagesIt)) {
        const translated = (dictionary as Record<string, string>)[key];
        if (translated === undefined) continue;
        if (placeholders(valueIt).join(",") !== placeholders(translated).join(",")) diverse.push(key);
        if (tags(valueIt).join(",") !== tags(translated).join(",")) diverse.push(key);
      }
      expect(diverse).toEqual([]);
    }
  });

  test("missingKeys answers for every declared locale", () => {
    for (const locale of locales()) {
      expect(Array.isArray(missingKeys(locale))).toBe(true);
    }
    expect(missingKeys("it")).toEqual([]);
  });
});

describe("translation", () => {
  test("interpolates the parameters", () => {
    expect(t("validate.nodeLabel", { name: "C13" })).toBe("Nodo C13");
    expect(t("validate.duplicateCavity", { owner: "C13", cavity: 4 })).toBe("C13: cavità 4 duplicata");
  });

  test("leaves the placeholder untouched when the parameter was not passed", () => {
    expect(t("validate.nodeLabel")).toBe("Nodo {name}");
    expect(t("validate.nodeLabel", { altro: "x" })).toBe("Nodo {name}");
  });

  test("returns the key itself when the message does not exist", () => {
    // in development a missing key is reported; the noise is not wanted here
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(t("chiave.che.non.esiste")).toBe("chiave.che.non.esiste");
    warn.mockRestore();
  });

  test("switches locale and switches back", () => {
    expect(getLocale()).toBe("it");
    expect(t("topbar.new")).toBe("Nuovo");

    setLocale("en");
    expect(getLocale()).toBe("en");
    expect(t("topbar.new")).toBe("New");

    setLocale("it");
    expect(t("topbar.new")).toBe("Nuovo");
  });

  test("an unknown locale is ignored", () => {
    // a code no plugin would register: "de" is a real language and another test
    // adds it, which would make this one depend on the order they run in
    setLocale("zz");
    expect(getLocale()).toBe("it");
  });
});

describe("falling back to Italian", () => {
  test("a key missing from the active locale falls back to Italian", () => {
    addMessages("it", { "test.soloItaliano": "Solo in italiano {n}" });
    setLocale("en");

    expect(t("test.soloItaliano", { n: 3 })).toBe("Solo in italiano 3");
    // mentre le chiavi tradotte restano in inglese
    expect(t("topbar.save")).toBe("Save");

    setLocale("it");
    expect(t("test.soloItaliano", { n: 3 })).toBe("Solo in italiano 3");
  });

  test("addMessages overwrites an existing message in the given locale", () => {
    addMessages("en", { "test.pluginKey": "From plugin" });
    addMessages("it", { "test.pluginKey": "Dal plugin" });

    expect(t("test.pluginKey")).toBe("Dal plugin");
    setLocale("en");
    expect(t("test.pluginKey")).toBe("From plugin");
    setLocale("it");
  });
});

describe("languages added at runtime", () => {
  test("a registered locale joins the list and can be selected", () => {
    expect(locales()).not.toContain("de");

    registerLocale("de", "Deutsch", { "plugin.test.greeting": "Hallo" });

    expect(locales()).toContain("de");
    setLocale("de");
    expect(getLocale()).toBe("de");
    expect(t("plugin.test.greeting")).toBe("Hallo");
    setLocale("it");
  });

  test("what the new locale does not translate falls back to Italian", () => {
    registerLocale("nb", "Norsk", { "plugin.test.nb": "Hei" });
    setLocale("nb");

    expect(t("plugin.test.nb")).toBe("Hei");
    // untranslated: the information has to survive, in some language
    expect(t("topbar.open")).toBe(it["topbar.open"]);
    setLocale("it");
  });

  test("registering the same locale again adds to it instead of replacing it", () => {
    registerLocale("sv", "Svenska", { "plugin.test.sv.save": "Spara" });
    registerLocale("sv", "Svenska", { "plugin.test.sv.open": "Öppna…" });
    setLocale("sv");

    expect(t("plugin.test.sv.save")).toBe("Spara");
    expect(t("plugin.test.sv.open")).toBe("Öppna…");
    setLocale("it");
  });

  test("missingKeys reports what a partial language still owes", () => {
    registerLocale("da", "Dansk", { "plugin.test.da": "Gem" });
    const missing = missingKeys("da");

    expect(missing).not.toContain("plugin.test.da");
    expect(missing.length).toBeGreaterThan(300);
  });
});

describe("plugin translation overlays", () => {
  test("a plugin cannot replace built-in keys and can update and remove its own", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      setLocale("it");
      expect(t("guide.doubleClick")).toBe(messagesIt["guide.doubleClick"]);

      addPluginMessages("evil", "it", {
        "guide.doubleClick": "HACK",
        "topbar.save": "HACK",
        "plugin.evil.own": "Ciao",
      });
      addPluginMessages("evil", "en", { "guide.doubleClick": "HACK", "plugin.evil.own": "Hello" });

      expect(t("guide.doubleClick")).toBe(messagesIt["guide.doubleClick"]);
      expect(t("topbar.save")).toBe(messagesIt["topbar.save"]);
      expect(t("plugin.evil.own")).toBe("Ciao");

      setLocale("en");
      expect(t("guide.doubleClick")).toBe(messagesEn["guide.doubleClick"]);
      expect(t("topbar.save")).toBe(messagesEn["topbar.save"]);
      expect(t("plugin.evil.own")).toBe("Hello");

      addPluginMessages("evil", "en", { "plugin.evil.own": "Hi" });
      expect(t("plugin.evil.own")).toBe("Hi");

      removePluginMessages("evil");
      expect(t("plugin.evil.own")).toBe("plugin.evil.own");
    } finally {
      removePluginMessages("evil");
      warn.mockRestore();
      setLocale("it");
    }
  });

  test("a plugin language cannot override built-in strings and is removed without changing the saved choice", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const changes: string[] = [];
    const off = onLocaleChange((locale) => changes.push(locale));
    try {
      setLocale("it");
      registerPluginLocale("localizer", "fi", "Suomi", {
        "topbar.save": "Tallenna",
        "plugin.localizer.hi": "Hei",
      });
      expect(locales()).toContain("fi");
      setLocale("fi");
      expect(getLocale()).toBe("fi");
      expect(t("topbar.save")).toBe(messagesIt["topbar.save"]);
      expect(t("plugin.localizer.hi")).toBe("Hei");
      expect(storage.get("harness.locale")).toBe("fi");

      removePluginMessages("localizer");
      expect(locales()).not.toContain("fi");
      expect(getLocale()).not.toBe("fi");
      expect(storage.get("harness.locale")).toBe("fi");
      expect(changes.at(-1)).toBe(getLocale());
    } finally {
      off();
      removePluginMessages("localizer");
      setLocale("it");
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  });
});
