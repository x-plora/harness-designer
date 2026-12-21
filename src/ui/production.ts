import type { AppContext } from "@/app/context";
import { desktopBridge } from "@/app/desktop";
import type {
  ProductionIssue,
  ProductionReport,
  ProductionReportId,
  ProductionReportSet,
  ProductionTable,
} from "@/core/production-types";
import { exportProductionReport, productionReportPayload } from "@/io/production-export";
import type { ProductionExportFormat } from "@/io/production-export";
import type { Translate } from "@/i18n";
import { artworkUrl } from "@/render/component-artwork";
import { projectProductionRows } from "../../shared/production-table.mjs";
import { openDialog } from "./dialogs";
import {
  createButton,
  createInput,
  createSelect,
  getSelectValue,
  replaceSelectOptions,
  textValue,
} from "./form-controls";
import { openProductionSettings } from "./production-settings";
import "@/styles/production.css";

function paragraph(ownerDocument: Document, content: string, className = ""): HTMLParagraphElement {
  const element = ownerDocument.createElement("p");
  element.textContent = content;
  element.className = className;
  return element;
}

function issueSummary(
  ownerDocument: Document,
  t: Translate,
  title: string,
  issues: readonly ProductionIssue[],
): HTMLElement {
  if (!issues.length) {
    return paragraph(
      ownerDocument,
      `${title} · ${t("production.preview.complete")}`,
      "production-preview__issues",
    );
  }
  const details = ownerDocument.createElement("details");
  details.className = "production-preview__issues";
  const summary = ownerDocument.createElement("summary");
  const blocking = issues.filter((issue) => issue.blocking).length;
  const status = blocking
    ? t("production.preview.incomplete", { count: blocking })
    : t("production.preview.complete");
  summary.textContent = `${title} (${issues.length}) · ${status}`;
  details.append(summary);
  const list = ownerDocument.createElement("ul");
  list.setAttribute("aria-label", title);
  for (const issue of issues) {
    const item = ownerDocument.createElement("li");
    item.textContent =
      issue.ref && !issue.message.includes(issue.ref) ? `${issue.message} (${issue.ref})` : issue.message;
    if (issue.blocking) item.className = "production-preview__blocking";
    list.append(item);
  }
  details.append(list);
  return details;
}

/** Render the supplied SVG only as an image. Document values never become
 * elements or executable markup in the editor. */
function svgImage(ownerDocument: Document, source: string, description: string): HTMLImageElement {
  const image = ownerDocument.createElement("img");
  image.src = artworkUrl(source);
  image.alt = description;
  image.className = "production-preview__image";
  image.draggable = false;
  return image;
}

export function tablePreview(
  table: ProductionTable,
  query: string,
  t: Translate,
  locale: string,
  ownerDocument = document,
): HTMLElement {
  const region = ownerDocument.createElement("div");
  region.className = "production-preview__table-scroll";
  region.tabIndex = 0;
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", table.title);

  const lower = (value: string): string => {
    try {
      return value.toLocaleLowerCase(locale);
    } catch {
      return value.toLowerCase();
    }
  };
  const search = lower(query.trim());
  const rowIndices = table.rows.flatMap((row, index) =>
    !search || row.some((value) => lower(String(value ?? "")).includes(search)) ? [index] : [],
  );
  const rows = projectProductionRows(table, rowIndices);
  const element = ownerDocument.createElement("table");
  const thead = element.createTHead();
  const header = thead.insertRow();
  for (const column of table.columns) {
    const cell = ownerDocument.createElement("th");
    cell.scope = "col";
    cell.textContent = column.label;
    header.append(cell);
  }
  const tbody = element.createTBody();
  for (const row of rows) {
    const line = tbody.insertRow();
    for (const { column, value, rowSpan } of row.cells) {
      const cell = line.insertCell();
      const code = String(value ?? "");
      const bands = table.columns[column]?.id === "color" ? table.colorSwatches?.[row.rowIndex] : null;
      if (
        code.trim() &&
        Array.isArray(bands) &&
        bands.length > 0 &&
        bands.length <= 4 &&
        bands.every((band) => typeof band === "string" && /^#[0-9a-f]{6}$/i.test(band))
      ) {
        const swatch = ownerDocument.createElement("span");
        swatch.className = "swatch production-preview__swatch";
        swatch.setAttribute("aria-hidden", "true");
        for (const band of bands) {
          const strip = ownerDocument.createElement("span");
          strip.style.backgroundColor = band;
          swatch.append(strip);
        }
        const label = ownerDocument.createElement("span");
        label.textContent = code;
        cell.append(swatch, label);
      } else cell.textContent = code;
      if (rowSpan > 1) cell.rowSpan = rowSpan;
    }
  }
  if (!rows.length) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = Math.max(1, table.columns.length);
    cell.textContent = t(table.rows.length ? "production.preview.noMatches" : "production.preview.noRows");
  }
  region.append(element);
  return region;
}

