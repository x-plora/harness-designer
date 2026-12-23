import type { AppContext } from "@/app/context";
import { desktopBridge } from "@/app/desktop";
import {
  buildRevisionComparison,
  draftFromRevision,
  loadRevisionSnapshot,
  prepareReleaseSnapshot,
} from "@/core/production-revision";
import type { ProductionReportSet, RevisionRelease } from "@/core/production-types";
import type { HarnessDoc } from "@/core/types";
import type { Translate } from "@/i18n";
import { productionReportPayload } from "@/io/production-export";
import { validRevisionId } from "../../shared/revision-checksum.mjs";
import { openDialog } from "./dialogs";
import { createButton, createSelect, getSelectValue, replaceSelectOptions } from "./form-controls";
import { openProductionReportPreview } from "./production";

interface RevisionEntry {
  token: string;
  name: string;
  text: string;
}

interface BrowsedRevision {
  token: string;
  doc: HarnessDoc;
  projectId: string;
  release: RevisionRelease;
}

interface RevisionListing {
  revisions: BrowsedRevision[];
  errors: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Read the signed document before using any metadata in the list or comparison. */
function revisionListing(
  entries: RevisionEntry[],
  projectId: string | undefined,
  t: Translate,
): RevisionListing {
  const revisions: BrowsedRevision[] = [];
  const errors: string[] = [];
  for (const entry of entries) {
    try {
      const doc = loadRevisionSnapshot(JSON.parse(entry.text));
      const info = doc.revisionInfo!;
      if (projectId !== undefined && info.projectId !== projectId) {
        errors.push(t("revision.wrongProject", { name: entry.name }));
      } else {
        revisions.push({ token: entry.token, doc, projectId: info.projectId, release: info.release! });
      }
    } catch (error) {
      errors.push(t("revision.integrityError", { name: entry.name, reason: errorMessage(error) }));
    }
  }
  revisions.sort((a, b) => b.release.approvedAt.localeCompare(a.release.approvedAt));
  return { revisions, errors };
}

function reportError(app: AppContext, error: unknown): void {
  app.toast.error(app.t("revision.operationFailed", { reason: errorMessage(error) }));
}

async function askRevision(
  app: AppContext,
  title: string,
  value: string,
  previous?: string,
): Promise<string | null> {
  const answer = await app.dialogs.prompt({ title, label: app.t("revision.number"), value });
  if (answer === null) return null;
  const revision = answer.trim();
  if (!validRevisionId(revision) || revision === previous) {
    app.toast.error(app.t("revision.numberInvalid"));
    return null;
  }
  return revision;
}

async function checkBlockers(app: AppContext, data: ProductionReportSet): Promise<boolean> {
  const blockers = data.issues.filter((issue) => issue.blocking);
  if (!blockers.length) return true;
  await app.dialogs.alert({
    title: app.t("revision.blocked"),
    body: blockers.map(({ message }) => `• ${message}`).join("\n"),
    scrollable: true,
  });
  return false;
}

/** Revisions live in the linked `.hdraw`; offer Save As before any archive operation. */
async function ensureHdraw(app: AppContext, title: string): Promise<boolean> {
  if (app.file.attached && app.file.format === "hdraw") return true;
  const confirmed = await app.dialogs.confirm({
    title,
    body: app.t("revision.needHdraw"),
    confirmLabel: app.t("topbar.saveAs"),
    cancelLabel: app.t("dialog.cancel"),
  });
  if (!confirmed) return false;
  await app.file.saveAs();
  return app.file.attached === true && app.file.format === "hdraw";
}

/** Approve one immutable, fully checked snapshot. The editor keeps its working copy. */
export async function publishRevision(app: AppContext): Promise<void> {
  const bridge = desktopBridge?.production;
  if (!bridge) {
    app.toast.error(app.t("revision.desktopOnly"));
    return;
  }
  if (app.store.readOnly) return;
  const source = app.doc;
  const original = JSON.stringify(source);
  const working = app.store.snapshot();
  const unchanged = (): boolean => app.doc === source && JSON.stringify(app.doc) === original;
  const { t } = app;
  const title = t("revision.publish");
  try {
    if (!(await checkBlockers(app, productionReportPayload(working, t, app.locale)))) return;
    if (!(await ensureHdraw(app, title))) return;
    const revision = await askRevision(app, title, working.meta.revision, working.revisionInfo?.parentId);
    if (revision === null) return;
    const answer = await app.dialogs.prompt({
      title,
      label: t("revision.author"),
      value: working.meta.drawnBy,
    });
    if (answer === null) return;
    const author = answer.trim();
    if (!author) {
      app.toast.error(t("revision.authorRequired"));
      return;
    }
    const project = await bridge.browse(working.revisionInfo?.projectId);
    if (!project.ok) throw new Error(project.message);
    if (!project.value) return;
    const listing = revisionListing(project.value.entries, working.revisionInfo?.projectId, t);
    if (listing.errors.length) {
      await app.dialogs.alert({ title, body: listing.errors.join("\n"), scrollable: true });
      return;
    }
    const parentId = working.revisionInfo?.parentId;
    const parent = listing.revisions.find((entry) => entry.release.id === parentId);
    if (parentId && !parent) {
      app.toast.error(t("revision.parentMissing", { id: parentId }));
      return;
    }
    if (
      !(await app.dialogs.confirm({
        title,
        body: t("revision.confirmPublish", { revision }),
        confirmLabel: title,
      }))
    )
      return;
    const locale = app.locale;
    const snapshot = await prepareReleaseSnapshot(working, revision, author, locale);
    // Reconstruct only the adapter for the exact saved connector component projections.
    const approved = loadRevisionSnapshot(snapshot.doc);
    const data = productionReportPayload(approved, t, locale);
    if (!(await checkBlockers(app, data))) return;
    if (parent) data.reports.push(buildRevisionComparison(parent.doc, approved, t));
    if (!unchanged()) {
      app.toast.error(t("revision.sourceStale"));
      return;
    }
    await app.file.flush?.();
    if (!unchanged()) {
      app.toast.error(t("revision.sourceStale"));
      return;
    }
    const expectedRevision = app.file.fileRevision;
    if (!expectedRevision) {
      app.toast.error(t("revision.fileRevisionMissing"));
      return;
    }
    const result = await bridge.publish({
      snapshotText: snapshot.text,
      data,
      expectedRevision,
    });
    if (!result.ok) {
      if (result.code === "stale") {
        app.toast.error(t("revision.publishStale"));
        return;
      }
      throw new Error(result.message);
    }
    if (!result.value) return;
    const { fileRevision, fileName, warning } = result.value;
    const sourceUnchanged = unchanged();
    await app.file.acceptPublishedRevision?.(fileRevision);
    if (sourceUnchanged) {
      const info = snapshot.doc.revisionInfo!;
      app.store.recordPublishedRevision(info.projectId, info.release!.id, revision);
    }
    const file = fileName ?? app.file.name ?? "";
    if (warning !== undefined) {
      app.toast.error(
        t(sourceUnchanged ? "revision.publishWarning" : "revision.publishWarningSourceChanged", {
          revision,
          file,
          reason: warning,
        }),
      );
    } else {
      await app.dialogs.alert({
        title,
        body: t(sourceUnchanged ? "revision.published" : "revision.sourceChanged", { revision, file }),
      });
    }
  } catch (error) {
    reportError(app, error);
  }
}

/** Continue editing an approved drawing in an independent, writable document. */
export async function newRevisionDraft(app: AppContext): Promise<void> {
  if (!app.store.readOnly) return;
  const source = app.doc;
  const title = app.t("revision.newDraft");
  try {
    const revision = await askRevision(app, title, "", source.revisionInfo?.release?.id);
    if (revision === null || app.doc !== source) return;
    const draft = draftFromRevision(source, revision);
    const archive = app.file.archiveState?.();
    app.file.detach();
    app.file.setArchiveState?.(archive ?? null);
    app.store.load(draft, { reason: "new-revision" });
    if (
      await app.dialogs.confirm({
        title,
        body: app.t("revision.draftSave"),
        confirmLabel: app.t("topbar.saveAs"),
      })
    ) {
      await app.file.saveAs();
    }
  } catch (error) {
    reportError(app, error);
  }
}

type BrowserAction = { open: string } | { before: HarnessDoc; after: HarnessDoc };

function revisionLabel(entry: BrowsedRevision): string {
  return `${entry.release.id} · ${entry.doc.meta.partNumber || entry.doc.meta.title} · ${entry.release.author}`;
}

function appendWarnings(body: HTMLElement, errors: string[]): void {
  if (!errors.length) return;
  const doc = body.ownerDocument;
  const warning = doc.createElement("ul");
  warning.className = "revisions__warnings";
  for (const error of errors) {
    const item = doc.createElement("li");
    item.textContent = error;
    warning.append(item);
  }
  body.append(warning);
}

function selectRevisions(
  app: AppContext,
  listing: RevisionListing,
  current: HarnessDoc,
): Promise<BrowserAction | null> {
  const { t } = app;
  const { revisions, errors } = listing;
  const choices = revisions.map((entry, index) => ({ value: String(index), label: revisionLabel(entry) }));
  const matchingParent = revisions.findIndex((entry) => entry.release.id === current.revisionInfo?.parentId);
  let from: ReturnType<typeof createSelect>;
  let to: ReturnType<typeof createSelect>;
  const sourceEntry = (): BrowsedRevision | undefined => revisions[Number(getSelectValue(from))];
  const targetDoc = (): HarnessDoc | undefined => {
    const value = getSelectValue(to);
    return value === "current" ? current : value ? revisions[Number(value)]?.doc : undefined;
  };
  const updateTargets = (): void => {
    const source = sourceEntry();
    if (!source) return;
    const options = choices.filter(({ value }) => {
      const candidate = revisions[Number(value)];
      return candidate !== source && candidate?.projectId === source.projectId;
    });
    if (!current.revisionInfo?.projectId || current.revisionInfo.projectId === source.projectId) {
      options.unshift({ value: "current", label: `${t("revision.current")} · ${current.meta.revision}` });
    }
    const selected = getSelectValue(to);
    const next = options.some(({ value }) => value === selected) ? selected : (options[0]?.value ?? "");
    replaceSelectOptions(to, options, next);
    to.disabled = !options.length;
  };
  let openToken: string | undefined;
  return openDialog<BrowserAction | null>({
    title: t("revision.browse"),
    width: 760,
    height: 600,
    confirmLabel: t("revision.compare"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => !!openToken || (!!sourceEntry() && !!targetDoc()),
    fillBody(body, submit) {
      const doc = body.ownerDocument;
      from = createSelect(choices, String(Math.max(0, matchingParent)), { label: t("revision.from") }, doc);
      to = createSelect([], "", { label: t("revision.to") }, doc);
      updateTargets();
      from.addEventListener("input", updateTargets);
      from.addEventListener("change", updateTargets);
      body.classList.add("revisions-browser");
      appendWarnings(body, errors);
      const tableWrap = doc.createElement("div");
      tableWrap.className = "revisions__list";
      const table = doc.createElement("table");
      table.className = "dialog__compare";
      const headings = table.createTHead().insertRow();
      for (const label of [t("revision.number"), t("revision.author"), t("meta.date"), ""]) {
        const th = doc.createElement("th");
        th.scope = "col";
        th.textContent = label;
        headings.append(th);
      }
      const rows = table.createTBody();
      for (const entry of revisions) {
        const row = rows.insertRow();
        row.insertCell().textContent = entry.release.id;
        row.insertCell().textContent = entry.release.author;
        row.insertCell().textContent = new Date(entry.release.approvedAt).toLocaleString(app.locale);
        const open = createButton(t("revision.open"), { variant: "neutral", appearance: "outlined" }, doc);
        open.setAttribute("aria-label", `${t("revision.open")} ${revisionLabel(entry)}`);
        open.addEventListener("click", () => {
          openToken = entry.token;
          submit();
        });
        row.insertCell().append(open);
      }
      tableWrap.append(table);
      const selectors = doc.createElement("div");
      selectors.className = "revisions__selectors";
      selectors.append(from, to);
      body.append(tableWrap, selectors);
      return from;
    },
    confirmValue: () =>
      openToken ? { open: openToken } : { before: sourceEntry()!.doc, after: targetDoc()! },
    cancelValue: () => null,
  });
}

/** Browse a project folder, check snapshots and choose a trusted revision or a real comparison. */
export async function openRevisions(app: AppContext): Promise<void> {
  const bridge = desktopBridge?.production;
  if (!bridge) {
    app.toast.error(app.t("revision.desktopOnly"));
    return;
  }
  try {
    if (!(await ensureHdraw(app, app.t("revision.browse")))) return;
    const current = app.store.snapshot();
    const result = await bridge.browse(current.revisionInfo?.projectId);
    if (!result.ok) throw new Error(result.message);
    if (!result.value) return;
    const listing = revisionListing(result.value.entries, current.revisionInfo?.projectId, app.t);
    if (!listing.revisions.length) {
      await app.dialogs.alert({
        title: app.t("revision.browse"),
        body: [...listing.errors, app.t("revision.empty")].join("\n"),
        ...(listing.errors.length > 0 && { scrollable: true }),
      });
      return;
    }
    const action = await selectRevisions(app, listing, current);
    if (!action) return;
    if ("open" in action) {
      const opened = await bridge.openRevision(action.open);
      if (!opened.ok) {
        if (opened.code === "stale") {
          app.toast.error(app.t("revision.fileStale"));
          return;
        }
        throw new Error(opened.code === "too-large" ? app.t("file.error.tooLarge") : opened.message);
      }
      return;
    }
    const { before, after } = action;
    const comparison = buildRevisionComparison(before, after, app.t);
    const data: ProductionReportSet = {
      title: after.meta.title,
      partNumber: after.meta.partNumber,
      revision: after.meta.revision,
      locale: app.locale,
      status: after.revisionInfo?.release ? "approved" : "draft",
      reports: [comparison],
      issues: comparison.issues,
    };
    await openProductionReportPreview(app, data);
  } catch (error) {
    reportError(app, error);
  }
}
