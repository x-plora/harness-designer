/** Derived component reports and shared catalogue pickers. */
import type { AppContext } from "@/app/context";
import { addUserComponent, catalogFields, catalogOf, isCatalog } from "@/core/catalog";
import type { CatalogKind, EntryValues } from "@/core/catalog";
import { deleteEntity, findTable } from "@/core/doc";
import { catalogTable } from "@/core/factories";
import type { DocumentComponent, HarnessDoc, Table } from "@/core/types";
import { symbolsWithRole } from "@/render/connectors";
import { tableSize } from "@/render/tables";
import { openDialog } from "./dialogs";
import {
  createButton,
  createInput,
  createSelect,
  getSelectValue,
  optionalNumberValue,
  textValue,
} from "./form-controls";
import { isComposingKey, isHTMLInputElement } from "./focus";
import { insertTable } from "./insert";

/** Put a component report on the sheet, or show the one that is already there. */
export function insertCatalog(app: AppContext, kind: CatalogKind): void {
  const existing = catalogOf(app.doc, kind);
  if (existing) {
    app.store.select({ type: "table", id: existing.id });
    app.toast.show(app.t(kind === "housings" ? "toast.housingsExist" : "toast.terminationsExist"));
    return;
  }
  insertTable(app, catalogTable(app.t, kind, 0, 0));
}

/** The two component reports begin empty. Components are counted as they are assigned. */
export function startingCatalogs(app: AppContext): Table[] {
  const housings = catalogTable(app.t, "housings", 0, 0);
  const below = tableSize(housings, app.doc.meta, app.t).h + 40;
  return [housings, catalogTable(app.t, "terminations", 0, below)];
}

/* ============================ choosing ============================ */

export type Choice = { type: "pick"; key: string } | { type: "new" } | { type: "none" };

interface Pickable {
  key: string;
  name: string;
  detail: string;
}

interface PickOptions {
  title: string;
  items: readonly Pickable[];
  /** the one it is now, which starts highlighted */
  current?: string;
  /** offers "None", for taking the choice back */
  clearable: boolean;
  newLabel: string;
}

/** Search is a free input paired with the existing light-DOM listbox.
 * The focused inner input must reference the actual options across its shadow root. */
export function createCatalogueSearch(label: string, list: HTMLElement) {
  const doc = list.ownerDocument;
  const prototype = doc.defaultView!.Element.prototype;
  const canReferenceOptions =
    "ariaActiveDescendantElement" in prototype && "ariaControlsElements" in prototype;
  const search = canReferenceOptions
    ? createInput({ label, type: "search", placeholder: label, autocomplete: "off" }, doc)
    : doc.createElement("input");
  search.classList.add("catalog-search");
  if (isHTMLInputElement(search)) {
    search.type = "search";
    search.autocomplete = "off";
    search.placeholder = label;
    search.setAttribute("aria-label", label);
  }

  const updateSelection = (): void => {
    const apply = (): void => {
      const input = isHTMLInputElement(search) ? search : search.input;
      const active = list.querySelector<HTMLElement>(".is-active");
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-autocomplete", "list");
      input.setAttribute("aria-expanded", "true");
      if (canReferenceOptions) {
        input.ariaControlsElements = [list];
        input.ariaActiveDescendantElement = active;
      } else {
        input.setAttribute("aria-controls", list.id);
        if (active) input.setAttribute("aria-activedescendant", active.id);
        else input.removeAttribute("aria-activedescendant");
      }

      // Move only the inner list so selecting a row cannot push the search
      // input or the drawing preview out of the dialog viewport.
      if (active && list.isConnected) {
        const bounds = list.getBoundingClientRect();
        const row = active.getBoundingClientRect();
        const top = bounds.top + list.clientTop;
        const bottom = top + list.clientHeight;
        if (row.top < top) list.scrollTop += row.top - top;
        else if (row.bottom > bottom) list.scrollTop += row.bottom - bottom;
      }
    };
    if (isHTMLInputElement(search) || search.input) apply();
    else
      void search.updateComplete.then(() => {
        if (search.isConnected) apply();
      });
  };
  search.addEventListener("focus", updateSelection);
  return { search, updateSelection };
}

