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

function fixture(input: HarnessDoc = emptyDoc()) {
  const store = new Store();
  store.load(input);
  const prompt = vi
    .fn<AppContext["dialogs"]["prompt"]>()
    .mockResolvedValueOnce("B")
    .mockResolvedValueOnce("Engineer");
  const confirm = vi.fn<AppContext["dialogs"]["confirm"]>().mockResolvedValue(true);
  const alert = vi.fn<AppContext["dialogs"]["alert"]>().mockResolvedValue(undefined);
  const error = vi.fn();
  const detach = vi.fn();
  const saveAs = vi.fn().mockResolvedValue(undefined);
  const app = {
    get doc() {
      return store.doc;
    },
    store,
    t,
    locale: "en",
    dialogs: { prompt, confirm, alert },
    toast: { error },
    file: { detach, saveAs },
  } as unknown as AppContext;
  return { app, store, prompt, confirm, alert, error, detach, saveAs };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(productionReportPayload).mockImplementation(reportData);
  bridge.browse.mockResolvedValue({ ok: true, value: { projectToken: "project-folder", entries: [] } });
  bridge.publish.mockResolvedValue({ ok: true, value: { directory: "released" } });
});

describe("revision publication", () => {
  it("rejects all blocking report issues before prompting or writing", async () => {
    const { app, store, prompt, alert } = fixture();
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
    expect(bridge.browse).not.toHaveBeenCalled();
    expect(bridge.publish).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith({
      title: t("revision.blocked"),
      body: "• First blocker\n• Second blocker",
      scrollable: true,
    });
    expect(store.doc.revisionInfo).toBeUndefined();
  });

  it("publishes the checked signed data and advances the working lineage only on success", async () => {
    const { app, store, alert } = fixture();
    await publishRevision(app);
    expect(bridge.publish).toHaveBeenCalledTimes(1);
    const request = bridge.publish.mock.calls[0]![0];
    const snapshot = JSON.parse(request.snapshotText) as HarnessDoc;
    expect(() => verifyRevisionSnapshot(snapshot)).not.toThrow();
    expect(request.projectToken).toBe("project-folder");
    expect(request.data.status).toBe("approved");
    expect(request.data.revision).toBe(snapshot.meta.revision);
    expect(store.readOnly).toBe(false);
    expect(store.doc.revisionInfo).toEqual({ projectId: snapshot.revisionInfo!.projectId, parentId: "B" });
    expect(store.doc.meta.revision).toBe("B");
    expect(alert).toHaveBeenCalledWith({
      title: t("revision.publish"),
      body: t("revision.published", { path: "released" }),
    });
  });

  it("displays project integrity errors in a scrollable report and stops publication", async () => {
    const { app, store, alert, confirm } = fixture();
    const original = store.snapshot();
    bridge.browse.mockResolvedValue({
      ok: true,
      value: { projectToken: "project-folder", entries: [{ token: "broken", name: "Rev-A", text: "{}" }] },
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

  it("records the visible release but reports a cleanup failure as an error", async () => {
    const { app, store, alert, error } = fixture();
    bridge.publish.mockResolvedValue({
      ok: true,
      value: { directory: "released", warning: "Cleanup failed" },
    });
    await publishRevision(app);
    expect(store.doc.revisionInfo?.parentId).toBe("B");
    expect(store.readOnly).toBe(false);
    expect(alert).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      t("revision.publishWarning", { path: "released", reason: "Cleanup failed" }),
    );
  });

  it("reports the release error and preserves concurrent edits if the working source changed", async () => {
    const { app, store, alert, error } = fixture();
    bridge.publish.mockImplementation(() => {
      store.edit((doc) => {
        doc.meta.title = "Edited during publication";
      });
      return Promise.resolve({ ok: true, value: { directory: "released", warning: "Cleanup failed" } });
    });
    await publishRevision(app);
    expect(store.doc.revisionInfo).toBeUndefined();
    expect(store.doc.meta.title).toBe("Edited during publication");
    expect(alert).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      t("revision.publishWarningSourceChanged", { path: "released", reason: "Cleanup failed" }),
    );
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
      value: {
        projectToken: "project-folder",
        entries: [{ token: "parent", name: "Rev-A", text: parent.text }],
      },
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

  it("aborts publication if the working document changes while choosing the project", async () => {
    const { app, store, error } = fixture();
    bridge.browse.mockImplementation(() => {
      store.edit((doc) => {
        doc.meta.title = "Edited before publication";
      });
      return Promise.resolve({ ok: true, value: { projectToken: "project-folder", entries: [] } });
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
      return Promise.resolve({ ok: true, value: { directory: "released" } });
    });
    await publishRevision(app);
    const snapshot = JSON.parse(bridge.publish.mock.calls[0]![0].snapshotText) as HarnessDoc;
    expect(snapshot.meta.title).not.toBe(store.doc.meta.title);
    expect(store.doc.revisionInfo).toBeUndefined();
    expect(alert).toHaveBeenCalledWith({
      title: t("revision.publish"),
      body: t("revision.sourceChanged", { path: "released" }),
    });
  });
});

describe("revision browsing and draft creation", () => {
  it("reports corrupt snapshots instead of offering to open them", async () => {
    const { app, alert } = fixture();
    bridge.browse.mockResolvedValue({
      ok: true,
      value: { projectToken: "project-folder", entries: [{ token: "broken", name: "Rev-A", text: "{}" }] },
    });
    await openRevisions(app);
    expect(alert.mock.calls[0]?.[0].body).toContain("revision.integrityError");
    expect(alert.mock.calls[0]?.[0].scrollable).toBe(true);
    expect(bridge.openRevision).not.toHaveBeenCalled();
  });

  it("uses the concise empty message when the project has no snapshots or errors", async () => {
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
});
