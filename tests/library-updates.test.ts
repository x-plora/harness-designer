import type { DesktopLibrarySnapshot } from "@/app/desktop";
import { createLibraryUpdates } from "@/ui/library-updates";
import { afterEach, expect, it, vi } from "vitest";

const snapshot = (revision: number): DesktopLibrarySnapshot => ({ revision, components: [], warnings: [] });
afterEach(() => vi.useRealTimers());

it("uses the newest startup snapshot and applies only the latest deferred revision", async () => {
  vi.useFakeTimers();
  let listener: (snapshot: DesktopLibrarySnapshot) => void = () => undefined;
  let resolve: (snapshot: DesktopLibrarySnapshot) => void = () => undefined;
  const unsubscribe = vi.fn();
  const applied: number[] = [];
  const error = vi.fn();
  let busy = false;
  const updates = createLibraryUpdates(
    {
      onChanged(callback) {
        listener = callback;
        return unsubscribe;
      },
      getSnapshot: () =>
        new Promise<DesktopLibrarySnapshot>((done) => {
          resolve = done;
        }),
    },
    (value) => applied.push(value.revision),
    () => busy,
    error,
  );
  const initial = updates.initialize();
  listener(snapshot(2));
  resolve(snapshot(1));
  await initial;
  expect(applied).toEqual([2]);
  listener(snapshot(3));
  listener(snapshot(2));
  expect(applied).toEqual([2]);
  busy = true;
  updates.enable();
  listener(snapshot(4));
  listener(snapshot(5));
  vi.advanceTimersByTime(600);
  expect(applied).toEqual([2]);
  busy = false;
  vi.advanceTimersByTime(150);
  expect(applied).toEqual([2, 5]);
  listener(snapshot(4));
  expect(applied).toEqual([2, 5]);
  updates.dispose();
  listener(snapshot(6));
  expect(applied).toEqual([2, 5]);
  expect(error).not.toHaveBeenCalled();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it("continues without an initial snapshot and handles later notifications", async () => {
  let listener: (snapshot: DesktopLibrarySnapshot) => void = () => undefined;
  const error = vi.fn();
  const apply = vi.fn();
  const failure = new Error("Unavailable");
  const updates = createLibraryUpdates(
    {
      onChanged(callback) {
        listener = callback;
        return () => undefined;
      },
      getSnapshot: () => Promise.reject(failure),
    },
    apply,
    () => false,
    error,
  );
  await updates.initialize();
  updates.enable();
  expect(error).toHaveBeenCalledWith(failure);
  expect(apply).not.toHaveBeenCalled();
  listener(snapshot(3));
  expect(apply).toHaveBeenCalledWith(snapshot(3));
  updates.dispose();
});