/** A list to filter and pick from, with "+ New" beside it. */
export function pickFrom(app: AppContext, options: PickOptions): Promise<Choice | null> {
  const t = app.t;
  let chosen: Choice | null = null;
  let shown = [...options.items];
  let active = Math.max(
    0,
    shown.findIndex((item) => item.key === options.current),
  );

  return openDialog<Choice | null>({
    title: options.title,
    confirmLabel: t("catalog.choose"),
    cancelLabel: t("dialog.cancel"),
    fillBody: (body, submit) => {
      const doc = body.ownerDocument;
      const field = doc.createElement("div");
      field.className = "field";
      const list = doc.createElement("div");
      list.id = `${body.id}-catalogue`;
      list.className = "picker__list";
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", options.title);
      const { search, updateSelection } = createCatalogueSearch(t("catalog.search"), list);
      field.append(search);

      const draw = (): void => {
        list.replaceChildren();
        if (!shown.length) {
          const empty = doc.createElement("div");
          empty.className = "picker__empty";
          empty.textContent = t(options.items.length ? "catalog.noMatch" : "catalog.empty");
          list.append(empty);
          updateSelection();
          return;
        }
        shown.forEach((item, i) => {
          const row = doc.createElement("button");
          row.type = "button";
          row.id = `${list.id}-${i}`;
          row.tabIndex = -1;
          row.className = "picker__item" + (i === active ? " is-active" : "");
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(i === active));
          const name = doc.createElement("span");
          name.textContent = item.name;
          const detail = doc.createElement("small");
          detail.textContent = item.detail;
          row.append(name, detail);
          row.addEventListener("click", () => {
            chosen = { type: "pick", key: item.key };
            submit();
          });
          list.append(row);
        });
        updateSelection();
      };

      search.addEventListener("input", () => {
        const q = textValue(search).trim().toLowerCase();
        shown = options.items.filter((item) => `${item.name} ${item.detail}`.toLowerCase().includes(q));
        active = 0;
        draw();
      });
      search.addEventListener("keydown", (ev) => {
        if (
          !(ev instanceof doc.defaultView!.KeyboardEvent) ||
          isComposingKey(ev) ||
          (ev.key !== "ArrowDown" && ev.key !== "ArrowUp")
        )
          return;
        ev.preventDefault();
        if (!shown.length) return;
        active = (active + (ev.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
        draw();
      });

      const more = doc.createElement("div");
      more.className = "picker__more";
      const add = (label: string, choice: Choice): void => {
        const button = createButton(label, { variant: "neutral", appearance: "outlined" }, doc);
        button.addEventListener("click", () => {
          chosen = choice;
          submit();
        });
        more.append(button);
      };
      add(options.newLabel, { type: "new" });
      if (options.clearable) add(t("catalog.none"), { type: "none" });

      body.append(field, list, more);
      draw();
      return search;
    },
    // Enter takes the highlighted entry, as a click on it would
    confirmValue: () => {
      const item = shown[active];
      return chosen ?? (item ? { type: "pick", key: item.key } : null);
    },
    cancelValue: () => null,
  });
}

interface FormResult {
  values: EntryValues;
  symbol: string;
}

/** The fields of a new entry. Quantity and where-used are worked out, so they are not asked for. */
function entryForm(
  app: AppContext,
  kind: CatalogKind,
  initial: Record<string, string>,
): Promise<FormResult | null> {
  const t = app.t;
  const fields = catalogFields(kind).filter((f) => f !== "quantity" && f !== "whereUsed");
  const symbols = symbolsWithRole(kind === "housings" ? "housing" : "termination");
  const readValues = new Map<string, () => string>();
  let cavitiesInput: ReturnType<typeof createInput> | undefined;

  const labelOf: Record<string, string> = {
    name: kind === "housings" ? "catalog.head.name" : "catalog.head.termination",
    cavities: "catalog.head.cavities",
    partNumber: "meta.partNumber",
    manufacturer: "catalog.head.manufacturer",
    series: "catalog.head.series",
    form: "catalog.head.form",
    description: "table.head.description",
  };

  const wrap = (control: HTMLElement): HTMLElement => {
    const field = control.ownerDocument.createElement("div");
    field.className = "field";
    field.append(control);
    return field;
  };

  return openDialog<FormResult | null>({
    title: t(kind === "housings" ? "catalog.new.housing" : "catalog.new.termination"),
    confirmLabel: t("dialog.ok"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => {
      const cavities = cavitiesInput ? optionalNumberValue(cavitiesInput) : undefined;
      return (
        !!readValues.get("name")?.().trim() &&
        (cavities === undefined || (Number.isSafeInteger(cavities) && cavities > 0))
      );
    },
    fillBody: (body) => {
      const doc = body.ownerDocument;
      const made = new Map<string, HTMLElement>();
      let first: HTMLElement | null = null;
      for (const name of fields) {
        const id = `catalog-${name}`;
        const label = t(labelOf[name] ?? name);
        let control: HTMLElement;
        if (name === "form") {
          const plug = t("catalog.form.plug");
          const receptacle = t("catalog.form.receptacle");
          const select = createSelect(
            [
              { value: "", label: t("catalog.form.none") },
              { value: plug, label: plug },
              { value: receptacle, label: receptacle },
            ],
            initial[name] ?? "",
            { label },
          );
          readValues.set(name, () => getSelectValue(select));
          control = select;
        } else {
          const input = createInput({
            label,
            type: name === "cavities" ? "number" : "text",
            ...(name === "cavities" && { min: 1, step: 1 }),
            ...(name === "name" && { required: true }),
            autocomplete: "off",
            value: initial[name] ?? "",
          });
          if (name === "cavities") cavitiesInput = input;
          readValues.set(name, () => textValue(input));
          control = input;
        }
        control.id = id;
        if (name === "name") first = control;
        made.set(name, wrap(control));
      }

      const pair = (a: string, b: string): void => {
        const first = made.get(a);
        const second = made.get(b);
        if (!first || !second) return;
        const row = doc.createElement("div");
        row.className = "row2";
        row.append(first, second);
        body.append(row);
        made.delete(a);
        made.delete(b);
      };
      body.append(made.get("name") ?? "");
      made.delete("name");
      pair("cavities", "form");
      pair("partNumber", "manufacturer");
      for (const field of made.values()) body.append(field);

      if (symbols.length) {
        const select = createSelect(
          [
            { value: "", label: t("catalog.form.none") },
            ...symbols.map((symbol) => ({ value: symbol.id, label: t(symbol.labelKey) })),
          ],
          initial["symbol"] ?? "",
          { label: t("catalog.symbol") },
        );
        select.id = "catalog-symbol";
        readValues.set("symbol", () => getSelectValue(select));
        body.append(wrap(select));
      }
      return first;
    },
    confirmValue: () => {
      const values: Record<string, string> = {};
      for (const name of fields) values[name] = readValues.get(name)?.() ?? "";
      return { values, symbol: readValues.get("symbol")?.() ?? "" };
    },
    cancelValue: () => null,
  });
}

/** Add a user component to the caller's draft. The caller commits it with the assignment. */
export async function createUserComponent(
  app: AppContext,
  draft: HarnessDoc,
  kind: CatalogKind,
): Promise<DocumentComponent | undefined> {
  let initial: Record<string, string> = {};
  for (;;) {
    const result = await entryForm(app, kind, initial);
    if (!result) return undefined;
    const component = addUserComponent(draft, kind, result.values, result.symbol);
    if (component) return component;
    const name = result.values.name?.trim() ?? "";
    app.toast.error(app.t(name ? "catalog.nameTaken" : "catalog.nameRequired", { name }));
    initial = { ...result.values, symbol: result.symbol };
  }
}

/** A component report can be removed from the sheet without changing the wiring or assignments. */
export async function deleteCatalogFlow(app: AppContext, tableId: string): Promise<boolean> {
  const opened = app.doc;
  const table = findTable(opened, tableId);
  if (!table || !isCatalog(table)) return false;
  if (table.rows.some((row) => row.some((value) => value.trim() !== ""))) {
    const ok = await app.dialogs.confirm({
      title: app.t("menu.deleteTable"),
      body: app.t("dialog.deleteTable.body", { title: table.title ?? app.t("props.table.title") }),
      confirmLabel: app.t("props.delete"),
      danger: true,
    });
    if (!ok) return false;
  }
  if (app.doc !== opened || findTable(opened, tableId) !== table) return false;
  const changed = app.store.edit((doc) => deleteEntity(doc, "table", tableId), "delete");
  const selection = app.store.selection;
  if (changed && selection?.type === "table" && selection.id === tableId) app.store.select(null);
  return changed;
}

/** Picks one of the cavity tables that belong to no connector, for a connector to take. */
export function pickFreeTable(app: AppContext, tables: readonly Table[]): Promise<Choice | null> {
  return pickFrom(app, {
    title: app.t("catalog.pick.table"),
    items: tables.map((table) => ({
      key: table.id,
      name: (table.title ?? "").trim() || app.t("props.linkedNode.unnamed"),
      detail: app.t("catalog.cavityCount", { n: table.rows.length }),
    })),
    clearable: false,
    newLabel: app.t("catalog.newTable"),
  });
}
