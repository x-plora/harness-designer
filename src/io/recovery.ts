/**
 * Recovery copies that survive a restart and store oversize documents.
 *
 * A drawing with embedded component artwork can be several megabytes, which
 * does not fit in `localStorage`. Browser builds keep recovery in IndexedDB and
 * Desktop builds keep one atomic file per tab. `localStorage` stays only as a
 * fallback for small documents and as a source of entries written by older
 * builds, which are migrated after a successful read.
 *
 * Every function here resolves instead of throwing: losing the recovery copy
 * is reported through the save result, never through an unhandled rejection.
 */

import type { DesktopRecoveryBridge } from "../app/desktop";
import { desktopBridge } from "../app/desktop";
import { DOC_KEY, isQuotaError, safeGet, safeRemove, safeSet, type SaveResult } from "./storage";

const DB_NAME = "harness-designer-recovery";
const DB_VERSION = 1;
const STORE_NAME = "recovery";

/** Largest recovery copy a browser may mirror into `localStorage`. */
export const RECOVERY_LOCALSTORAGE_LIMIT = 512 * 1024;

const RESULT = new Set<SaveResult>(["ok", "quota", "unavailable"]);
const normalizeResult = (value: unknown): SaveResult =>
  typeof value === "string" && RESULT.has(value as SaveResult) ? (value as SaveResult) : "unavailable";

/** A compact 64-bit FNV-1a fingerprint with the text length, for change detection. */
export function recoveryDigest(text: string): string {
  let low = 0x84222325;
  let high = 0xcbf29ce4;
  for (let index = 0; index < text.length; index++) {
    const value = (low ^ text.charCodeAt(index)) >>> 0;
    const product = value * 435;
    const carry = Math.floor(product / 0x100000000);
    const upper = value * 256 + high * 435 + carry;
    low = product >>> 0;
    high = upper >>> 0;
  }
  return `${text.length}:${high.toString(16).padStart(8, "0")}${low.toString(16).padStart(8, "0")}`;
}

function indexedDbFactory(): IDBFactory | null {
  try {
    return typeof indexedDB === "undefined" ? null : indexedDB;
  } catch {
    return null;
  }
}

let database: { factory: IDBFactory; promise: Promise<IDBDatabase> } | null = null;

function openDatabase(): Promise<IDBDatabase> | null {
  const factory = indexedDbFactory();
  if (!factory) return null;
  if (database?.factory === factory) return database.promise;
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    request.onupgradeneeded = () => {
      try {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          /* nothing to do: the database is being replaced */
        }
        if (database?.promise === promise) database = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error("Recovery database failed to open"));
    request.onblocked = () => reject(new Error("Recovery database is blocked"));
  });
  database = { factory, promise };
  void promise.catch(() => {
    if (database?.promise === promise) database = null;
  });
  return promise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Recovery request failed"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Recovery transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Recovery transaction aborted"));
  });
}

async function idbRead(db: IDBDatabase, key: string): Promise<string | null> {
  const transaction = db.transaction(STORE_NAME, "readonly");
  const value: unknown = await requestResult(transaction.objectStore(STORE_NAME).get(key));
  return typeof value === "string" ? value : null;
}

async function idbWrite(db: IDBDatabase, key: string, text: string): Promise<SaveResult> {
  const transaction = db.transaction(STORE_NAME, "readwrite");
  const done = transactionDone(transaction);
  try {
    transaction.objectStore(STORE_NAME).put(text, key);
  } catch (error) {
    return isQuotaError(error) ? "quota" : "unavailable";
  }
  try {
    await done;
    return "ok";
  } catch (error) {
    return isQuotaError(error) ? "quota" : "unavailable";
  }
}

async function idbDelete(db: IDBDatabase, key: string): Promise<void> {
  const transaction = db.transaction(STORE_NAME, "readwrite");
  const done = transactionDone(transaction);
  try {
    transaction.objectStore(STORE_NAME).delete(key);
    await done;
  } catch {
    /* deletion is best effort */
  }
}

