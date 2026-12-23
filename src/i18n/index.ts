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

const builtinBundles = new Map<string, Readonly<Messages>>([
  ["it", Object.freeze({ ...it })],
  ["en", Object.freeze({ ...en })],
  ["ru", Object.freeze({ ...ru })],
]);
const builtinKeys = new Set([...Object.keys(it), ...Object.keys(en), ...Object.keys(ru)]);
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

interface LocaleEntry {
  name: string;
  builtin: boolean;
  owners: Set<Scope>;
}

const APP_SCOPE = Symbol("app");
type Scope = string | typeof APP_SCOPE;

const entries = new Map<string, LocaleEntry>([
  ["it", { name: "Italiano", builtin: true, owners: new Set() }],
  ["en", { name: "English", builtin: true, owners: new Set() }],
  ["ru", { name: "Русский", builtin: true, owners: new Set() }],
]);
/** Plugin and application messages, separate from the immutable built-in bundles. */
const overlays = new Map<string, Map<Scope, Messages>>();

/**
 * Every language currently available, in registration order. Read it rather
 * than caching it: a plugin can add one at any moment, and the language menu is
 * rebuilt from this.
 */
export function locales(): Locale[] {
  return [...entries.keys()];
}

export function localeName(locale: Locale): string {
  const key = exactLocale(locale) ?? locale;
  return entries.get(key)?.name ?? locale;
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
  for (const locale of entries.keys()) {
    if (locale.toLowerCase() === key) return locale;
  }
  return undefined;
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

function filterMessages(scope: Scope, messages: Messages): Messages {
  const out = Object.create(null) as Messages;
  for (const [key, value] of Object.entries(messages)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    if (builtinKeys.has(key)) {
      if (import.meta.env?.DEV) {
        const owner = scope === APP_SCOPE ? "messages" : `plugin "${scope}"`;
        console.warn(`[i18n] ${owner} cannot overwrite built-in key "${key}"`);
      }
      continue;
    }
    out[key] = value;
  }
  return out;
}

function ensureLocale(scope: Scope, locale: Locale, name?: string): { key: string; known: boolean } {
  const known = exactLocale(locale);
  const key = known ?? locale;
  const existing = entries.get(key);
  if (!existing) {
    entries.set(key, { name: name ?? key, builtin: false, owners: new Set([scope]) });
    return { key, known: false };
  }
  if (!existing.builtin) {
    existing.owners.add(scope);
    if (name) existing.name = name;
  }
  return { key, known: true };
}

function storeOverlay(scope: Scope, key: string, messages: Messages): void {
  const filtered = filterMessages(scope, messages);
  if (!Object.keys(filtered).length) return;
  let scopes = overlays.get(key);
  if (!scopes) {
    scopes = new Map();
    overlays.set(key, scopes);
  }
  const existing = scopes.get(scope);
  const target = existing ?? (Object.create(null) as Messages);
  for (const [messageKey, value] of Object.entries(filtered)) target[messageKey] = value;
  scopes.set(scope, target);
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
  const { key, known } = ensureLocale(APP_SCOPE, locale, name);
  storeOverlay(APP_SCOPE, key, messages);
  localeRegistered(known);
}

/**
 * Adds or overwrites messages, used by plugins for their own strings.
 * By convention a plugin's keys look like `plugin.<id>.<name>`.
 *
 * An unknown language is created rather than refused: a plugin that ships its
 * strings before the language they belong to would otherwise fail silently.
 */
export function addMessages(locale: Locale, messages: Messages): void {
  const { key, known } = ensureLocale(APP_SCOPE, locale);
  storeOverlay(APP_SCOPE, key, messages);
  localeRegistered(known);
}

/** Adds messages in a plugin's own overlay and returns nothing: removal is scoped by plugin id. */
export function addPluginMessages(scope: string, locale: Locale, messages: Messages): void {
  const { key, known } = ensureLocale(scope, locale);
  storeOverlay(scope, key, messages);
  localeRegistered(known);
}

/** Registers a plugin language and its overlay; both are removed with the plugin. */
export function registerPluginLocale(scope: string, locale: Locale, name: string, messages: Messages): void {
  const { key, known } = ensureLocale(scope, locale, name);
  storeOverlay(scope, key, messages);
  localeRegistered(known);
}

/** Removes every message and language a plugin contributed. */
export function removePluginMessages(scope: string): void {
  let changed = false;
  for (const [key, scopes] of [...overlays]) {
    if (!scopes.has(scope)) continue;
    scopes.delete(scope);
    changed = true;
    if (!scopes.size) overlays.delete(key);
  }
  for (const [key, entry] of [...entries]) {
    if (entry.builtin || !entry.owners.has(scope)) continue;
    entry.owners.delete(scope);
    changed = true;
    if (!entry.owners.size) {
      entries.delete(key);
      overlays.delete(key);
    }
  }
  if (!changed) return;
  const active = exactLocale(current);
  if (!active) applyLocale(detectLocale());
  else notifyListeners();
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
  const scopes = overlays.get(locale);
  if (scopes) {
    let found: string | undefined;
    for (const messages of scopes.values()) {
      if (Object.hasOwn(messages, key)) found = messages[key];
    }
    if (found !== undefined) return found;
  }
  const bundle = builtinBundles.get(locale);
  return bundle && Object.hasOwn(bundle, key) ? bundle[key] : undefined;
}

/** Keys missing from a locale, used by the tests. */
export function missingKeys(locale: Locale): string[] {
  const key = exactLocale(locale) ?? locale;
  return Object.keys(it).filter((messageKey) => getMessage(key, messageKey) === undefined);
}
