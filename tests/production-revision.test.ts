import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { readLibrarySource } from "../shared/component-library.mjs";
import { revisionChecksumPayload } from "../shared/revision-checksum.mjs";
import { setLibraryComponents } from "@/core/component-library";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import { emptyDoc } from "@/core/doc";
import {
  buildRevisionComparison,
  draftFromRevision,
  prepareReleaseSnapshot,
  RevisionIntegrityError,
  verifyRevisionSnapshot,
} from "@/core/production-revision";
import { sampleDoc } from "@/core/sample";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";
import { serializeDoc } from "@/io/file";
import type { Translate } from "@/i18n";

const t: Translate = (key) => key;

function drawing(input: unknown = emptyDoc()): HarnessDoc {
  const store = new Store();
  store.load(input);
  return store.snapshot();
}

describe("approved revision snapshots", () => {
  it("round-trips the saved payload and verifies against Node SHA-256", async () => {
    const source = drawing(sampleDoc(t));
    const release = await prepareReleaseSnapshot(source, "B", " Engineer ", "en");
    const parsed = JSON.parse(release.text) as HarnessDoc;
    expect(parsed.revisionInfo?.release).toMatchObject({
      id: "B",
      author: "Engineer",
      locale: "en",
      checksum: createHash("sha256").update(revisionChecksumPayload(parsed)).digest("hex"),
    });
    expect(serializeDoc(source)).not.toBe(release.text);
    expect(source.revisionInfo).toBeUndefined();
    expect(() => verifyRevisionSnapshot(parsed)).not.toThrow();
    const store = new Store();
    store.load(parsed);
    expect(store.readOnly).toBe(true);
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(parsed);
    const reordered = Object.fromEntries(Object.entries(parsed).reverse());
    expect(() => verifyRevisionSnapshot(reordered)).not.toThrow();
  });

  it("rejects edited and malformed snapshots before changing the current document", async () => {
    const { doc } = await prepareReleaseSnapshot(drawing(), "A", "Engineer", "en");
    const store = new Store();
    store.load(drawing());
    const original = store.snapshot();
    const tampered = structuredClone(doc);
    tampered.meta.title = "tampered";
    expect(() => store.load(tampered)).toThrow(RevisionIntegrityError);
    expect(store.doc).toEqual(original);
    const malformed = structuredClone(doc);
    malformed.revisionInfo!.release!.author = "";
    expect(() => store.load(malformed)).toThrow(RevisionIntegrityError);
    const invalidMarker = { ...doc, revisionInfo: { projectId: "project", release: null } };
    expect(() => store.load(invalidMarker)).toThrow(RevisionIntegrityError);
    const dangling = structuredClone(doc);
    dangling.segments.push({ id: "x", a: "missing", b: "absent", len: "100", refs: "" });
    dangling.revisionInfo!.release!.checksum = createHash("sha256")
      .update(revisionChecksumPayload(dangling))
      .digest("hex");
    expect(() => store.load(dangling)).toThrow(RevisionIntegrityError);
  });

  it("reconstructs saved connector geometry and artwork with the library removed", async () => {
    const { components } = await readLibrarySource(
      fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
    );
    try {
      setLibraryComponents(components);
      const store = new Store();
      store.load(emptyDoc());
      const connector = connectorTypeChoices(store.doc).find(({ id }) => id === "delphi-15300027")!;
      store.edit((doc) => placeTypedConnector(doc, t, connector, { x: 0, y: 0 }, { x: 0, y: 0 }));
      const release = await prepareReleaseSnapshot(store.doc, "B", "Engineer", "en");
      const snapshot = release.doc.components?.find(({ id }) => id === connector.id);
      expect(snapshot?.artwork?.wireSide).toContain("<svg");
      setLibraryComponents([]);
      store.load(JSON.parse(release.text));
      expect(store.doc.connectorTypes?.find(({ id }) => id === connector.id)).toEqual(connector);
      expect(store.doc.components?.find(({ id }) => id === connector.id)).toEqual(snapshot);
      expect(JSON.parse(serializeDoc(store.doc))).toEqual(release.doc);
    } finally {
      setLibraryComponents(components);
    }
  });

  it("protects all editing and persistence paths and creates an independent next draft", async () => {
    const { doc } = await prepareReleaseSnapshot(drawing(sampleDoc(t)), "B", "Engineer", "en");
    const store = new Store();
    const persist = vi.fn();
    store.setPersister(persist);
    store.setTool("branch");
    store.load(doc);
    expect(store.tool).toBe("select");
    store.setTool("branch");
    expect(store.tool).toBe("select");
    const edit = vi.fn();
    expect(store.edit(edit)).toBe(false);
    store.beginLive();
    store.live(edit);
    expect(store.endLive()).toBe(false);
    store.cancelLive();
    expect(edit).not.toHaveBeenCalled();
    expect(store.undo()).toBe(false);
    expect(store.redo()).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    expect(Object.isFrozen(store.doc.nodes)).toBe(true);
    expect(() => draftFromRevision(store.doc, "B")).toThrow(RevisionIntegrityError);
    const draft = draftFromRevision(store.doc, "C");
    expect(draft.revisionInfo).toEqual({ projectId: doc.revisionInfo!.projectId, parentId: "B" });
    expect(draft.nodes).toEqual(doc.nodes);
    expect(draft.wires).toEqual(doc.wires);
    store.load(draft, { resetHistory: false });
    expect(store.readOnly).toBe(false);
    expect(store.canUndo).toBe(false);
    expect(
      store.edit((d) => {
        d.meta.title = "new draft";
      }),
    ).toBe(true);
    const next = await prepareReleaseSnapshot(store.doc, "C", "Engineer", "en");
    expect(next.doc.revisionInfo).toMatchObject({
      projectId: doc.revisionInfo!.projectId,
      parentId: "B",
      release: { id: "C" },
    });
    expect(doc.meta.title).not.toBe("new draft");
  });

  it("keeps successful publication lineage through existing undo and redo history", async () => {
    const store = new Store();
    store.load(drawing());
    store.edit((doc) => {
      doc.meta.title = "first";
    });
    store.edit((doc) => {
      doc.meta.title = "second";
      doc.meta.revision = "C";
    });
    store.undo();
    const position = store.historyPosition;
    const { doc } = await prepareReleaseSnapshot(store.doc, "B", "Engineer", "en");
    const projectId = doc.revisionInfo!.projectId;
    const persist = vi.fn();
    store.setPersister(persist);
    store.recordPublishedRevision(projectId, "B", "B");
    expect(store.doc.meta.revision).toBe("B");
    expect(store.historyPosition).toBe(position);
    expect(persist).toHaveBeenCalledOnce();
    expect(store.undo()).toBe(true);
    expect(store.doc.meta.title).toBe("");
    expect(store.doc.revisionInfo).toEqual({ projectId, parentId: "B" });
    expect(store.redo()).toBe(true);
    expect(store.doc.meta.title).toBe("first");
    expect(store.redo()).toBe(true);
    expect(store.doc.meta.title).toBe("second");
    expect(store.doc.meta.revision).toBe("C");
    expect(store.doc.revisionInfo).toEqual({ projectId, parentId: "B" });
  });
});

