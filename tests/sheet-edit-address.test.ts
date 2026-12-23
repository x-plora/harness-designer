import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { cell, findTable, normalizeDoc, resolveDest, tableColumns } from "@/core/doc";
import { connectEnds } from "@/core/rewire";
import { Store } from "@/core/store";
import { t } from "@/i18n";
import { autoLinkRow } from "@/core/autolink";
import { openInlineEditor } from "@/ui/inline-edit";
import { editOnSheet } from "@/ui/sheet-edit";

vi.mock("@/ui/inline-edit", () => ({ openInlineEditor: vi.fn() }));
vi.mock("@/core/autolink", async (original) => {
  const real = await original<typeof import("@/core/autolink")>();
  return { ...real, autoLinkRow: vi.fn(real.autoLinkRow) };
});
vi.mock("@/ui/colorpicker", () => ({ openColorPicker: vi.fn() }));

const head = ["Cavity", "To", "PIN", "Wire label", "Function", "Colour", "Section", "Wire type"];
const headFlat = ["Cavity", "To", "Wire label", "Function", "Colour", "Section", "Wire type"];

let store: Store;
let app: AppContext;

/** A relay C1 with a second wire on cavity 30 and a jumper 30 → 86. */
const load = (splitPin = false): void => {
  const headers = splitPin ? head : headFlat;
  store = new Store();
  store.load(
    normalizeDoc({
      nodes: [
        { id: "c1", kind: "connector", name: "C1" },
        { id: "c2", kind: "connector", name: "C2" },
      ],
      contacts: [
        { id: "k30", owner: "C1", cavity: "30", nodeId: "c1", tableId: "t1" },
        { id: "k85", owner: "C1", cavity: "85", nodeId: "c1", tableId: "t1" },
        { id: "k86", owner: "C1", cavity: "86", nodeId: "c1", tableId: "t1" },
        { id: "k2_1", owner: "C2", cavity: "1", nodeId: "c2", tableId: "t2" },
      ],
      tables: [
        { id: "t1", node: "c1", kind: "table", head: headers, rows: [] },
        { id: "t2", node: "c2", kind: "table", head: headers, rows: [] },
      ],
    }),
  );
  app = {
    t,
    store,
    get doc() {
      return store.doc;
    },
    toast: { show: vi.fn(), error: vi.fn() },
    renderer: { entityBBox: () => undefined },
  } as unknown as AppContext;

  // the jumper first, so its mirror row of cavity 30 ends up above it
  store.edit((doc) => {
    connectEnds(doc, "C1.30", "C1.86");
    connectEnds(doc, "C1.30", "C2.1");
  });
  if (!splitPin) {
    // the historic form: the whole address in one cell, the pin column left empty
    store.edit((doc) => {
      const table = findTable(doc, "t1")!;
      const cols = tableColumns(table);
      for (const row of table.rows) {
        const dest = resolveDest(row, cols);
        if (!dest) continue;
        row[cols.dest!] = `${dest.connector}.${dest.cavity}`;
        row[cols.destPin!] = "";
      }
    });
  }
  if (splitPin) {
    // the jumper ends are written as connector + PIN, the form the pin column exists for
    store.edit((doc) => {
      const table = findTable(doc, "t1")!;
      const cols = tableColumns(table);
      for (const row of table.rows) {
        const dest = resolveDest(row, cols);
        if (dest?.connector !== "C1" || (dest.cavity !== "86" && dest.cavity !== "30")) continue;
        row[cols.dest!] = "C1";
        row[cols.destPin!] = dest.cavity;
      }
    });
  }
};

const rows = (id = "t1"): string[][] => findTable(store.doc, id)!.rows;
const destOf = (row: string[]): string => {
  const dest = resolveDest(row, tableColumns(findTable(store.doc, "t1")!));
  return dest ? `${dest.connector}.${dest.cavity}` : "";
};
const rowOf = (cavity: string): string[] => rows().find((row) => cell(row, 0) === cavity)!;
const indexOf = (row: string[]): number => rows().indexOf(row);

/** Commits a cell the way the sheet's inline editor does. */
const commit = (id: string, row: number, col: number, value: string): void => {
  expect(editOnSheet(app, { selection: { type: "table", id }, row, col })).toBe(true);
  const call = vi.mocked(openInlineEditor).mock.calls.at(-1)!;
  call[0].onCommit(value, "none");
};

beforeEach(() => {
  vi.mocked(openInlineEditor).mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("editing an address on the sheet", () => {
  it("drops the released row above and links the row it moved to", () => {
    load();
    const edited = rowOf("86");
    expect(indexOf(rows().find((row) => cell(row, 0) === "30" && destOf(row) === "C1.86")!)).toBeLessThan(
      indexOf(edited),
    );
    const index = indexOf(edited);
    const count = rows().length;
    commit("t1", index, tableColumns(findTable(store.doc, "t1")!).dest!, "C1.85");

    const list = rows();
    // the released mirror row goes and the linked 85 row comes, so the count holds
    expect(list).toHaveLength(count);
    expect(destOf(rowOf("86"))).toBe("C1.85");
    expect(destOf(rowOf("85"))).toBe("C1.86");
    expect(list.filter((row) => cell(row, 0) === "30")).toHaveLength(1);
    expect(destOf(rowOf("30"))).toBe("C2.1");
    expect(store.doc.wires).toHaveLength(2);
    expect(app.toast.error).not.toHaveBeenCalled();
  });

  it("clears the far row when the address is cleared", () => {
    load();
    const edited = rowOf("86");
    const count = rows().length;
    commit("t1", indexOf(edited), tableColumns(findTable(store.doc, "t1")!).dest!, "");

    expect(rows()).toHaveLength(count - 1);
    expect(destOf(rowOf("86"))).toBe("");
    expect(destOf(rowOf("30"))).toBe("C2.1");
    expect(store.doc.wires).toHaveLength(1);
    // a cleared address still reaches the linking, which finds nothing to write
    expect(vi.mocked(autoLinkRow)).toHaveBeenCalledWith(expect.anything(), "t1", rows().indexOf(rowOf("86")));
  });

  it("releases when only the PIN column is rewritten", () => {
    load(true);
    const edited = rowOf("86");
    commit("t1", indexOf(edited), tableColumns(findTable(store.doc, "t1")!).destPin!, "85");

    expect(destOf(rowOf("86"))).toBe("C1.85");
    expect(destOf(rowOf("85"))).toBe("C1.86");
    expect(store.doc.wires).toHaveLength(2);
    expect(app.toast.error).not.toHaveBeenCalled();
  });
});
