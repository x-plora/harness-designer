import { it } from "./it";
import { en } from "./en";
import { ru } from "./ru";

/** Reference dictionary: Italian defines the set of keys. */
export type MessageKey = keyof typeof it;
export type Messages = Record<string, string>;
export type Params = Record<string, string | number>;

/** Translation function handed to rules, commands and plugins. */
export type Translate = (key: MessageKey | (string & {}), params?: Params) => string;

/** The languages that ship with the application. Plugins can add more. */
export const BUILTIN_LOCALES = ["it", "en", "ru"] as const;

/**
 * A language code. The built-in ones are listed so they autocomplete, but the
 * type stays open: the set is decided at runtime, not at compile time.
 */
export type Locale = (typeof BUILTIN_LOCALES)[number] | (string & {});

const bundles = new Map<string, Messages>([
  ["it", { ...it }],
  ["en", { ...en }],
  ["ru", { ...ru }],
]);
const names = new Map<string, string>([
  ["it", "Italiano"],
  ["en", "English"],
  ["ru", "Русский"],
]);

/**
 * Every language currently available, in registration order. Read it rather
 * than caching it: a plugin can add one at any moment, and the language menu is
 * rebuilt from this.
 */
export function locales(): Locale[] {
  return [...bundles.keys()];
}

export function localeName(locale: Locale): string {
  return names.get(exactLocale(locale) ?? locale) ?? locale;
}

let current: Locale = "en";
let volatileChoice: Locale | null = null;
const listeners = new Set<(locale: Locale) => void>();

const STORAGE_KEY = "harness.locale";

const savedLocale = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: carry on with the browser language */
    return null;
  }
};

function exactLocale(tag: string): Locale | undefined {
  const key = tag.toLowerCase();
  return locales().find((locale) => locale.toLowerCase() === key);
}

/** Match a language tag by whole subtags, preferring its most specific available parent. */
function matchingLocale(tag: string): Locale | undefined {
  const exact = exactLocale(tag);
  if (exact) return exact;
  try {
    Intl.getCanonicalLocales(tag);
  } catch {
    return undefined;
  }
  const parts = tag.split("-");
  while (parts.length > 1) {
    parts.pop();
    // RFC 4647 lookup also removes a trailing extension singleton.
    if (parts.at(-1)?.length === 1) parts.pop();
    const parent = exactLocale(parts.join("-"));
    if (parent) return parent;
  }
  return undefined;
}

function preferredLanguages(): readonly string[] {
  if (typeof window !== "undefined" && window.harnessDesktop?.isDesktop) {
    const native = window.harnessDesktop.preferredSystemLanguages;
    if (native) return native;
  }
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

/** Initial locale: explicit preference, ordered system languages, then English. */
export function detectLocale(): Locale {
  const saved = volatileChoice ?? savedLocale();
  const chosen = saved && matchingLocale(saved);
  if (chosen) return chosen;
  for (const language of preferredLanguages()) {
    if (typeof language !== "string") continue;
    const match = matchingLocale(language);
    if (match) return match;
  }
  return "en";
}

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  const chosen = exactLocale(locale);
  if (!chosen) return;
  try {
    localStorage.setItem(STORAGE_KEY, chosen);
    volatileChoice = null;
  } catch {
    /* preference cannot be stored: it still holds for this session */
    volatileChoice = chosen;
  }
  applyLocale(chosen);
}

function applyLocale(locale: Locale): void {
  const changed = locale !== current;
  current = locale;
  if (typeof document !== "undefined") document.documentElement.lang = locale;
  if (changed) notifyListeners();
}

function notifyListeners(): void {
  for (const fn of listeners) fn(current);
}

/** Apply the explicit or automatic locale without writing a preference. */
export function syncLocaleFromStorage(event?: StorageEvent): void {
  if (event && event.key !== STORAGE_KEY && event.key !== null) return;
  if (event) {
    try {
      if (event.storageArea === localStorage) volatileChoice = null;
    } catch {
      /* No shared storage is available to supersede the session choice. */
    }
  }
  applyLocale(detectLocale());
}

export function onLocaleChange(fn: (locale: Locale) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Adds a language, or replaces the messages of one already there.
 *
 * `name` is what the language menu shows, and it is written in that language:
 * somebody looking for their own tongue is not reading the current one.
 *
 * Plugins load after startup. A newly available language may be one the user
 * explicitly chose before or one of their preferred system languages.
 */
export function registerLocale(locale: Locale, name: string, messages: Messages): void {
  const known = exactLocale(locale);
  const key = known ?? locale;
  bundles.set(key, { ...bundles.get(key), ...messages });
  names.set(key, name);
  localeRegistered(known !== undefined);
}

/**
 * Adds or overwrites messages, used by plugins for their own strings.
 * By convention a plugin's keys look like `plugin.<id>.<name>`.
 *
 * An unknown language is created rather than refused: a plugin that ships its
 * strings before the language they belong to would otherwise fail silently.
 */
export function addMessages(locale: Locale, messages: Messages): void {
  const known = exactLocale(locale);
  const key = known ?? locale;
  bundles.set(key, { ...bundles.get(key), ...messages });
  localeRegistered(known !== undefined);
}

function localeRegistered(known: boolean): void {
  const locale = known ? current : detectLocale();
  if (locale !== current) applyLocale(locale);
  else notifyListeners();
}

const interpolate = (template: string, params?: Params): string =>
  params
    ? template.replace(/\{(\w+)\}/g, (_m, k: string) => (k in params ? String(params[k]) : `{${k}}`))
    : template;

/**
 * Translates a key. If it is missing from the active locale it falls back to
 * Italian and, in the last resort, returns the key itself: an untranslated
 * message must never make information vanish from the interface.
 */
export const t: Translate = (key, params) => {
  const message = getMessage(current, key) ?? getMessage("it", key);
  if (message === undefined) {
    if (import.meta.env?.DEV) console.warn(`[i18n] missing key: ${key}`);
    return String(key);
  }
  return interpolate(message, params);
};

function getMessage(locale: Locale, key: string): string | undefined {
  const bundle = bundles.get(locale);
  return bundle && Object.hasOwn(bundle, key) ? bundle[key] : undefined;
}

/** Keys missing from a locale, used by the tests. */
export function missingKeys(locale: Locale): string[] {
  return Object.keys(bundles.get("it") ?? {}).filter((key) => getMessage(locale, key) === undefined);
}