function labelPreview(ownerDocument: Document, report: ProductionReport, t: Translate): HTMLElement | null {
  if (report.id !== "marking") return null;
  const region = ownerDocument.createElement("section");
  region.className = "production-preview__labels";
  const pages = report.labelPages ?? [];
  if (!pages.length) {
    region.append(paragraph(ownerDocument, t("production.export.noLabelPages"), "muted"));
    return region;
  }
  let page = 0;
  const toolbar = ownerDocument.createElement("div");
  toolbar.className = "production-preview__page-toolbar";
  const previous = createButton(t("production.preview.previousPage"), {}, ownerDocument);
  const next = createButton(t("production.preview.nextPage"), {}, ownerDocument);
  const caption = ownerDocument.createElement("span");
  caption.setAttribute("role", "status");
  toolbar.append(previous, caption, next);
  const paper = ownerDocument.createElement("div");
  paper.className = "production-preview__paper";
  paper.tabIndex = 0;
  paper.setAttribute("role", "region");
  const update = (): void => {
    const labelPage = pages[page]!;
    caption.textContent = `${t("production.preview.page", {
      page: page + 1,
      total: pages.length,
    })} · ${labelPage.widthMm} × ${labelPage.heightMm} mm`;
    const image = svgImage(
      ownerDocument,
      labelPage.svg,
      t("production.preview.labelImage", { page: page + 1 }),
    );
    paper.setAttribute("aria-label", image.alt);
    paper.replaceChildren(image);
    paper.scrollTop = 0;
    previous.disabled = page === 0;
    next.disabled = page === pages.length - 1;
  };
  previous.addEventListener("click", () => {
    if (page > 0) {
      page--;
      update();
    }
  });
  next.addEventListener("click", () => {
    if (page + 1 < pages.length) {
      page++;
      update();
    }
  });
  region.append(toolbar, paper);
  update();
  return region;
}

interface PreviewState {
  reportId?: ProductionReportId;
  tableId?: string;
}

/** Settings is an accepted dialog action so the modal closes before opening
 * the form. Reopening then uses a freshly calculated report set. */
