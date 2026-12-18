import { describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { Store } from "@/core/store";
import { deleteWiresFlow } from "@/ui/wire-actions";

function fixture(accepted = true) {
  const store = new Store();
  store.load({
    version: 2,
    contacts: [
      { id: "a", owner: "A", cavity: "1" },
      { id: "b", owner: "B", cavity: "2" },
      { id: "c", owner: "C", cavity: "3" },
    ],
    wires: [
      { id: "one", from: "a", to: "b", color: "RD", section: "1", label: "W", func: "" },
      { id: "two", from: "a", to: "c", color: "BK", section: "2", label: "W", func: "" },
    ],
  });
  const confirm = vi.fn(() => Promise.resolve(accepted));
  const app = {
    store,
    get doc() {
      return store.doc;
    },
    t: (key: string) => key,
    dialogs: { confirm },
  } as unknown as AppContext;
  return { app, store, confirm };
}

describe("the shared wire deletion flow", () => {
  it("confirms once and removes selected wires in one undo step", async () => {
    const { app, store, confirm } = fixture();
    expect(await deleteWiresFlow(app, ["one", "two"])).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(store.doc.wires).toEqual([]);
    expect(store.undo()).toBe(true);
    expect(store.doc.wires?.map(({ id }) => id)).toEqual(["one", "two"]);
  });
  it("leaves the wires intact if the confirmation is cancelled or the view closes", async () => {
    const cancelled = fixture(false);
    expect(await deleteWiresFlow(cancelled.app, ["one"])).toBe(false);
    expect(cancelled.store.doc.wires).toHaveLength(2);
    const closed = fixture();
    expect(await deleteWiresFlow(closed.app, ["one"], () => false)).toBe(false);
    expect(closed.store.doc.wires).toHaveLength(2);
  });
});
