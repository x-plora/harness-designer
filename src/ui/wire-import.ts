import type { AppContext } from "@/app/context";
import type { HarnessDoc } from "@/core/types";
import {
  applyWireImport,
  guessWireImportColumns,
  parseWireImport,
  previewWireImport,
} from "@/core/wire-import";
import type { WireImportColumns, WireImportRow } from "@/core/wire-import";
import { contactLabel } from "@/core/wiring";
import { openPanel } from "./panel";

type Field = keyof WireImportColumns;
const FIELDS: readonly Field[] = [
  "key",
  "label",
  "from",
  "to",
  "fromTermination",
  "toTermination",
  "color",
  "section",
  "combined",
  "func",
  "type",
  "route",
];
type End = "from" | "to";

interface Preview {
  doc: HarnessDoc;
  rows: WireImportRow[];
  fingerprint: string;
}

const panels = new WeakMap<AppContext, () => void>();
const permitted = (row: WireImportRow): boolean => row.status === "add" || row.status === "update";

function button(text: string, primary = false): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.className = primary ? "btn btn--primary" : "btn btn--outline";
  control.textContent = text;
  return control;
}

function field(text: string, control: HTMLSelectElement | HTMLTextAreaElement): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "field";
  label.style.minWidth = "0";
  const caption = document.createElement("span");
  caption.className = "field__label";
  caption.textContent = text;
  label.append(caption, control);
  return label;
}

function option(value: string, text: string): HTMLOptionElement {
  const element = document.createElement("option");
  element.value = value;
  element.textContent = text;
  return element;
}

function needsContact(row: WireImportRow): boolean {
  return (
    row.status === "conflict" &&
    (row.reason === "missing-endpoint" ||
      row.reason === "unknown-endpoint" ||
      row.reason === "ambiguous-endpoint")
  );
}

