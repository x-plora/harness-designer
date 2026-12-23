import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import type { DesktopProductionBridge } from "@/app/desktop";
import { emptyDoc } from "@/core/doc";
import {
  buildRevisionComparison,
  draftFromRevision,
  prepareReleaseSnapshot,
  verifyRevisionSnapshot,
} from "@/core/production-revision";
import type { ProductionReportSet } from "@/core/production-types";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";
import type { Translate } from "@/i18n";
import type { DrawingArchiveState } from "@/io/file";
import { productionReportPayload } from "@/io/production-export";
import { newRevisionDraft, openRevisions, publishRevision } from "@/ui/revisions";

const bridge = vi.hoisted(() => ({
  browse: vi.fn<DesktopProductionBridge["browse"]>(),
  publish: vi.fn<DesktopProductionBridge["publish"]>(),
  openRevision: vi.fn<DesktopProductionBridge["openRevision"]>(),
}));
vi.mock("@/app/desktop", () => ({ desktopBridge: { production: bridge } }));
vi.mock("@/ui/production", () => ({ openProductionReportPreview: vi.fn() }));
vi.mock("@/io/production-export", () => ({ productionReportPayload: vi.fn() }));

const t: Translate = (key, params) => `${key}${params ? ` ${JSON.stringify(params)}` : ""}`;
function reportData(doc: HarnessDoc): ProductionReportSet {
  return {
    title: doc.meta.title,
    partNumber: doc.meta.partNumber,
    revision: doc.meta.revision,
    status: doc.revisionInfo?.release ? "approved" : "draft",
    locale: "en",
    reports: [],
    issues: [],
  };
}

interface FixtureOptions {
  attached?: boolean;
  format?: "hdraw" | "json" | null;
  saveAsAttaches?: boolean;
  archive?: DrawingArchiveState;
}

function fixture(input: HarnessDoc = emptyDoc(), options: FixtureOptions = {}) {
  const store = new Store();
  store.load(input);
  const prompt = vi
    .fn<AppContext["dialogs"]["prompt"]>()
    .mockResolvedValueOnce("B")
    .mockResolvedValueOnce("Engineer");
  const confirm = vi.fn<AppContext["dialogs"]["confirm"]>().mockResolvedValue(true);
  const alert = vi.fn<AppContext["dialogs"]["alert"]>().mockResolvedValue(undefined);
  const error = vi.fn();
  const fileState = {
    attached: options.attached ?? true,
    format: options.format === undefined ? ("hdraw" as const) : options.format,
    name: "drawing.hdraw" as string | null,
    fileRevision: "rev-1" as string | null,
    revision: null as string | null,
    archive: options.archive,
  };
  const saveAs = vi.fn(() => {
    if (options.saveAsAttaches) {
      fileState.attached = true;
      fileState.format = "hdraw";
      fileState.name = "drawing.hdraw";
      fileState.fileRevision = "rev-saved";
    }
    return Promise.resolve();
  });
  const detach = vi.fn(() => {
    fileState.attached = false;
    fileState.format = null;
  });
  const setArchiveState = vi.fn((state: DrawingArchiveState | null) => {
    fileState.archive = state ?? undefined;
  });
  const archiveState = vi.fn(() => fileState.archive);
  const flush = vi.fn(() => Promise.resolve());
  const acceptPublishedRevision = vi.fn((revision: string) => {
    fileState.fileRevision = revision;
    return Promise.resolve(true);
  });
  const file = {
    get attached() {
      return fileState.attached;
    },
    get format() {
      return fileState.format;
    },
    get name() {
      return fileState.name;
    },
    get fileRevision() {
      return fileState.fileRevision;
    },
    get revision() {
      return fileState.revision;
    },
    saveAs,
    detach,
    flush,
    archiveState,
    setArchiveState,
    acceptPublishedRevision,
  };
  const app = {
    get doc() {
      return store.doc;
    },
    store,
    t,
    locale: "en",
    dialogs: { prompt, confirm, alert },
    toast: { error },
    file,
  } as unknown as AppContext;
  return {
    app,
    store,
    prompt,
    confirm,
    alert,
    error,
    detach,
    saveAs,
    flush,
    archiveState,
    setArchiveState,
    acceptPublishedRevision,
    fileState,
  };
}

