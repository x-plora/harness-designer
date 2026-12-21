import type { AppContext } from "@/app/context";
import { setColorExempt } from "@/core/exempt";
import { validateDoc } from "@/core/validate";
import { findTable, nodeForTable } from "@/core/doc";
import { isEquipmentBodyTable } from "@/core/equipment";
import type { Issue, Selection } from "@/core/types";
import { openColorPicker, swatch } from "./colorpicker";
import { createButton, createCheckbox, focusWhenReady } from "./form-controls";
import { setViewMode, showsBoard } from "./viewmode";

function smallButton(
  label: string,
  onClick: () => void,
  ownerDocument: Document,
): ReturnType<typeof createButton> {
  const b = createButton(label, { appearance: "outlined", variant: "neutral" }, ownerDocument);
  b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    onClick();
  });
  return b;
}

/** Puts a colour on the list or takes it off, and checks the drawing again. */
function exempt(app: AppContext, color: string, on: boolean): void {
  app.store.edit((doc) => setColorExempt(doc, color, on), "exempt-colors");
}

/** Keep the rule's settings available even when it reports nothing. */
function renderWireEndsOptions(app: AppContext, host: HTMLElement): void {
  const { t } = app;
  const document = host.ownerDocument;
  const box = document.createElement("div");
  box.className = "exempt";
  host.appendChild(box);

  const checkbox = createCheckbox(
    t("validate.wireEndsWarning"),
    app.store.doc.wireEndsWarning === true,
    {},
    document,
  );
  checkbox.className = "exempt__toggle";
  checkbox.disabled = app.store.readOnly;
  checkbox.addEventListener("change", () => {
    if (app.store.readOnly) return;
    const hadFocus = document.activeElement === checkbox;
    app.store.edit((doc) => {
      if (checkbox.checked) doc.wireEndsWarning = true;
      else delete doc.wireEndsWarning;
    }, "wire-ends-warning");
    if (hadFocus) void focusWhenReady(host.querySelector<HTMLElement>(".exempt__toggle"));
  });
  box.appendChild(checkbox);

  if (!checkbox.checked) return;

  const title = document.createElement("div");
  title.className = "field__label";
  title.textContent = t("validate.exempt.title");
  const intro = document.createElement("p");
  intro.className = "small muted";
  intro.textContent = t("validate.exempt.intro");
  box.append(title, intro);

  const list = document.createElement("div");
  list.className = "stack";
  const colors = app.store.doc.exemptColors ?? [];
  if (!colors.length) {
    const none = document.createElement("span");
    none.className = "small muted";
    none.textContent = t("validate.exempt.none");
    list.append(none);
  }
  for (const color of colors) {
    const chip = createButton(`${color} ×`, { appearance: "outlined", variant: "neutral" }, document);
    chip.className = "exempt__chip";
    chip.disabled = app.store.readOnly;
    const label = t("validate.exempt.remove", { color });
    chip.title = label;
    chip.setAttribute("aria-label", label);
    // WA's button focus lives in its shadow root, so label the actual button.
    void chip.updateComplete.then(() => {
      if (chip.isConnected) chip.button.setAttribute("aria-label", label);
    });
    const sample = swatch(color, 22, 11, document);
    sample.slot = "start";
    sample.setAttribute("aria-hidden", "true");
    chip.append(sample);
    chip.addEventListener("click", () => {
      if (!app.store.readOnly) exempt(app, color, false);
    });
    list.append(chip);
  }
  if (!app.store.readOnly) {
    const add = smallButton(
      t("validate.exempt.add"),
      () => openColorPicker({ anchor: add, value: "", onPick: (color) => color && exempt(app, color, true) }),
      document,
    );
    list.append(add);
  }
  box.append(list);
}

export interface ReportFocus {
  key: string | null;
  row: HTMLElement | null;
  revision: number;
}

export function clearReportFocus(app: AppContext, focus: ReportFocus): void {
  focus.row?.classList.remove("issue--selected");
  focus.key = null;
  focus.row = null;
  focus.revision++;
  if (app.renderer.reportRows) {
    app.renderer.reportRows = null;
    app.renderer.requestRedraw();
  }
}

/** Reveals one current issue without rebuilding the report or moving the panel. */
function visibleIssueTarget(app: AppContext, target: Selection): Selection {
  if (target.type === "table" && isEquipmentBodyTable(app.doc, target.id)) {
    const table = findTable(app.doc, target.id);
    const node = table && nodeForTable(app.doc, table);
    if (node) return { type: "node", id: node.id };
  }
  return target;
}