async function preview(
  app: AppContext,
  data: ProductionReportSet,
  state: PreviewState,
  settingsAvailable: boolean,
): Promise<boolean> {
  const { t } = app;
  let settingsRequested = false;
  return openDialog<boolean>({
    title:
      data.reports.length === 1 && data.reports[0]?.id === "comparison"
        ? data.reports[0].title
        : t("production.title"),
    width: 1180,
    height: 800,
    confirmLabel: t("dialog.ok"),
    confirmValue: () => settingsRequested,
    cancelValue: () => false,
    fillBody: (body, submit) => {
      const ownerDocument = body.ownerDocument;
      body.classList.add("production-preview");
      const meta = ownerDocument.createElement("div");
      meta.className = "production-preview__meta";
      const heading = ownerDocument.createElement("strong");
      heading.textContent = [data.title, data.partNumber, data.revision].filter(Boolean).join(" · ");
      const status = ownerDocument.createElement("span");
      status.className = `production-preview__status production-preview__status--${data.status}`;
      status.textContent = t(`production.status.${data.status}`);
      meta.append(heading, status);
      body.append(meta, issueSummary(ownerDocument, t, t("production.preview.allIssues"), data.issues));

      const reportChoices = data.reports.map((report) => ({ value: report.id, label: report.title }));
      const selectedReport = data.reports.find((report) => report.id === state.reportId) ?? data.reports[0];
      state.reportId = selectedReport?.id;
      const reportControl = createSelect(reportChoices, state.reportId, {
        label: t("production.preview.report"),
      });
      const tableControl = createSelect([], "", { label: t("production.preview.table") });
      const searchControl = createInput({
        label: t("production.preview.search"),
        type: "search",
        withClear: true,
      });
      searchControl.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
        }
      });
      const selectors = ownerDocument.createElement("div");
      selectors.className = "production-preview__selectors";
      selectors.append(reportControl, tableControl, searchControl);
      body.append(selectors);

      const reportIssues = ownerDocument.createElement("div");
      const graphicArea = ownerDocument.createElement("div");
      const tableArea = ownerDocument.createElement("div");
      const labelArea = ownerDocument.createElement("div");
      const content = ownerDocument.createElement("div");
      content.className = "production-preview__content";
      content.append(reportIssues, graphicArea, tableArea, labelArea);

      const actions = ownerDocument.createElement("div");
      actions.className = "production-preview__actions";
      const scope = createSelect([], "", { label: t("production.export.scope") });
      const exportButtons = (["pdf", "xlsx", "csv", "svg"] as const).map((format) => ({
        format,
        control: createButton(t(`production.export.${format}`)),
      }));
      const desktopAvailable = desktopBridge?.production !== undefined;
      const settings = createButton(t("production.settings"), { variant: "brand" });
      settings.hidden = !settingsAvailable;
      settings.disabled = app.store.readOnly;
      settings.addEventListener("click", () => {
        if (app.store.readOnly || !settingsAvailable) return;
        settingsRequested = true;
        submit();
      });
      const buttonGroup = ownerDocument.createElement("div");
      buttonGroup.className = "production-preview__export-buttons";
      buttonGroup.append(...exportButtons.map(({ control }) => control), settings);
      actions.append(scope, buttonGroup);
      body.append(actions);
      if (!desktopAvailable)
        body.append(paragraph(ownerDocument, t("production.export.desktopRequired"), "muted"));
      body.append(content);

      const activeReport = (): ProductionReport | undefined =>
        data.reports.find((report) => report.id === state.reportId);
      const activeTable = (): ProductionTable | undefined =>
        activeReport()?.tables.find((table) => table.id === state.tableId);
      let exporting = false;
      const allReportsScope = "all";
      const updateExportButtons = (): void => {
        const report = activeReport();
        for (const { format, control } of exportButtons) {
          control.hidden = format === "svg" && report?.id !== "marking";
          control.disabled =
            !desktopAvailable ||
            exporting ||
            !report ||
            (format === "svg" && (!report.labelPages?.length || getSelectValue(scope) === allReportsScope));
        }
        settings.disabled = app.store.readOnly || exporting;
      };
      const runExport = async (format: ProductionExportFormat): Promise<void> => {
        if (exporting) return;
        const report = activeReport();
        if (!report) return;
        exporting = true;
        updateExportButtons();
        try {
          const reportId = getSelectValue(scope) === allReportsScope ? undefined : report.id;
          await exportProductionReport(app, data, format, reportId);
        } finally {
          exporting = false;
          updateExportButtons();
        }
      };
      scope.addEventListener("change", updateExportButtons);
      for (const { format, control } of exportButtons) {
        control.addEventListener("click", () => void runExport(format));
      }

      const updateRows = (): void => {
        const table = activeTable();
        tableArea.replaceChildren(
          table
            ? tablePreview(table, textValue(searchControl), t, data.locale, ownerDocument)
            : paragraph(ownerDocument, t("production.preview.noTables"), "muted"),
        );
      };
      const updateTable = (): void => {
        const table = activeTable();
        graphicArea.replaceChildren();
        if (table?.graphicSvg) {
          graphicArea.append(
            svgImage(
              ownerDocument,
              table.graphicSvg,
              t("production.preview.connectorImage", { name: table.title }),
            ),
          );
        }
        searchControl.disabled = !table;
        updateRows();
      };
      const updateReport = (): void => {
        const report = activeReport();
        state.tableId =
          report?.tables.find((table) => table.id === state.tableId)?.id ?? report?.tables[0]?.id;
        replaceSelectOptions(
          tableControl,
          (report?.tables ?? []).map((table) => ({ value: table.id, label: table.title })),
          state.tableId ?? "",
        );
        tableControl.disabled = !report?.tables.length;
        reportIssues.replaceChildren();
        labelArea.replaceChildren();
        if (report) {
          reportIssues.append(issueSummary(ownerDocument, t, t("production.preview.issues"), report.issues));
          const labels = labelPreview(ownerDocument, report, t);
          if (labels) labelArea.append(labels);
        }
        const choices: { value: string; label: string }[] = report
          ? [{ value: report.id, label: report.title }]
          : [];
        if (data.reports.length > 1)
          choices.push({ value: allReportsScope, label: t("production.export.all") });
        const scopeValue = getSelectValue(scope) === allReportsScope ? allReportsScope : report?.id;
        replaceSelectOptions(scope, choices, scopeValue);
        updateTable();
        updateExportButtons();
      };
      reportControl.addEventListener("change", () => {
        state.reportId = data.reports.find((report) => report.id === getSelectValue(reportControl))?.id;
        state.tableId = undefined;
        searchControl.value = "";
        updateReport();
      });
      tableControl.addEventListener("change", () => {
        state.tableId = getSelectValue(tableControl);
        updateTable();
      });
      searchControl.addEventListener("input", updateRows);
      updateReport();
      return reportControl;
    },
  });
}

/** Preview a prepared data set, also used by the revision comparison. */
export async function openProductionReportPreview(app: AppContext, data: ProductionReportSet): Promise<void> {
  await preview(app, data, {}, false);
}

export async function openProduction(app: AppContext): Promise<void> {
  const state: PreviewState = {};
  for (;;) {
    const data = productionReportPayload(app.doc, app.t, app.locale);
    if (!(await preview(app, data, state, true)) || app.store.readOnly) return;
    const section = state.reportId;
    if (section === "bom") await openProductionSettings(app, "wireMaterials");
    else if (section === "crimp" || section === "marking" || section === "assembly")
      await openProductionSettings(app, section);
    else await openProductionSettings(app);
  }
}
