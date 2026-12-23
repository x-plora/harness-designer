import type { AppContext } from "@/app/context";
import { colorsOf } from "@/core/colors";
import { canConnectEnds } from "@/core/rewire";
import { routeWires } from "@/core/routing";
import type { PhysicalWire, WireContact } from "@/core/types";
import { createPhysicalWire, updatePhysicalWire, type WireFields } from "@/core/wire-edit";
import { contactLabel } from "@/core/wiring";
import { swatch } from "./colorpicker";
import { isHTMLElement } from "./focus";
import {
  createButton,
  createCheckbox,
  createInput,
  createSelect,
  focusWhenReady,
  getSelectValue,
  replaceSelectOptions,
  setSelectValue,
  textValue,
  type SelectChoice,
} from "./form-controls";
import { openPanel } from "./panel";
import { openWireRouting } from "./wire-routing";
import { deleteWiresFlow } from "./wire-actions";

const PANEL = "wire-editor";
const PROPERTIES = ["label", "color", "section", "func", "type"] as const;
const SORT_FIELDS = ["label", "from", "to"] as const;
const FILTERS = ["all", "shared", "selectedBranch"] as const;
type Property = (typeof PROPERTIES)[number];
type SortField = (typeof SORT_FIELDS)[number];
type InputControl = ReturnType<typeof createInput>;
type SelectControl = ReturnType<typeof createSelect>;
type ButtonControl = ReturnType<typeof createButton>;

export interface WireEditorRequest {
  wireId: string;
  mode: "section" | "connection" | "label";
}

let editor: ReturnType<typeof createEditor> | undefined;

export function openWireEditor(app: AppContext, request?: WireEditorRequest): void {
  let restoredFocus = false;
  openPanel({
    id: PANEL,
    title: () => app.t("wire.editor.title"),
    width: 720,
    resizable: true,
    render: (host) => {
      if (editor?.app !== app) editor = createEditor(app, host.ownerDocument);
      restoredFocus = editor.mount(host, request);
    },
    refresh: () => editor?.refresh(),
    onOpen: () => editor?.activate(request, restoredFocus),
    onClose: () => {
      editor?.dispose();
      editor = undefined;
    },
  });
}

