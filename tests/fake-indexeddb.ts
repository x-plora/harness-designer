/**
 * Minimal in-memory IndexedDB for recovery tests.
 *
 * Only the calls used by `src/io/recovery.ts` are modelled; operations are
 * delivered asynchronously through microtasks like the browser API.
 */

export interface FakeIndexedDbOptions {
  failWrite?: (key: string, value: unknown) => Error | null;
  wait?: (operation: "get" | "put" | "delete", key: string) => Promise<void> | undefined;
  failOpen?: Error;
}

interface RecordState {
  version: number;
  stores: Map<string, Map<string, unknown>>;
}

interface FakeRequest<T> {
  result: T | undefined;
  error: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}

class FakeTransaction {
  error: Error | null = null;
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private pending = 0;
  private failed = false;
  private completeScheduled = false;

  constructor(
    private readonly record: RecordState,
    private readonly readonly: boolean,
    private readonly options: FakeIndexedDbOptions,
  ) {}

  objectStore(name: string): unknown {
    const store = this.record.stores.get(name);
    if (!store) throw new Error(`Unknown object store: ${name}`);
    return {
      get: (key: string) => this.request("get", key, () => store.get(key) ?? null),
      put: (value: unknown, key: string) => {
        if (this.readonly) throw new Error("Readonly transaction");
        return this.request("put", key, () => {
          const failure = this.options.failWrite?.(key, value);
          if (failure) throw failure;
          store.set(key, value);
          return key;
        });
      },
      delete: (key: string) => {
        if (this.readonly) throw new Error("Readonly transaction");
        return this.request("delete", key, () => {
          const failure = this.options.failWrite?.(key, undefined);
          if (failure) throw failure;
          store.delete(key);
          return undefined;
        });
      },
    };
  }

  private request<T>(operation: "get" | "put" | "delete", key: string, run: () => T): FakeRequest<T> {
    const request: FakeRequest<T> = { result: undefined, error: null, onsuccess: null, onerror: null };
    this.pending++;
    queueMicrotask(() => {
      void (async () => {
        try {
          await this.options.wait?.(operation, key);
          request.result = run();
          this.pending--;
          request.onsuccess?.();
          this.maybeComplete();
        } catch (error) {
          this.pending--;
          const failure = error instanceof Error ? error : new Error(String(error));
          request.error = failure;
          this.error = failure;
          this.failed = true;
          request.onerror?.();
          this.onerror?.();
          this.onabort?.();
        }
      })();
    });
    return request;
  }

  private maybeComplete(): void {
    if (this.completeScheduled || this.pending > 0 || this.failed) return;
    this.completeScheduled = true;
    queueMicrotask(() => {
      if (!this.failed && this.pending === 0) this.oncomplete?.();
    });
  }
}

export function createFakeIndexedDb(options: FakeIndexedDbOptions = {}): IDBFactory {
  const databases = new Map<string, RecordState>();

  const factory = {
    open(name: string, version = 1) {
      const request = {
        result: undefined as unknown,
        error: null as Error | null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (options.failOpen) {
          request.error = options.failOpen;
          request.onerror?.();
          return;
        }
        let record = databases.get(name);
        const needsUpgrade = !record || record.version < version;
        if (!record) {
          record = { version, stores: new Map() };
          databases.set(name, record);
        }
        const db = {
          objectStoreNames: {
            contains: (store: string) => record.stores.has(store),
          },
          createObjectStore: (store: string) => {
            if (!record.stores.has(store)) record.stores.set(store, new Map());
            return {};
          },
          transaction: (store: string, mode: "readonly" | "readwrite") => {
            if (!record.stores.has(store)) throw new Error(`Unknown object store: ${store}`);
            return new FakeTransaction(record, mode === "readonly", options);
          },
          close: () => undefined,
          onversionchange: null,
        };
        request.result = db;
        if (needsUpgrade) {
          record.version = version;
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });
      return request;
    },
    deleteDatabase(name: string) {
      databases.delete(name);
      const request = {
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        result: undefined,
      };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  };

  return factory as unknown as IDBFactory;
}