describe("revision comparison", () => {
  it("uses stable entity IDs, includes geometry and assignments, and skips mere list reorder", () => {
    const before = drawing({
      ...emptyDoc(),
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 100, y: 0 },
      ],
    });
    const after = structuredClone(before);
    after.nodes.reverse();
    expect(buildRevisionComparison(before, after, t).tables[0]?.rows).toEqual([]);
    after.nodes.find(({ id }) => id === "a")!.x = 20;
    after.nodes = after.nodes.filter(({ id }) => id !== "b");
    after.nodes.push({ id: "c", x: 50, y: 20, name: "", kind: "junction", style: "plug", refs: "" });
    after.production = {
      wireMaterials: { wire1: "material1" },
      heatShrinkLengths: { '["a","C1"]': { terminalMm: 10 } },
    };
    const rows = buildRevisionComparison(before, after, t).tables[0]!.rows;
    expect(rows).toContainEqual([
      "production.comparison.node",
      "a",
      "x",
      "production.comparison.changed",
      0,
      20,
    ]);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(["production.comparison.node", "b", "production.comparison.removed"]),
        expect.arrayContaining(["production.comparison.node", "c", "production.comparison.added"]),
        expect.arrayContaining([
          "production.comparison.wireMaterial",
          "wire1",
          "production.comparison.added",
          "material1",
        ]),
        expect.arrayContaining([
          "production.comparison.heatShrinkLength",
          '["a","C1"]',
          "production.comparison.added",
        ]),
      ]),
    );
  });
});
