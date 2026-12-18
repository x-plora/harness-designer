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
import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import type WaSelect from "@awesome.me/webawesome/dist/components/select/select.js";
import type WaTextarea from "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import {
  createButton,
  createSelect,
  createTextarea,
  focusWhenReady,
  getSelectValue,
  textValue,
} from "./form-controls";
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

function button(text: string, primary = false): WaButton {
  return createButton(
    text,
    primary ? { variant: "brand", appearance: "accent" } : { appearance: "outlined" },
  );
}

function field(text: string, control: WaSelect | WaTextarea): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "field";
  wrapper.style.minWidth = "0";
  control.label = text;
  wrapper.append(control);
  return wrapper;
}

function option(value: string, label: string) {
  return { value, label };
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
  let rememberedScroll = 0;

  function restoreRemovedControl(previous: HTMLElement, next: HTMLElement | null): void {
    void focusWhenReady(
      next,
      { preventScroll: true },
      () => document.activeElement === document.body || document.activeElement === previous,
    );
  }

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
      const select = createSelect(
        [
          option("", t("wire.import.useMappedContact")),
          ...(app.doc.contacts ?? []).map((contact) => option(contact.id, contactLabel(contact))),
        ],
        overrides.get(row.line)?.[end] ?? "",
      );
      select.id = `wire-import-contact-${row.line}-${end}`;
      select.addEventListener("change", () => {
        const edits = overrides.get(row.line) ?? {};
        const value = getSelectValue(select);
        if (value) edits[end] = value;
        else delete edits[end];
        if (edits.from || edits.to) overrides.set(row.line, edits);
        else overrides.delete(row.line);
        preview = prepare();
        message = null;
        refresh();
        restoreRemovedControl(select, document.getElementById(select.id));
      });
      group.append(field(t(`wire.import.field.${end}`), select));
    }
    return group;
  }

  function render(body: HTMLElement): void {
    const previouslyFocused = focused;
    const nativeText =
      previouslyFocused?.localName === "wa-textarea" ? (previouslyFocused as WaTextarea).input : null;
    const selection = nativeText
      ? ([nativeText.selectionStart, nativeText.selectionEnd, nativeText.selectionDirection] as const)
      : null;
    const scroll = rememberedScroll;
    body.replaceChildren();
    body.classList.add("wire-import");
    body.closest<HTMLElement>(".panel")?.style.setProperty("max-width", "calc(100vw - 20px)");
    body.addEventListener("focusin", rememberFocus);
    body.addEventListener("focusout", clearFocus);
    body.addEventListener("scroll", rememberScroll);

    const input = createTextarea({ rows: 4, value: text });
    input.id = "wire-import-text";
    input.spellcheck = false;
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
          const select = createSelect(
            [
              option("", t("wire.import.skipColumn")),
              ...header.map((name, column) => option(String(column), `${column + 1} · ${name}`)),
            ],
            columns[key] === undefined ? "" : String(columns[key]),
          );
          select.id = `wire-import-column-${key}`;
          select.addEventListener("change", () => {
            const value = getSelectValue(select);
            if (value === "") delete columns[key];
            else columns[key] = Number(value);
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
          if (hadFocus)
            restoreRemovedControl(
              apply,
              document.getElementById(apply.id) ?? document.getElementById(show.id),
            );
          return;
        }
        let imported = 0;
        const changed = app.store.edit((doc) => {
          imported = applyWireImport(doc, current.rows.filter(permitted));
        }, "wire-import");
        preview = prepare();
        message = null;
        renderPreview();
        if (hadFocus) restoreRemovedControl(apply, document.getElementById(show.id));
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
      text = textValue(input);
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
    const initialScroll = body.scrollTop;
    // WA controls acquire their final height on the first update.
    void Promise.all(
      [...body.querySelectorAll<WaSelect | WaTextarea | WaButton>("wa-select, wa-textarea, wa-button")].map(
        (control) => control.updateComplete,
      ),
    ).then(() => {
      if (body.contains(input) && body.scrollTop === initialScroll) body.scrollTop = scroll;
    });
    if (previouslyFocused?.id && document.activeElement === document.body) {
      const next = document.getElementById(previouslyFocused.id);
      let restored = false;
      void focusWhenReady(next, { preventScroll: true }, () => {
        restored = document.activeElement === document.body;
        return restored;
      }).then(() => {
        if (restored && selection && next?.localName === "wa-textarea" && document.activeElement === next) {
          (next as WaTextarea).setSelectionRange(...selection);
        }
      });
    }
  }

  function rememberFocus(event: FocusEvent): void {
    const control = event
      .composedPath()
      .find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement && target.id.startsWith("wire-import-"),
      );
    if (control) focused = control;
  }

  function clearFocus(event: FocusEvent): void {
    if (event.relatedTarget) focused = null;
  }

  function rememberScroll(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) rememberedScroll = event.currentTarget.scrollTop;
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