function createEditor(app: AppContext, document: Document) {
  const { t, store } = app;
  const content = document.createElement("div");
  content.className = "wire-editor";
  const formHost = document.createElement("div");
  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  const body = table.createTBody();
  const empty = document.createElement("p");
  empty.className = "small";
  const scroll = document.createElement("div");
  scroll.className = "wire-editor__scroll";
  scroll.append(table);

  const checked = new Set<string>();
  const rendered = new Map<string, { row: HTMLTableRowElement; button: ButtonControl }>();
  const optionSignatures = new WeakMap<SelectControl, string>();
  const translatedChoices = new WeakMap<SelectControl, () => SelectChoice[]>();
  let focused: string | null = null;
  let branch = store.selection?.type === "segment" ? store.selection.id : null;
  let branchWires: Set<string> | undefined;
  let focusingFromEditor = false;
  let focusWithin: HTMLElement | null = null;
  let pendingRowFocus: string | undefined;
  let rowFocusRevision = 0;
  let refreshContacts: (() => void) | undefined;

  function text(el: HTMLElement, key: string): void {
    el.dataset["wireText"] = key;
    el.textContent = t(key);
  }

  function field(key: string, control: InputControl | SelectControl): HTMLElement {
    control.dataset["wireLabel"] = key;
    control.label = t(key);
    const wrap = document.createElement("div");
    wrap.className = "field";
    wrap.append(control);
    return wrap;
  }

  function updateOptions(
    control: SelectControl,
    choices: readonly SelectChoice[],
    value = getSelectValue(control),
  ): void {
    const current = choices.some((choice) => choice.value === value) ? value : "";
    const signature = JSON.stringify(choices);
    if (optionSignatures.get(control) !== signature) {
      const active = document.activeElement;
      const wasChoosing = active !== control && control.contains(active);
      replaceSelectOptions(control, choices, current);
      optionSignatures.set(control, signature);
      if (wasChoosing) void focusWhenReady(control, { preventScroll: true });
    } else if (getSelectValue(control) !== current) {
      setSelectValue(control, current);
    }
  }

  function select(keys: readonly string[], group = "wire.editor"): SelectControl {
    const choices = (): SelectChoice[] => keys.map((key) => ({ value: key, label: t(`${group}.${key}`) }));
    const initial = choices();
    const control = createSelect(initial, undefined, {}, document);
    optionSignatures.set(control, JSON.stringify(initial));
    translatedChoices.set(control, choices);
    return control;
  }

  function button(key: string, action?: () => void): ButtonControl {
    const control = createButton(
      t(key),
      {
        type: action ? "button" : "submit",
        variant: action ? "neutral" : "brand",
        appearance: action ? "outlined" : "accent",
      },
      document,
    );
    text(control, key);
    if (action) control.addEventListener("click", action);
    return control;
  }

  function activeWire(): PhysicalWire | undefined {
    return app.doc.wires?.find((wire) => wire.id === focused);
  }

  function selectedIds(): string[] {
    return checked.size ? [...checked] : focused ? [focused] : [];
  }

  function updateActions(): void {
    edit.disabled = route.disabled = !activeWire();
    batch.disabled = !selectedIds().length;
    remove.disabled = batch.disabled;
  }

  function focusOnSheet(id: string | null): void {
    // The canvas clears its primary selection when focusing a wire. Keep the
    // branch supplying this list until the user picks a different sheet item.
    focusingFromEditor = true;
    try {
      app.focusWire(id);
    } finally {
      focusingFromEditor = false;
    }
  }

  function chooseWire(id: string, reveal = true): void {
    focused = id;
    for (const [wireId, { row, button: pick }] of rendered) {
      row.classList.toggle("is-active", wireId === id);
      setPressed(pick, wireId);
    }
    updateActions();
    if (reveal) focusOnSheet(id);
  }

  function setPressed(pick: ButtonControl, id: string): void {
    pick.setAttribute("aria-pressed", String(focused === id));
    void pick.updateComplete.then(() => {
      if (pick.isConnected) pick.button.setAttribute("aria-pressed", String(focused === id));
    });
  }

  function wiresOnBranch(id: string): Set<string> {
    const ids = new Set<string>();
    for (const { wire, path } of routeWires(app.doc)) {
      if (wire.id && path.includes(id)) ids.add(wire.id);
    }
    return ids;
  }

  function refreshRows(restoreKey?: string): boolean {
    const active = document.activeElement;
    const restore =
      restoreKey ??
      (isHTMLElement(active) && body.contains(active) ? active.dataset["wireFocus"] : undefined) ??
      (active === document.body ? pendingRowFocus : undefined);
    const revision = ++rowFocusRevision;
    const wires = app.doc.wires ?? [];
    const currentIds = new Set(wires.map((wire) => wire.id));
    const names = new Map((app.doc.contacts ?? []).map((contact) => [contact.id, contactLabel(contact)]));
    for (const id of checked) if (!currentIds.has(id)) checked.delete(id);
    if (focused && !currentIds.has(focused)) focused = null;
    const counts = new Map<string, number>();
    for (const { from, to } of wires) {
      counts.set(from, (counts.get(from) ?? 0) + 1);
      counts.set(to, (counts.get(to) ?? 0) + 1);
    }
    const query = textValue(search).trim().toLocaleLowerCase();
    const contact = getSelectValue(contactFilter);
    const filterValue = getSelectValue(filter);
    const routed =
      filterValue === "selectedBranch" && branch ? (branchWires ??= wiresOnBranch(branch)) : undefined;
    const order = getSelectValue(sort) as SortField;
    const valueOf = (wire: PhysicalWire, key: SortField): string =>
      key === "label" ? wire.label : (names.get(wire[key]) ?? "");
    const visible = wires
      .filter((wire) => {
        if (contact && wire.from !== contact && wire.to !== contact) return false;
        if (routed && !routed.has(wire.id)) return false;
        if (filterValue === "shared" && (counts.get(wire.from) ?? 0) < 2 && (counts.get(wire.to) ?? 0) < 2) {
          return false;
        }
        return [wire.label, names.get(wire.from), names.get(wire.to)].some((value) =>
          value?.toLocaleLowerCase().includes(query),
        );
      })
      .sort((a, b) => valueOf(a, order).localeCompare(valueOf(b, order), undefined, { numeric: true }));
    body.replaceChildren();
    rendered.clear();
    scroll.hidden = !visible.length;
    empty.hidden = !!visible.length;
    text(empty, "wire.editor.empty");

    for (const wire of visible) {
      const row = body.insertRow();
      const from = names.get(wire.from) ?? "";
      const to = names.get(wire.to) ?? "";
      const name = wire.label || `${from} → ${to}`;
      const selectWire = createCheckbox(
        t("wire.editor.select", { wire: name }),
        checked.has(wire.id),
        {},
        document,
      );
      selectWire.className = "wire-editor__check";
      selectWire.dataset["wireFocus"] = `check-${wire.id}`;
      selectWire.addEventListener("change", () => {
        if (selectWire.checked) checked.add(wire.id);
        else checked.delete(wire.id);
        updateActions();
      });
      row.insertCell().append(selectWire);

      const pick = createButton(name, { appearance: "plain", variant: "neutral" }, document);
      pick.className = "wire-editor__pick";
      pick.dataset["wireFocus"] = `pick-${wire.id}`;
      setPressed(pick, wire.id);
      pick.addEventListener("click", () => chooseWire(wire.id));
      row.classList.toggle("is-active", focused === wire.id);
      row.insertCell().append(pick);
      row.insertCell().textContent = from;
      row.insertCell().textContent = to;
      const color = row.insertCell();
      if (colorsOf(wire.color)) {
        const sample = swatch(wire.color, undefined, undefined, document);
        sample.setAttribute("aria-hidden", "true");
        color.className = "wire-editor__color";
        color.append(sample);
      }
      color.append(document.createTextNode(wire.color));
      for (const value of [wire.section, wire.func, wire.type ?? ""]) {
        row.insertCell().textContent = value;
      }
      rendered.set(wire.id, { row, button: pick });
    }
    updateActions();
    if (restore) {
      for (const control of body.querySelectorAll<HTMLElement>("[data-wire-focus]")) {
        if (control.dataset["wireFocus"] === restore) {
          // A second redraw may happen before Lit has rendered the replacement
          // control. Carry the identity forward until the latest row can focus.
          pendingRowFocus = restore;
          void (async () => {
            if ("updateComplete" in control) await control.updateComplete;
            if (revision !== rowFocusRevision || pendingRowFocus !== restore) return;
            if (document.activeElement === document.body || document.activeElement === control) {
              await focusWhenReady(control, { preventScroll: true });
            }
            if (revision === rowFocusRevision) pendingRowFocus = undefined;
          })();
          return true;
        }
      }
    }
    pendingRowFocus = undefined;
    return false;
  }

  function openForm(key: string, trigger: HTMLElement) {
    const form = document.createElement("form");
    form.className = "wire-editor__form";
    const heading = document.createElement("h3");
    text(heading, key);
    const fields = document.createElement("div");
    fields.className = "wire-editor__fields";
    const controls = document.createElement("div");
    controls.className = "stack";
    const commit = button("topbar.save");
    const close = (): void => {
      if (!form.isConnected) return;
      refreshContacts = undefined;
      formHost.replaceChildren();
      void focusWhenReady(trigger, { preventScroll: true });
    };
    controls.append(commit, button("dialog.cancel", close));
    form.append(heading, fields, controls);
    refreshContacts = undefined;
    formHost.replaceChildren(form);
    return { form, fields, commit, close };
  }

  function sortedContacts(): WireContact[] {
    return [...(app.doc.contacts ?? [])].sort((a, b) =>
      contactLabel(a).localeCompare(contactLabel(b), undefined, { numeric: true }),
    );
  }

  function contactOptions(
    control: SelectControl,
    contacts: readonly WireContact[],
    value: string,
    emptyLabel = "",
  ): void {
    updateOptions(
      control,
      [
        { value: "", label: emptyLabel },
        ...contacts.map((contact) => ({ value: contact.id, label: contactLabel(contact) })),
      ],
      value,
    );
  }

  function validatedEnds(
    from: string,
    to: string,
    previous?: Pick<PhysicalWire, "from" | "to">,
  ): [WireContact, WireContact] | undefined {
    const contacts = new Map((app.doc.contacts ?? []).map((contact) => [contact.id, contact]));
    const fromContact = contacts.get(from);
    const toContact = contacts.get(to);
    if (!fromContact || !toContact) {
      app.toast.error(t("wire.editor.invalid"));
      return;
    }
    // a historic declaration that breaks today's rules stays editable while untouched
    if (previous && from === previous.from && to === previous.to) return [fromContact, toContact];
    const outcome = canConnectEnds(app.doc, contactLabel(fromContact), contactLabel(toContact));
    // the editor also takes pairs the tables cannot hold yet, like two splices
    if (!outcome.ok && (outcome.reason === "same-connector" || outcome.reason === "no-end")) {
      app.toast.error(t(`toast.rewire.${outcome.reason}`));
      return;
    }
    return [fromContact, toContact];
  }

  function openSingleForm(
    trigger: HTMLElement,
    wire?: PhysicalWire,
    restricted?: "connection" | "label",
  ): void {
    const key = restricted
      ? restricted === "label"
        ? "menu.wireRename"
        : "menu.wireEditConnection"
      : wire
        ? "wire.editor.edit"
        : "wire.editor.add";
    const { form, fields, commit, close } = openForm(key, trigger);
    const from = createSelect([], "", { required: true }, document);
    const to = createSelect([], "", { required: true }, document);
    let confirming = false;
    const updateCommit = (): void => {
      // The visible empty option has a nonempty WA token. Required means a
      // real contact ID was chosen, regardless of that internal token.
      commit.disabled = confirming || !getSelectValue(from) || !getSelectValue(to);
    };
    const refresh = (fromId: string, toId: string): void => {
      const contacts = sortedContacts();
      contactOptions(from, contacts, fromId);
      contactOptions(to, contacts, toId);
      updateCommit();
    };
    refreshContacts = () => refresh(getSelectValue(from), getSelectValue(to));
    refresh(wire?.from ?? "", wire?.to ?? "");
    from.addEventListener("change", updateCommit);
    to.addEventListener("change", updateCommit);
    fields.append(field("wire.editor.from", from), field("wire.editor.to", to));
    const inputs = new Map<Property, InputControl>();
    const label = createInput({ value: wire?.label ?? "" }, document);
    inputs.set("label", label);
    fields.append(field("wire.editor.label", label));
    for (const key of restricted ? [] : PROPERTIES) {
      if (key === "label") continue;
      const input = createInput({ value: wire?.[key] ?? "" }, document);
      inputs.set(key, input);
      fields.append(field(`wire.editor.${key}`, input));
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (commit.disabled) return;
      const endpoints = {
        from: getSelectValue(from),
        to: getSelectValue(to),
      };
      const properties: Partial<Pick<WireFields, Property>> = { label: textValue(label) };
      if (!restricted) {
        properties.color = textValue(inputs.get("color")!);
        properties.section = textValue(inputs.get("section")!);
        properties.func = textValue(inputs.get("func")!);
        properties.type = textValue(inputs.get("type")!);
      }
      void saveSingle(endpoints, properties);
    });

    async function saveSingle(
      endpoints: Pick<WireFields, "from" | "to">,
      properties: Partial<Pick<WireFields, Property>>,
    ): Promise<void> {
      const current = wire ? app.doc.wires?.find(({ id }) => id === wire.id) : undefined;
      if (wire && !current) {
        close();
        return;
      }
      const contacts = validatedEnds(endpoints.from, endpoints.to, current);
      if (!contacts) return;
      const previous = new Set([current?.from, current?.to]);
      const shared = contacts.filter(
        ({ id }) => !previous.has(id) && app.doc.wires?.some(({ from, to }) => from === id || to === id),
      );
      if (shared.length) {
        confirming = true;
        updateCommit();
        const accept = await app.dialogs.confirm({
          title: t("wire.editor.sharedTitle"),
          body: t("wire.editor.sharedBody", { contacts: shared.map(contactLabel).join(", ") }),
        });
        confirming = false;
        updateCommit();
        if (!accept || !form.isConnected) return;
      }
      let id = wire?.id;
      store.edit((doc) => {
        if (id) updatePhysicalWire(doc, id, { ...endpoints, ...properties });
        else
          id = createPhysicalWire(doc, {
            ...endpoints,
            label: properties.label ?? "",
            color: properties.color ?? "",
            section: properties.section ?? "",
            func: properties.func ?? "",
            type: properties.type,
          })?.id;
      }, "wire-editor");
      if (!id) {
        app.toast.error(t("wire.editor.invalid"));
        return;
      }
      close();
      chooseWire(id, restricted !== "connection");
    }

    void focusWhenReady(restricted === "label" ? label : from);
  }

  function openSectionForm(wire: PhysicalWire): void {
    const { form, fields, close } = openForm("menu.wireSection", edit);
    const section = createInput({ value: wire.section }, document);
    fields.append(field("wire.editor.section", section));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const current = app.doc.wires?.find(({ id }) => id === wire.id);
      if (!current) {
        app.toast.error(t("wire.editor.invalid"));
        return;
      }
      if (!validatedEnds(current.from, current.to, current)) return;
      let updated = false;
      const changed = store.edit((doc) => {
        updated = updatePhysicalWire(doc, wire.id, { section: textValue(section) });
      }, "wire-editor");
      if (updated && !changed) return;
      close();
    });
    void focusWhenReady(section);
  }

  function openBatchForm(): void {
    const ids = selectedIds();
    if (!ids.length) return;
    const { form, fields, close } = openForm("wire.editor.batch", batch);
    const property = select(PROPERTIES);
    const value = createInput({}, document);
    fields.append(field("wire.editor.batchField", property), field("wire.editor.value", value));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const patch: Partial<WireFields> = { [getSelectValue(property) as Property]: textValue(value) };
      store.edit((doc) => {
        for (const id of ids) updatePhysicalWire(doc, id, patch);
      }, "wire-editor-batch");
      close();
    });
    void focusWhenReady(property);
  }

  async function deleteSelected(): Promise<void> {
    const ids = selectedIds();
    const hadFocus = app.schematic.focusedWire;
    if (await deleteWiresFlow(app, ids, () => content.isConnected)) {
      if (hadFocus && ids.includes(hadFocus) && app.schematic.focusedWire === hadFocus) focusOnSheet(null);
    }
  }

  const search = createInput({ type: "search" }, document);
  const filter = createSelect([], "all", {}, document);
  const contactFilter = createSelect([], "", {}, document);
  const sort = select(SORT_FIELDS);
  const filters = document.createElement("div");
  filters.className = "wire-editor__fields wire-editor__filters";
  filters.append(
    field("wire.editor.search", search),
    field("wire.editor.filter", filter),
    field("wire.editor.contactFilter", contactFilter),
    field("wire.editor.sort", sort),
  );
  search.addEventListener("input", () => refreshRows());
  filter.addEventListener("change", () => refreshRows());
  contactFilter.addEventListener("change", () => refreshRows());
  sort.addEventListener("change", () => refreshRows());

  function refreshBranchOption(): void {
    if (branch && !app.doc.segments.some(({ id }) => id === branch)) branch = null;
    const value = getSelectValue(filter);
    updateOptions(
      filter,
      FILTERS.map((key) => ({
        value: key,
        label: t(`wire.editor.${key}`),
        disabled: key === "selectedBranch" && branch === null,
      })),
      branch === null && value === "selectedBranch" ? "all" : value || "all",
    );
  }

  function refreshContactFilter(): void {
    contactOptions(contactFilter, sortedContacts(), getSelectValue(contactFilter), t("wire.editor.all"));
  }

  const add = button("wire.editor.add", () => openSingleForm(add));
  const edit = button("wire.editor.edit", () => {
    const wire = activeWire();
    if (wire) openSingleForm(edit, wire);
  });
  const route = button("wire.route.title", () => {
    const wire = activeWire();
    if (wire) openWireRouting(app, wire.id);
  });
  const batch = button("wire.editor.batch", openBatchForm);
  const remove = button("wire.editor.delete", () => void deleteSelected());
  const actions = document.createElement("div");
  actions.className = "stack";
  actions.append(
    add,
    edit,
    route,
    batch,
    remove,
    button("wire.editor.import", () => app.commands.run("wire.import")),
  );
  for (const key of ["", "label", "from", "to", "color", "section", "func", "type"]) {
    const heading = document.createElement("th");
    heading.scope = "col";
    if (key) text(heading, `wire.editor.${key}`);
    head.append(heading);
  }
  content.append(filters, actions, formHost, scroll, empty);

  const trackFocus = (event: FocusEvent): void => {
    const at = event.target;
    focusWithin = isHTMLElement(at) && content.contains(at) ? at : null;
    pendingRowFocus = undefined;
  };
  document.addEventListener("focusin", trackFocus);
  const stopDoc = store.on("doc", ({ reason }) => {
    if (reason === "selection" || reason === "view" || reason === "tool" || reason === "live") return;
    if (!content.isConnected) return;
    branchWires = undefined;
    refreshBranchOption();
    refreshContactFilter();
    refreshContacts?.();
    refreshRows();
  });
  const stopLoad = store.on("load", () => {
    checked.clear();
    focused = null;
    branch = null;
    branchWires = undefined;
    pendingRowFocus = undefined;
    rowFocusRevision++;
    setSelectValue(contactFilter, "");
    refreshContacts = undefined;
    formHost.replaceChildren();
  });
  const stopSelection = store.on("selection", ({ selection }) => {
    if (focusingFromEditor) return;
    const next = selection?.type === "segment" ? selection.id : null;
    if (next === branch) return;
    const filteringByBranch = getSelectValue(filter) === "selectedBranch";
    branch = next;
    branchWires = undefined;
    refreshBranchOption();
    if (filteringByBranch) refreshRows();
  });

  function refreshPresentation(restoreKey?: string): boolean {
    for (const label of content.querySelectorAll<HTMLElement>("[data-wire-text]")) {
      label.textContent = t(label.dataset["wireText"]!);
    }
    for (const control of content.querySelectorAll<InputControl | SelectControl>("[data-wire-label]")) {
      control.label = t(control.dataset["wireLabel"]!);
    }
    for (const control of content.querySelectorAll<SelectControl>("wa-select")) {
      const choices = translatedChoices.get(control);
      if (choices) updateOptions(control, choices());
    }
    refreshBranchOption();
    refreshContactFilter();
    refreshContacts?.();
    return refreshRows(restoreKey);
  }

  return {
    app,
    mount: (host: HTMLElement, request?: WireEditorRequest): boolean => {
      host.append(content);
      const prior = focusWithin;
      const wire = request && app.doc.wires?.find(({ id }) => id === request.wireId);
      const restore = !wire && prior?.isConnected && document.activeElement === document.body;
      const rowFocus = restore && body.contains(prior) ? prior.dataset["wireFocus"] : undefined;
      const restoredFocus = refreshPresentation(rowFocus);
      if (restore && !rowFocus && prior.isConnected) {
        void focusWhenReady(prior, { preventScroll: true });
        return true;
      }
      return restoredFocus;
    },
    refresh: refreshPresentation,
    activate: (request: WireEditorRequest | undefined, restoredFocus: boolean) => {
      const wire = request && app.doc.wires?.find(({ id }) => id === request.wireId);
      if (wire && request) {
        chooseWire(wire.id, false);
        if (request.mode === "section") openSectionForm(wire);
        else openSingleForm(edit, wire, request.mode);
        return;
      }
      if (content.isConnected && !content.contains(document.activeElement) && !restoredFocus)
        void focusWhenReady(search, { preventScroll: true });
    },
    dispose: () => {
      stopDoc();
      stopLoad();
      stopSelection();
      document.removeEventListener("focusin", trackFocus);
    },
  };
}