async function readBrowser(key: string): Promise<string | null> {
  const opening = openDatabase();
  if (opening) {
    try {
      const db = await opening;
      const stored = await idbRead(db, key);
      if (stored !== null) return stored;
    } catch {
      /* fall through to the legacy key */
    }
  }
  const legacy = safeGet(key);
  if (legacy === null) return null;
  // Carry old localStorage recovery over only after IndexedDB has accepted it.
  if (opening) {
    try {
      const db = await opening;
      if ((await idbWrite(db, key, legacy)) === "ok") safeRemove(key);
    } catch {
      /* keep the old key: the value is still returned below */
    }
  }
  return legacy;
}

async function writeBrowser(key: string, text: string): Promise<SaveResult> {
  let failure: SaveResult = "unavailable";
  const opening = openDatabase();
  let db: IDBDatabase | null = null;
  if (opening) {
    try {
      db = await opening;
      const result = await idbWrite(db, key, text);
      if (result === "ok") {
        safeRemove(key);
        return "ok";
      }
      failure = result;
    } catch (error) {
      failure = isQuotaError(error) ? "quota" : "unavailable";
    }
  }
  if (text.length > RECOVERY_LOCALSTORAGE_LIMIT) return failure;
  const fallback = safeSet(key, text);
  if (fallback === "ok" && db) await idbDelete(db, key);
  return fallback;
}

async function removeBrowser(key: string): Promise<void> {
  const opening = openDatabase();
  if (opening) {
    try {
      await idbDelete(await opening, key);
    } catch {
      /* the legacy key is still removed below */
    }
  }
  safeRemove(key);
}

function recoveryBridge(): DesktopRecoveryBridge | undefined {
  return desktopBridge?.recovery;
}

async function readDesktop(bridge: DesktopRecoveryBridge, key: string): Promise<string | null> {
  let stored: string | null = null;
  try {
    const value: unknown = await bridge.read();
    if (typeof value === "string") stored = value;
  } catch {
    /* fall through to a legacy key */
  }
  if (stored !== null) return stored;
  const legacy = safeGet(key);
  if (legacy === null) return null;
  try {
    if (normalizeResult(await bridge.write(legacy)) === "ok") safeRemove(key);
  } catch {
    /* keep the old key: the value is still returned below */
  }
  return legacy;
}

async function writeDesktop(bridge: DesktopRecoveryBridge, key: string, text: string): Promise<SaveResult> {
  try {
    const result = normalizeResult(await bridge.write(text));
    if (result === "ok") safeRemove(key);
    return result;
  } catch {
    return "unavailable";
  }
}

async function removeDesktop(bridge: DesktopRecoveryBridge, key: string): Promise<void> {
  try {
    await bridge.remove();
  } catch {
    /* local legacy cleanup still runs */
  }
  safeRemove(key);
}

export async function readRecovery(key: string = DOC_KEY): Promise<string | null> {
  try {
    const bridge = recoveryBridge();
    return bridge ? await readDesktop(bridge, key) : await readBrowser(key);
  } catch {
    return null;
  }
}

export async function writeRecovery(key: string, text: string): Promise<SaveResult> {
  try {
    const bridge = recoveryBridge();
    return bridge ? await writeDesktop(bridge, key, text) : await writeBrowser(key, text);
  } catch (error) {
    return isQuotaError(error) ? "quota" : "unavailable";
  }
}

export async function removeRecovery(key: string = DOC_KEY): Promise<void> {
  try {
    const bridge = recoveryBridge();
    if (bridge) await removeDesktop(bridge, key);
    else await removeBrowser(key);
  } catch {
    /* removal never surfaces as an error */
  }
}

/**
 * Moves a recovery copy written under an older key into the current storage.
 * Runs once at startup and keeps the old key until the new write succeeds.
 */
export async function adoptRecoveryFrom(oldKeys: readonly string[], key: string = DOC_KEY): Promise<void> {
  try {
    if ((await readRecovery(key)) !== null) return;
    for (const oldKey of oldKeys) {
      const value = safeGet(oldKey);
      if (!value) continue;
      if ((await writeRecovery(key, value)) === "ok") safeRemove(oldKey);
      return;
    }
  } catch {
    /* startup continues with whatever recovery is available */
  }
}
