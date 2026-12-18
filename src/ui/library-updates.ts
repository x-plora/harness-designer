import type { DesktopLibrariesBridge, DesktopLibrarySnapshot } from "@/app/desktop";

/** Apply only whole snapshots, coalescing changes while a chooser or gesture owns the editor. */
export function createLibraryUpdates(
  bridge: DesktopLibrariesBridge,
  apply: (snapshot: DesktopLibrarySnapshot) => void,
  busy: () => boolean,
  onError: (error: unknown) => void,
): { initialize(): Promise<void>; enable(): void; dispose(): void; flush(): void } {
  let pending: DesktopLibrarySnapshot | undefined;
  let revision = -1;
  let enabled = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;

  const applyPending = (): void => {
    const snapshot = pending;
    pending = undefined;
    if (!snapshot) return;
    revision = snapshot.revision;
    try {
      apply(snapshot);
    } catch (error) {
      onError(error);
    }
  };
  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (!enabled || disposed || !pending) return;
    if (busy()) {
      timer = setTimeout(flush, 150);
      return;
    }
    applyPending();
  };
  const offer = (snapshot: DesktopLibrarySnapshot): void => {
    if (disposed || snapshot.revision <= Math.max(revision, pending?.revision ?? -1)) return;
    pending = snapshot;
    flush();
  };
  return {
    async initialize() {
      // Subscribe before reading, so the first response cannot hide a concurrent update.
      try {
        unsubscribe = bridge.onChanged(offer);
        offer(await bridge.getSnapshot());
      } catch (error) {
        if (!pending) onError(error);
      }
      if (!disposed) applyPending();
    },
    enable() {
      enabled = true;
      flush();
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      unsubscribe?.();
      pending = undefined;
    },
    flush,
  };
}