function revealIssue(app: AppContext, issue: Issue, host: HTMLElement, focus: ReportFocus): void {
  const target = issue.target && visibleIssueTarget(app, issue.target);
  if (!target || !app.renderer.entityBBox(target)) return;
  const precise =
    target.type === "table" && issue.rows?.length && app.renderer.tableRowsBBox(target.id, issue.rows);
  app.renderer.reportRows = precise ? { tableId: target.id, rows: new Set(issue.rows) } : null;
  app.store.select(target);
  app.renderer.requestRedraw();
  const key = focus.key;
  // On narrow screens the two canvases stack vertically: the top-right report
  // would otherwise cover the entire board in split view.
  if (window.matchMedia("(max-width: 860px)").matches) setViewMode("board");
  else if (!showsBoard()) setViewMode("split");
  if (focus.key !== key) return;
  const revision = ++focus.revision;
  requestAnimationFrame(() => {
    if (revision !== focus.revision || !host.isConnected || !showsBoard()) return;
    const box =
      (precise && issue.rows && app.renderer.tableRowsBBox(target.id, issue.rows)) ||
      app.renderer.entityBBox(target);
    const firstRow =
      precise && issue.rows ? app.renderer.tableRowsBBox(target.id, [Math.min(...issue.rows)]) : null;
    const panel =
      host.ownerDocument === document ? host.closest(".panel")?.getBoundingClientRect() : undefined;
    if (box)
      app.renderer.centerOn(
        box,
        panel && { x: panel.left, y: panel.top, w: panel.width, h: panel.height },
        firstRow ?? undefined,
      );
  });
}

/** Check report with a selectable row for each issue that identifies a drawing element. */
export function renderReport(
  app: AppContext,
  host: HTMLElement,
  focus: ReportFocus,
  precomputed?: Issue[],
): void {
  const { t } = app;
  const document = host.ownerDocument;
  const issues = precomputed ?? validateDoc(app.store.doc, t);
  host.classList.add("report");
  focus.row = null;
  host.replaceChildren();

  // the title is already in the panel header, so only the outcome goes here
  if (!issues.length) {
    if (focus.key) clearReportFocus(app, focus);
    const ok = document.createElement("div");
    ok.className = "ok";
    ok.textContent = t("validate.ok");
    host.appendChild(ok);
    renderWireEndsOptions(app, host);
    return;
  }

  for (const [index, issue] of issues.entries()) {
    const row = document.createElement("div");
    row.className = "issue" + (issue.severity === "warning" ? " issue--warning" : "");
    // the message is the control that goes to the element, and the buttons sit
    // beside it and not inside, or a screen reader reads them as one
    const message = (issue.severity === "warning" ? "▲ " : "⚠ ") + issue.message;
    const target = issue.target;
    if (target) {
      const key = JSON.stringify([index, issue.rule, issue.severity, target, issue.rows, issue.color]);
      row.classList.add("issue--target");
      const text = createButton(message, { appearance: "plain", variant: "neutral" }, document);
      text.className = "issue__message";
      row.append(text);
      if (key === focus.key) {
        row.classList.add("issue--selected");
        focus.row = row;
      }
      const go = (): void => {
        if (!app.renderer.entityBBox(visibleIssueTarget(app, target))) return;
        const hadFocus = row.contains(document.activeElement);
        focus.row?.classList.remove("issue--selected");
        focus.key = key;
        focus.row = row;
        row.classList.add("issue--selected");
        revealIssue(app, issue, host, focus);
        if (hadFocus && !text.isConnected)
          void focusWhenReady(focus.row?.querySelector<HTMLElement>(".issue__message") ?? null);
      };
      // the whole box takes the click, the buttons in it stop their own
      row.addEventListener("click", go);
    } else {
      const text = document.createElement("div");
      text.textContent = message;
      row.append(text);
    }
    const color = issue.rule === "wire-ends" ? issue.color : undefined;
    if (color) {
      const actions = document.createElement("div");
      actions.className = "stack";
      actions.append(
        smallButton(t("validate.exempt.this", { color }), () => exempt(app, color, true), document),
      );
      row.append(actions);
    }
    host.appendChild(row);
  }
  if (focus.key && !focus.row) clearReportFocus(app, focus);

  const footer = document.createElement("div");
  footer.className = "small";
  footer.textContent =
    issues.length === 1 ? t("validate.countOne") : t("validate.count", { n: issues.length });
  host.appendChild(footer);
  renderWireEndsOptions(app, host);
}