const published = (overrides: Record<string, unknown> = {}) => ({
  ok: true as const,
  value: {
    revisionId: "B",
    checksum: "c".repeat(64),
    fileRevision: "rev-2",
    fileName: "drawing.hdraw",
    ...overrides,
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(productionReportPayload).mockImplementation(reportData);
  bridge.browse.mockResolvedValue({ ok: true, value: { entries: [] } });
  bridge.publish.mockResolvedValue(published());
});

describe("revision publication", () => {
  it("rejects all blocking report issues before prompting or writing", async () => {
    const { app, store, prompt, alert, saveAs } = fixture();
    vi.mocked(productionReportPayload).mockImplementation((doc) => ({
      ...reportData(doc),
      issues: [
        { code: "one", message: "First blocker", blocking: true },
        { code: "two", message: "Second blocker", blocking: true },
        { code: "note", message: "Just a note", blocking: false },
      ],
    }));
    await publishRevision(app);
    expect(prompt).not.toHaveBeenCalled();
    expect(saveAs).not.toHaveBeenCalled();
    expect(bridge.browse).not.toHaveBeenCalled();
    expect(bridge.publish).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith({
      title: t("revision.blocked"),
      body: "• First blocker\n• Second blocker",
      scrollable: true,
    });
    expect(store.doc.revisionInfo).toBeUndefined();
  });

  it("flushes, publishes the checked signed data into the linked archive and accepts the new file revision", async () => {
    const { app, store, alert, flush, acceptPublishedRevision, fileState } = fixture();
    await publishRevision(app);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(bridge.publish).toHaveBeenCalledTimes(1);
    const request = bridge.publish.mock.calls[0]![0];
    const snapshot = JSON.parse(request.snapshotText) as HarnessDoc;
    expect(() => verifyRevisionSnapshot(snapshot)).not.toThrow();
    expect("projectToken" in request).toBe(false);
    expect(request.expectedRevision).toBe("rev-1");
    expect(request.data.status).toBe("approved");
    expect(request.data.revision).toBe(snapshot.meta.revision);
    expect(store.readOnly).toBe(false);
    expect(store.doc.revisionInfo).toEqual({ projectId: snapshot.revisionInfo!.projectId, parentId: "B" });
    expect(store.doc.meta.revision).toBe("B");
    expect(acceptPublishedRevision).toHaveBeenCalledWith("rev-2");
    expect(fileState.fileRevision).toBe("rev-2");
    expect(alert).toHaveBeenCalledWith({
      title: t("revision.publish"),
      body: t("revision.published", { revision: "B", file: "drawing.hdraw" }),
    });
  });

  it("offers Save As .hdraw before publishing an unlinked drawing", async () => {
    const { app, confirm, saveAs, alert, prompt } = fixture(emptyDoc(), {
      attached: false,
      format: null,
      saveAsAttaches: true,
    });
    await publishRevision(app);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ body: t("revision.needHdraw"), confirmLabel: t("topbar.saveAs") }),
    );
    expect(saveAs).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(bridge.publish).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: "rev-saved" }));
    expect(alert).toHaveBeenCalledWith({
      title: t("revision.publish"),
      body: t("revision.published", { revision: "B", file: "drawing.hdraw" }),
    });
  });

  it("stops when Save As .hdraw is dismissed for a legacy JSON drawing", async () => {
    const { app, saveAs, prompt, error } = fixture(emptyDoc(), {
      attached: true,
      format: "json",
      saveAsAttaches: false,
    });
    await publishRevision(app);
    expect(saveAs).toHaveBeenCalledTimes(1);
    expect(prompt).not.toHaveBeenCalled();
    expect(bridge.browse).not.toHaveBeenCalled();
    expect(bridge.publish).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("displays project integrity errors in a scrollable report and stops publication", async () => {
    const { app, store, alert, confirm } = fixture();
    const original = store.snapshot();
    bridge.browse.mockResolvedValue({
      ok: true,
      value: { entries: [{ token: "broken", name: "Rev-A", text: "{}" }] },
    });
    await publishRevision(app);
    expect(alert).toHaveBeenCalledOnce();
    expect(alert.mock.calls[0]?.[0].title).toBe(t("revision.publish"));
    expect(alert.mock.calls[0]?.[0].body).toContain("revision.integrityError");
    expect(alert.mock.calls[0]?.[0].scrollable).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(bridge.publish).not.toHaveBeenCalled();
    expect(store.doc).toEqual(original);
  });

  it("records the visible release but reports a file-level warning as an error", async () => {
    const { app, store, alert, error } = fixture();
    bridge.publish.mockResolvedValue(published({ warning: "Cleanup failed" }));
    await publishRevision(app);
    expect(store.doc.revisionInfo?.parentId).toBe("B");
    expect(store.readOnly).toBe(false);
    expect(alert).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      t("revision.publishWarning", {
        revision: "B",
        file: "drawing.hdraw",
        reason: "Cleanup failed",
      }),
    );
  });

  it("reports the release error and preserves concurrent edits if the working source changed", async () => {
    const { app, store, alert, error } = fixture();
    bridge.publish.mockImplementation(() => {
      store.edit((doc) => {
        doc.meta.title = "Edited during publication";
      });
      return Promise.resolve(published({ warning: "Cleanup failed" }));
    });
    await publishRevision(app);
    expect(store.doc.revisionInfo).toBeUndefined();
    expect(store.doc.meta.title).toBe("Edited during publication");
    expect(alert).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      t("revision.publishWarningSourceChanged", {
        revision: "B",
        file: "drawing.hdraw",
        reason: "Cleanup failed",
      }),
    );
  });

  it("rejects a stale publication from an external file change without recording lineage", async () => {
    const { app, store, alert, error, acceptPublishedRevision } = fixture();
    const original = store.snapshot();
    bridge.publish.mockResolvedValue({
      ok: false,
      code: "stale",
      message: "The selected file changed.",
    });
    await publishRevision(app);
    expect(store.doc).toEqual(original);
    expect(acceptPublishedRevision).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(t("revision.publishStale"));
  });

  it("explains how to retry publication when the file has no saved revision yet", async () => {
    const { app, error, fileState } = fixture();
    fileState.fileRevision = null;
    await publishRevision(app);
    expect(error).toHaveBeenCalledWith(t("revision.fileRevisionMissing"));
    expect(bridge.publish).not.toHaveBeenCalled();
  });

  it("explains that the file changed before publication and how to retry", async () => {
    const { app, error, acceptPublishedRevision } = fixture();
    bridge.publish.mockResolvedValue({ ok: false, code: "stale", message: "The selected file changed." });
    await publishRevision(app);
    expect(error).toHaveBeenCalledWith(t("revision.publishStale"));
    expect(acceptPublishedRevision).not.toHaveBeenCalled();
  });

  it("uses the verified parent snapshot for the comparison included in the release", async () => {
    const { store: source } = fixture();
    const parent = await prepareReleaseSnapshot(source.doc, "A", "Engineer", "en");
    const { app, store } = fixture(draftFromRevision(parent.doc, "B"));
    store.edit((doc) => {
      doc.meta.title = "Updated title";
    });
    bridge.browse.mockResolvedValue({
      ok: true,
      value: { entries: [{ token: "parent", name: "Rev-A", text: parent.text }] },
    });
    await publishRevision(app);
    const request = bridge.publish.mock.calls[0]![0];
    const approved = JSON.parse(request.snapshotText) as HarnessDoc;
    expect(request.data.reports).toEqual([buildRevisionComparison(parent.doc, approved, t)]);
    expect(store.doc.revisionInfo?.parentId).toBe("B");
  });

  it("keeps the working file unchanged on a publication failure or missing prior release", async () => {
    const { app, store, error } = fixture();
    const original = store.snapshot();
    bridge.publish.mockResolvedValue({ ok: false, code: "exists", message: "File exists" });
    await publishRevision(app);
    expect(store.doc).toEqual(original);
    expect(error).toHaveBeenCalledWith(t("revision.operationFailed", { reason: "File exists" }));
    const parent = await prepareReleaseSnapshot(store.doc, "A", "Engineer", "en");
    const next = fixture(draftFromRevision(parent.doc, "B"));
    bridge.publish.mockClear();
    await publishRevision(next.app);
    expect(bridge.publish).not.toHaveBeenCalled();
    expect(next.error).toHaveBeenCalledWith(t("revision.parentMissing", { id: "A" }));
  });

  it("aborts publication if the working document changes while choosing the archive", async () => {
    const { app, store, error } = fixture();
    bridge.browse.mockImplementation(() => {
      store.edit((doc) => {
        doc.meta.title = "Edited before publication";
      });
      return Promise.resolve({ ok: true, value: { entries: [] } });
    });
    await publishRevision(app);
    expect(bridge.publish).not.toHaveBeenCalled();
    expect(store.doc.meta.title).toBe("Edited before publication");
    expect(store.doc.revisionInfo).toBeUndefined();
    expect(error).toHaveBeenCalledWith(t("revision.sourceStale"));
  });

  it("does not mark concurrent edits as the released document", async () => {
    const { app, store, alert } = fixture();
    bridge.publish.mockImplementation(() => {
      store.edit((doc) => {
        doc.meta.title = "Edited during publication";
      });
      return Promise.resolve(published());
    });
    await publishRevision(app);
    const snapshot = JSON.parse(bridge.publish.mock.calls[0]![0].snapshotText) as HarnessDoc;
    expect(snapshot.meta.title).not.toBe(store.doc.meta.title);
    expect(store.doc.revisionInfo).toBeUndefined();
    expect(alert).toHaveBeenCalledWith({
      title: t("revision.publish"),
      body: t("revision.sourceChanged", { revision: "B", file: "drawing.hdraw" }),
    });
  });
});

