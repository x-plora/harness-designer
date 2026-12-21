import { describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import {
  mergeConnectorEndGroups,
  setConnectorEndProtection,
  splitConnectorEndGroup,
} from "@/core/connector-end-protection";
import { connectorCatalogueChoices } from "@/core/connector-types";
import { findNode, findTable, normalizeDoc } from "@/core/doc";
import { Store } from "@/core/store";
import { removePhysicalWire } from "@/core/wire-edit";
import { t } from "@/i18n";
import { connectorEndTargetForRow } from "@/ui/connector-end-protection";
import { assignConnectorFromCatalogue } from "@/ui/connector-types";
import { openDialog } from "@/ui/dialogs";
import { sharedTerminationHarness } from "./fixtures/production-harness";

vi.mock("@/ui/dialogs", async (original) => ({
  ...(await original<typeof import("@/ui/dialogs")>()),
  openDialog: vi.fn(),
}));

function fixture(style: "ring" | "plug", first: string, second: string) {
  const secondId = first === second ? "first" : "second";
  return normalizeDoc({
    nodes: [
      { id: "local", kind: "connector", name: "E28", style },
      { id: "remote", kind: "connector", name: "C1" },
    ],
    tables: [
      {
        id: "local-table",
        kind: "table",
        node: "local",
        title: "E28",
        head: ["Cavity", "Wire", "Color", "Section", "Dest", "PIN"],
        rows: [
          [first, "W01", "Red", "0.5", "C1", "1"],
          [second, "W21", "Blue", "1", "C1", "2"],
          ["8C", "", "", "", "", ""],
        ],
      },
    ],
    contacts: [
      { id: "first", nodeId: "local", tableId: "local-table", owner: "E28", cavity: first },
      ...(first === second
        ? []
        : [{ id: "second", nodeId: "local", tableId: "local-table", owner: "E28", cavity: second }]),
      { id: "empty", nodeId: "local", tableId: "local-table", owner: "E28", cavity: "8C" },
      { id: "peer1", nodeId: "remote", owner: "C1", cavity: "1" },
      { id: "peer2", nodeId: "remote", owner: "C1", cavity: "2" },
    ],
    wires: [
      {
        id: "wire-out",
        from: "first",
        to: "peer1",
        label: "W01",
        color: "Red",
        section: "0.5",
        func: "",
        sources: [{ tableId: "local-table", row: 0 }],
      },
      {
        id: "wire-in",
        from: "peer2",
        to: secondId,
        label: "W21",
        color: "Blue",
        section: "1",
        func: "",
        sources: [{ tableId: "local-table", row: 1 }],
      },
    ],
  });
}

describe("termination editor from a table row", () => {
  it("selects the exact wire within an explicit ring group", () => {
    const doc = fixture("ring", "W01", "W21");
    const table = findTable(doc, "local-table")!;
    expect(connectorEndTargetForRow(doc, table, 0)).toEqual({
      contactId: "first",
      wireId: "wire-out",
      side: "from",
    });
    const grouped = mergeConnectorEndGroups(doc, "local", null, "first", "second")!;
    expect(setConnectorEndProtection(doc, "local", grouped)).toBe(true);
    const groupId = findNode(doc, "local")!.endProtection!.groups![0]!.id;
    expect(connectorEndTargetForRow(doc, table, 0)).toEqual({
      contactId: groupId,
      wireId: "wire-out",
      side: "from",
    });
    expect(connectorEndTargetForRow(doc, table, 1)).toEqual({
      contactId: groupId,
      wireId: "wire-in",
      side: "to",
    });
  });

  it("selects each wire on a shared pin and preserves empty pin access", () => {
    const doc = fixture("plug", "1C", "1C");
    const table = findTable(doc, "local-table")!;
    expect(connectorEndTargetForRow(doc, table, 0)).toEqual({
      contactId: "first",
      wireId: "wire-out",
      side: "from",
    });
    expect(connectorEndTargetForRow(doc, table, 1)).toEqual({
      contactId: "first",
      wireId: "wire-in",
      side: "to",
    });
    expect(connectorEndTargetForRow(doc, table, 2)).toEqual({ contactId: "empty" });
  });

  it("resolves legacy canonical rows without source metadata to their individual wires", () => {
    const store = new Store();
    store.load(sharedTerminationHarness());
    const { doc } = store;
    const table = findTable(doc, "C2-table")!;
    expect([0, 1, 2, 3].map((row) => connectorEndTargetForRow(doc, table, row))).toEqual([
      { contactId: "C2.1C", wireId: "W01", side: "to" },
      { contactId: "C2.8C", wireId: "W21", side: "to" },
      { contactId: "C2.1C", wireId: "W27", side: "to" },
      { contactId: "C2.8C", wireId: "W28", side: "to" },
    ]);
  });

  it("selects an individual empty contact after all the wires of an explicit group are disconnected", () => {
    const store = new Store();
    store.load(sharedTerminationHarness());
    const nodeId = "E32";
    const grouped = mergeConnectorEndGroups(
      store.doc,
      nodeId,
      findNode(store.doc, nodeId)!.endProtection!,
      "E32.W27",
      "E32.W28",
    )!;
    expect(store.edit((doc) => setConnectorEndProtection(doc, nodeId, grouped))).toBe(true);
    const groupId = findNode(store.doc, nodeId)!.endProtection!.groups![0]!.id;
    expect(store.edit((doc) => removePhysicalWire(doc, "W27"))).toBe(true);
    expect(store.edit((doc) => removePhysicalWire(doc, "W28"))).toBe(true);
    const table = findTable(store.doc, "E32-table")!;
    expect(connectorEndTargetForRow(store.doc, table, 0)).toEqual({
      contactId: groupId,
      memberContactId: "E32.W27",
    });
    expect(connectorEndTargetForRow(store.doc, table, 1)).toEqual({
      contactId: groupId,
      memberContactId: "E32.W28",
    });
  });

  it("requires separation of a shared ring before choosing the housing pin mapping", async () => {
    const store = new Store();
    store.load(sharedTerminationHarness());
    const app = {
      store,
      t,
      toast: { error: vi.fn() },
      get doc() {
        return store.doc;
      },
    } as unknown as AppContext;
    const nodeId = "E32";
    const grouped = mergeConnectorEndGroups(
      store.doc,
      nodeId,
      findNode(store.doc, nodeId)!.endProtection!,
      "E32.W27",
      "E32.W28",
    )!;
    store.edit((doc) => setConnectorEndProtection(doc, nodeId, grouped));
    const housing = connectorCatalogueChoices(store.doc).find(({ id }) => id === "housing")!;
    const before = JSON.stringify(store.doc);
    vi.mocked(openDialog).mockReset().mockResolvedValueOnce(housing);
    await assignConnectorFromCatalogue(app, nodeId);
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(app.toast.error).toHaveBeenCalledWith(t("connectorTypes.assignmentSharedTermination"));
    expect(JSON.stringify(store.doc)).toBe(before);

    const current = findNode(store.doc, nodeId)!.endProtection!;
    const split = splitConnectorEndGroup(store.doc, nodeId, current, current.groups![0]!.id, "W28")!;
    store.edit((doc) => setConnectorEndProtection(doc, nodeId, split));
    const separated = JSON.stringify(store.doc);
    vi.mocked(openDialog).mockReset().mockResolvedValueOnce(housing).mockResolvedValueOnce(null);
    vi.mocked(app.toast.error).mockClear();
    await assignConnectorFromCatalogue(app, nodeId);
    expect(openDialog).toHaveBeenCalledTimes(2);
    expect(app.toast.error).not.toHaveBeenCalled();
    expect(JSON.stringify(store.doc)).toBe(separated);
  });
});