export function openWireImport(app: AppContext): void {
  const existing = panels.get(app);
  if (existing) {
    existing();
    return;
  }

  const { t } = app;
  let text = "";
  let parsedText: string | null = null;
  let header: string[] = [];
  let dataRows: string[][] = [];
  let columns: WireImportColumns = {};
  const overrides = new Map<number, Partial<Record<End, string>>>();
  let preview: Preview | null = null;
  let message: "stale" | "empty" | null = null;
  let malformed = false;
  let pickerRequest = 0;
  let focused: HTMLElement | null = null;

  function parse(): void {
    if (text === parsedText) return;
    parsedText = text;
    overrides.clear();
    malformed = false;
    try {
      const [first, ...remaining] = parseWireImport(text);
      header = first ?? [];
      dataRows = remaining;
      columns = guessWireImportColumns(header);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      malformed = true;
      header = [];
      dataRows = [];
      columns = {};
      preview = null;
      message = null;
    }
  }

  function prepare(): Preview {
    const doc = app.doc;
    let rows = dataRows;
    let map = columns;
    if (overrides.size) {
      // Give the core explicit contact IDs in two extra columns, retaining the
      // original text for every row whose endpoints were not overridden.
      const endColumns = { from: header.length, to: header.length + 1 };
      map = { ...columns, ...endColumns };
      rows = dataRows.map((row, index) => {
        const values = [...row];
        const edits = overrides.get(index + 2);
        for (const end of ["from", "to"] as const) {
          values[endColumns[end]] = edits?.[end] ?? row[columns[end] ?? -1] ?? "";
        }
        return values;
      });
    }

    const results = previewWireImport(doc, rows, map);
    const mentioned = new Set(results.flatMap((row) => (row.id ? [row.id] : [])));
    const endpoints = new Set(results.flatMap(({ fields }) => (fields ? [fields.from, fields.to] : [])));
    const affected = doc.wires?.filter(
      (wire) => mentioned.has(wire.id) || endpoints.has(wire.from) || endpoints.has(wire.to),
    );
    const contacts = doc.contacts?.filter((contact) => endpoints.has(contact.id));
    return { doc, rows: results, fingerprint: JSON.stringify([results, affected, contacts]) };
  }

  function contactChoices(row: WireImportRow, refresh: () => void): HTMLElement {
    const group = document.createElement("div");
    group.className = "row2";
    for (const end of ["from", "to"] as const) {
      const select = document.createElement("select");
      select.id = `wire-import-contact-${row.line}-${end}`;
      select.append(option("", t("wire.import.useMappedContact")));
      for (const contact of app.doc.contacts ?? []) {
        select.append(option(contact.id, contactLabel(contact)));
      }
      select.value = overrides.get(row.line)?.[end] ?? "";
      select.addEventListener("change", () => {
        const edits = overrides.get(row.line) ?? {};
        if (select.value) edits[end] = select.value;
        else delete edits[end];
        if (edits.from || edits.to) overrides.set(row.line, edits);
        else overrides.delete(row.line);
        preview = prepare();
        message = null;
        refresh();
        document.getElementById(select.id)?.focus();
      });
      group.append(field(t(`wire.import.field.${end}`), select));
    }
    return group;
  }

  function render(body: HTMLElement): void {
    const previouslyFocused = focused;
    const selection =
      previouslyFocused instanceof HTMLTextAreaElement
        ? ([previouslyFocused.selectionStart, previouslyFocused.selectionEnd] as const)
        : null;
    const scroll = body.scrollTop;
    body.replaceChildren();
    body.closest<HTMLElement>(".panel")?.style.setProperty("max-width", "calc(100vw - 20px)");
    body.addEventListener("focusin", rememberFocus);
    body.addEventListener("focusout", clearFocus);

    const input = document.createElement("textarea");
    input.id = "wire-import-text";
    input.rows = 4;
    input.spellcheck = false;
    input.value = text;
    const actions = document.createElement("div");
    actions.className = "stack";
    const load = button(t("wire.import.chooseFile"));
    load.id = "wire-import-file";
    const show = button(t("wire.import.preview"), true);
    show.id = "wire-import-preview";
    actions.append(load, show);

    const mapping = document.createElement("section");
    const output = document.createElement("section");
    output.id = "wire-import-results";

    const renderMapping = (): void => {
      mapping.replaceChildren();
      if (!header.length) return;
      const heading = document.createElement("h3");
      heading.className = "field__label";
      heading.textContent = t("wire.import.columns");
      mapping.append(heading);
      for (let index = 0; index < FIELDS.length; index += 2) {
        const group = document.createElement("div");
        group.className = "row2";
        for (const key of FIELDS.slice(index, index + 2)) {
          const select = document.createElement("select");
          select.id = `wire-import-column-${key}`;
          select.append(option("", t("wire.import.skipColumn")));
          header.forEach((name, column) => select.append(option(String(column), `${column + 1} · ${name}`)));
          select.value = columns[key] === undefined ? "" : String(columns[key]);
          select.addEventListener("change", () => {
            if (select.value === "") delete columns[key];
            else columns[key] = Number(select.value);
            overrides.clear();
            if (preview) preview = prepare();
            message = null;
            renderPreview();
          });
          group.append(field(t(`wire.import.field.${key}`), select));
        }
        mapping.append(group);
      }
    };

    const renderPreview = (): void => {
      output.replaceChildren();
      const statusKey = malformed && parsedText === text ? "malformed" : message;
      if (statusKey) {
        const status = document.createElement("p");
        status.className = "small";
        status.setAttribute("role", "status");
        status.textContent = t(`wire.import.${statusKey}`);
        output.append(status);
      }
      if (!preview?.rows.length) return;

      const contacts = new Map(
        (app.doc.contacts ?? []).map((contact) => [contact.id, contactLabel(contact)]),
      );
      const connections = new Map<string, number>();
      const countEnds = (from: string, to: string): void => {
        for (const id of [from, to]) connections.set(id, (connections.get(id) ?? 0) + 1);
      };
      for (const { from, to } of app.doc.wires ?? []) countEnds(from, to);
      for (const { status, fields } of preview.rows) {
        if (status === "add" && fields) countEnds(fields.from, fields.to);
      }

      const list = document.createElement("ul");
      list.className = "small";
      for (const row of preview.rows) {
        const item = document.createElement("li");
        item.dataset["importStatus"] = row.status;
        const status = t(`wire.import.status.${row.status}`);
        const reason = row.reason ? t(`wire.import.reason.${row.reason}`) : "";
        const title = document.createElement("strong");
        title.textContent = `${t("wire.import.row")} ${row.line} · ${status}`;
        const fields = row.fields;
        const details = [reason];
        if (fields) {
          const from = [contacts.get(fields.from), fields.fromTermination].filter(Boolean).join(" / ");
          const to = [contacts.get(fields.to), fields.toTermination].filter(Boolean).join(" / ");
          details.unshift(fields.label, `${from} → ${to}`, fields.color, fields.section, fields.func);
          if (fields.type) details.push(fields.type);
          if (fields.sourceRoute) details.push(fields.sourceRoute);
          const shared = [fields.from, fields.to]
            .filter((id) => (connections.get(id) ?? 0) > 1)
            .map((id) => contacts.get(id) ?? id);
          if (row.status === "add" && shared.length)
            details.push(t("wire.editor.sharedBody", { contacts: shared.join(", ") }));
        }
        item.append(title);
        const summary = details.filter(Boolean).join(" · ");
        if (summary) item.append(document.createTextNode(` · ${summary}`));
        if (needsContact(row) || overrides.has(row.line)) item.append(contactChoices(row, renderPreview));
        list.append(item);
      }
      output.append(list);

      const count = preview.rows.filter(permitted).length;
      if (!count) return;
      const apply = button(t("wire.import.apply", { n: count }), true);
      apply.id = "wire-import-apply";
      apply.addEventListener("click", () => {
        const reviewed = preview;
        if (!reviewed) return;
        const hadFocus = document.activeElement === apply;
        const current = prepare();
        if (current.doc !== reviewed.doc || current.fingerprint !== reviewed.fingerprint) {
          preview = current;
          message = "stale";
          renderPreview();
          if (hadFocus) (document.getElementById(apply.id) ?? show).focus();
          return;
        }
        let imported = 0;
        const changed = app.store.edit((doc) => {
          imported = applyWireImport(doc, current.rows.filter(permitted));
        }, "wire-import");
        preview = prepare();
        message = null;
        renderPreview();
        if (hadFocus) show.focus();
        if (changed && imported) app.toast.show(t("wire.import.done", { n: imported }));
      });
      output.append(apply);
    };

    const invalidate = (): void => {
      preview = null;
      message = null;
      renderPreview();
    };

    input.addEventListener("input", () => {
      text = input.value;
      pickerRequest++;
      invalidate();
    });
    input.addEventListener("change", () => {
      parse();
      renderMapping();
      renderPreview();
    });
    const pick = async (): Promise<void> => {
      const request = ++pickerRequest;
      try {
        const content = await app.pickCsv(true);
        if (request !== pickerRequest || content === null) return;
        text = content;
        preview = null;
        message = null;
        showPanel();
      } catch {
        if (request === pickerRequest) app.toast.error(t("wire.import.fileError"));
      }
    };
    load.addEventListener("click", () => void pick());
    show.addEventListener("click", () => {
      parse();
      renderMapping();
      preview = dataRows.length ? prepare() : null;
      message = preview || malformed ? null : "empty";
      renderPreview();
    });

    parse();
    renderMapping();
    renderPreview();
    body.append(field(t("wire.import.input"), input), actions, mapping, output);
    body.scrollTop = scroll;
    if (previouslyFocused?.id && document.activeElement === document.body) {
      const next = document.getElementById(previouslyFocused.id);
      next?.focus({ preventScroll: true });
      if (selection && next instanceof HTMLTextAreaElement) next.setSelectionRange(...selection);
    }
  }

  function rememberFocus(event: FocusEvent): void {
    if (event.target instanceof HTMLElement) focused = event.target;
  }

  function clearFocus(event: FocusEvent): void {
    if (event.relatedTarget) focused = null;
  }

  function showPanel(): void {
    openPanel({
      id: "wire-import",
      title: () => t("wire.import.title"),
      dock: "top-right",
      width: Math.min(510, window.innerWidth - 20),
      render,
      onClose: () => {
        pickerRequest++;
        panels.delete(app);
      },
    });
  }

  panels.set(app, showPanel);
  showPanel();
}