describe("revision browsing and draft creation", () => {
  it("offers Save As .hdraw before browsing an unsaved drawing", async () => {
    const { app, saveAs, alert, confirm } = fixture(emptyDoc(), {
      attached: false,
      format: null,
      saveAsAttaches: true,
    });
    await openRevisions(app);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ body: t("revision.needHdraw") }));
    expect(saveAs).toHaveBeenCalledTimes(1);
    expect(bridge.browse).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith({ title: t("revision.browse"), body: t("revision.empty") });
  });

  it("reports corrupt snapshots instead of offering to open them", async () => {
    const { app, alert } = fixture();
    bridge.browse.mockResolvedValue({
      ok: true,
      value: { entries: [{ token: "broken", name: "Rev-A", text: "{}" }] },
    });
    await openRevisions(app);
    expect(alert.mock.calls[0]?.[0].body).toContain("revision.integrityError");
    expect(alert.mock.calls[0]?.[0].scrollable).toBe(true);
    expect(bridge.openRevision).not.toHaveBeenCalled();
  });

  it("uses the concise empty message when the archive has no snapshots or errors", async () => {
    const { app, alert } = fixture();
    await openRevisions(app);
    expect(alert).toHaveBeenCalledWith({ title: t("revision.browse"), body: t("revision.empty") });
    expect(bridge.openRevision).not.toHaveBeenCalled();
  });

  it("detaches the approved source before loading an independent editable draft", async () => {
    const parent = await prepareReleaseSnapshot(fixture().store.doc, "A", "Engineer", "en");
    const { app, store, detach, saveAs } = fixture(parent.doc);
    const source = store.doc;
    detach.mockImplementation(() => expect(store.doc).toBe(source));
    await newRevisionDraft(app);
    expect(detach).toHaveBeenCalledTimes(1);
    expect(saveAs).toHaveBeenCalledTimes(1);
    expect(store.readOnly).toBe(false);
    expect(store.doc.revisionInfo).toEqual({ projectId: source.revisionInfo!.projectId, parentId: "A" });
    expect(store.doc.meta.revision).toBe("B");
    expect(source.meta.revision).toBe("A");
    expect(() => verifyRevisionSnapshot(source)).not.toThrow();
  });

  it("carries the revision archive history through detach into the new Save As", async () => {
    const parent = await prepareReleaseSnapshot(fixture().store.doc, "A", "Engineer", "en");
    const archive: DrawingArchiveState = {
      revisions: [
        {
          id: "A",
          path: "revisions/Rev-A.json",
          sha256: "a".repeat(64),
          checksum: parent.doc.revisionInfo!.release!.checksum,
          text: parent.text,
          bytes: new TextEncoder().encode(parent.text),
        },
      ],
      assets: {},
    };
    const { app, detach, setArchiveState, saveAs, archiveState, fileState } = fixture(parent.doc, {
      archive,
      attached: true,
    });
    await newRevisionDraft(app);
    expect(archiveState).toHaveBeenCalledTimes(1);
    expect(detach).toHaveBeenCalledTimes(1);
    expect(setArchiveState).toHaveBeenCalledWith(archive);
    expect(detach.mock.invocationCallOrder[0]!).toBeLessThan(setArchiveState.mock.invocationCallOrder[0]!);
    expect(saveAs).toHaveBeenCalledTimes(1);
    expect(fileState.archive).toBe(archive);
  });
});
