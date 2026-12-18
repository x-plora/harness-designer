import type { AppContext } from "@/app/context";
import { routeWires } from "@/core/routing";
import type { PhysicalWire, WireContact } from "@/core/types";
import {
  createPhysicalWire,
  removePhysicalWire,
  updatePhysicalWire,
  type WireFields,
} from "@/core/wire-edit";
import { contactLabel } from "@/core/wiring";
import { openPanel } from "./panel";
import { openWireRouting } from "./wire-routing";

const PANEL = "wire-editor";
const PROPERTIES = ["label", "color", "section", "func", "type"] as const;
const SORT_FIELDS = ["label", "from", "to"] as const;
const FILTERS = ["all", "shared", "selectedBranch"] as const;
type Property = (typeof PROPERTIES)[number];
type SortField = (typeof SORT_FIELDS)[number];

let editor: { app: AppContext; show(): void } | undefined;

export function openWireEditor(app: AppContext): void {
  if (editor?.app !== app) editor = createEditor(app);
  editor.show();
}

function createEditor(app: AppContext): NonNullable<typeof editor> {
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
  const rendered = new Map<string, { row: HTMLTableRowElement; button: HTMLButtonElement }>();
  let focused: string | null = null;
  let branch = store.selection?.type === "segment" ? store.selection.id : null;
  let branchWires: Set<string> | undefined;
  let focusingFromEditor = false;
  let focusWithin: HTMLElement | null = null;
  let refreshContacts: (() => void) | undefined;

  function text(el: HTMLElement, key: string): void {
    el.dataset["wireText"] = key;
    el.textContent = t(key);
  }

  function field(key: string, control: HTMLInputElement | HTMLSelectElement): HTMLLabelElement {
    const label = document.createElement("label");
    label.className = "field";
    const caption = document.createElement("span");
    caption.className = "field__label";
    text(caption, key);
    label.append(caption, control);
    return label;
  }

  function select(keys: readonly string[], group = "wire.editor"): HTMLSelectElement {
    const control = document.createElement("select");
    for (const key of keys) {
      const option = new Option("", key);
      text(option, `${group}.${key}`);
      control.append(option);
    }
    return control;
  }

  function button(key: string, action?: () => void): HTMLButtonElement {
    const control = document.createElement("button");
    control.type = action ? "button" : "submit";
    control.className = "btn btn--small";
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

  function chooseWire(id: string): void {
    focused = id;
    for (const [wireId, { row, button: pick }] of rendered) {
      row.classList.toggle("is-active", wireId === id);
      pick.setAttribute("aria-pressed", String(wireId === id));
    }
    updateActions();
    focusOnSheet(id);
  }

  function wiresOnBranch(id: string): Set<string> {
    const ids = new Set<string>();
    for (const { wire, path } of routeWires(app.doc)) {
      if (wire.id && path.includes(id)) ids.add(wire.id);
    }
    return ids;
  }

  function refreshRows(): void {
    const active = document.activeElement;
    const restore =
      active instanceof HTMLElement && body.contains(active) ? active.dataset["wireFocus"] : undefined;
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
    const query = search.value.trim().toLocaleLowerCase();
    const contact = contactFilter.value;
    const routed =
      filter.value === "selectedBranch" && branch ? (branchWires ??= wiresOnBranch(branch)) : undefined;
    const order = sort.value as SortField;
    const valueOf = (wire: PhysicalWire, key: SortField): string =>
      key === "label" ? wire.label : (names.get(wire[key]) ?? "");
    const visible = wires
      .filter((wire) => {
        if (contact && wire.from !== contact && wire.to !== contact) return false;
        if (routed && !routed.has(wire.id)) return false;
        if (filter.value === "shared" && (counts.get(wire.from) ?? 0) < 2 && (counts.get(wire.to) ?? 0) < 2) {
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
      const selectWire = document.createElement("input");
      selectWire.type = "checkbox";
      selectWire.checked = checked.has(wire.id);
      selectWire.dataset["wireFocus"] = `check-${wire.id}`;
      selectWire.setAttribute("aria-label", t("wire.editor.select", { wire: name }));
      selectWire.addEventListener("change", () => {
        if (selectWire.checked) checked.add(wire.id);
        else checked.delete(wire.id);
        updateActions();
      });
      row.insertCell().append(selectWire);

      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "btn btn--small btn--ghost";
      pick.textContent = name;
      pick.dataset["wireFocus"] = `pick-${wire.id}`;
      pick.setAttribute("aria-pressed", String(focused === wire.id));
      pick.addEventListener("click", () => chooseWire(wire.id));
      row.classList.toggle("is-active", focused === wire.id);
      row.insertCell().append(pick);
      for (const value of [from, to, wire.color, wire.section, wire.func, wire.type ?? ""]) {
        row.insertCell().textContent = value;
      }
      rendered.set(wire.id, { row, button: pick });
    }
    updateActions();
    if (restore) {
      for (const control of body.querySelectorAll<HTMLElement>("[data-wire-focus]")) {
        if (control.dataset["wireFocus"] === restore) control.focus({ preventScroll: true });
      }
    }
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
      trigger.focus({ preventScroll: true });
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
    control: HTMLSelectElement,
    contacts: readonly WireContact[],
    value: string,
    emptyLabel = "",
  ): void {
    control.replaceChildren(new Option(emptyLabel, ""));
    for (const contact of contacts) {
      control.add(new Option(contactLabel(contact), contact.id));
    }
    control.value = value;
    if (!control.value) control.selectedIndex = 0;
  }

  function openSingleForm(trigger: HTMLElement, wire?: PhysicalWire): void {
    const { form, fields, commit, close } = openForm(wire ? "wire.editor.edit" : "wire.editor.add", trigger);
    const from = document.createElement("select");
    const to = document.createElement("select");
    const refresh = (fromId: string, toId: string): void => {
      const contacts = sortedContacts();
      contactOptions(from, contacts, fromId);
      contactOptions(to, contacts, toId);
    };
    refreshContacts = () => refresh(from.value, to.value);
    refresh(wire?.from ?? "", wire?.to ?? "");
    from.required = to.required = true;
    fields.append(field("wire.editor.from", from), field("wire.editor.to", to));
    const inputs = new Map<Property, HTMLInputElement>();
    for (const key of PROPERTIES) {
      const input = document.createElement("input");
      input.value = wire?.[key] ?? "";
      inputs.set(key, input);
      fields.append(field(`wire.editor.${key}`, input));
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const values = {
        from: from.value,
        to: to.value,
        label: inputs.get("label")!.value,
        color: inputs.get("color")!.value,
        section: inputs.get("section")!.value,
        func: inputs.get("func")!.value,
        type: inputs.get("type")!.value,
      };
      void saveSingle(values);
    });

    async function saveSingle(values: WireFields): Promise<void> {
      const contacts = new Map((app.doc.contacts ?? []).map((contact) => [contact.id, contact]));
      const fromContact = contacts.get(values.from);
      const toContact = contacts.get(values.to);
      if (!fromContact || !toContact) {
        app.toast.error(t("wire.editor.invalid"));
        return;
      }
      if (fromContact.owner === toContact.owner) {
        app.toast.error(t("toast.rewire.same-connector"));
        return;
      }
      const current = wire ? app.doc.wires?.find(({ id }) => id === wire.id) : undefined;
      if (wire && !current) {
        close();
        return;
      }
      const previous = new Set([current?.from, current?.to]);
      const shared = [fromContact, toContact].filter(
        ({ id }) => !previous.has(id) && app.doc.wires?.some(({ from, to }) => from === id || to === id),
      );
      if (shared.length) {
        commit.disabled = true;
        const accept = await app.dialogs.confirm({
          title: t("wire.editor.sharedTitle"),
          body: t("wire.editor.sharedBody", { contacts: shared.map(contactLabel).join(", ") }),
        });
        commit.disabled = false;
        if (!accept || !form.isConnected) return;
      }
      let id = wire?.id;
      store.edit((doc) => {
        if (id) updatePhysicalWire(doc, id, values);
        else id = createPhysicalWire(doc, values)?.id;
      }, "wire-editor");
      if (!id) {
        app.toast.error(t("wire.editor.invalid"));
        return;
      }
      close();
      chooseWire(id);
    }

    from.focus();
  }

  function openBatchForm(): void {
    const ids = selectedIds();
    if (!ids.length) return;
    const { form, fields, close } = openForm("wire.editor.batch", batch);
    const property = select(PROPERTIES);
    const value = document.createElement("input");
    fields.append(field("wire.editor.batchField", property), field("wire.editor.value", value));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const patch: Partial<WireFields> = { [property.value as Property]: value.value };
      store.edit((doc) => {
        for (const id of ids) updatePhysicalWire(doc, id, patch);
      }, "wire-editor-batch");
      close();
    });
    property.focus();
  }

  async function deleteSelected(): Promise<void> {
    const ids = selectedIds();
    const documentAtPrompt = app.doc;
    if (!ids.length) return;
    const accepted = await app.dialogs.confirm({
      title: t("wire.editor.deleteTitle"),
      body: t("wire.editor.deleteBody", { n: ids.length }),
      danger: true,
    });
    if (!accepted || !content.isConnected || app.doc !== documentAtPrompt) return;
    const hadFocus = focused !== null && ids.includes(focused);
    store.edit((doc) => {
      for (const id of ids) removePhysicalWire(doc, id);
    }, "wire-editor-delete");
    if (hadFocus) focusOnSheet(null);
  }

  const search = document.createElement("input");
  search.type = "search";
  const filter = select(FILTERS);
  const branchOption = filter.options[2]!;
  const contactFilter = document.createElement("select");
  const sort = select(SORT_FIELDS);
  const filters = document.createElement("div");
  filters.className = "wire-editor__fields";
  filters.append(
    field("wire.editor.search", search),
    field("wire.editor.filter", filter),
    field("wire.editor.contactFilter", contactFilter),
    field("wire.editor.sort", sort),
  );
  search.addEventListener("input", refreshRows);
  filter.addEventListener("change", refreshRows);
  contactFilter.addEventListener("change", refreshRows);
  sort.addEventListener("change", refreshRows);

  function refreshBranchOption(): void {
    if (branch && !app.doc.segments.some(({ id }) => id === branch)) branch = null;
    branchOption.disabled = branch === null;
    if (branchOption.disabled && filter.value === branchOption.value) filter.value = "all";
  }

  function refreshContactFilter(): void {
    contactOptions(contactFilter, sortedContacts(), contactFilter.value, t("wire.editor.all"));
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
    focusWithin = at instanceof HTMLElement && content.contains(at) ? at : null;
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
    contactFilter.value = "";
    refreshContacts = undefined;
    formHost.replaceChildren();
  });
  const stopSelection = store.on("selection", ({ selection }) => {
    if (focusingFromEditor) return;
    const next = selection?.type === "segment" ? selection.id : null;
    if (next === branch) return;
    const filteringByBranch = filter.value === branchOption.value;
    branch = next;
    branchWires = undefined;
    refreshBranchOption();
    if (filteringByBranch) refreshRows();
  });

  return {
    app,
    show: () => {
      openPanel({
        id: PANEL,
        title: () => t("wire.editor.title"),
        width: 720,
        render: (host) => {
          host.append(content);
          for (const label of content.querySelectorAll<HTMLElement>("[data-wire-text]")) {
            label.textContent = t(label.dataset["wireText"]!);
          }
          const prior = focusWithin;
          if (prior?.isConnected && document.activeElement === document.body)
            prior.focus({ preventScroll: true });
          refreshBranchOption();
          refreshContactFilter();
          refreshRows();
        },
        onClose: () => {
          stopDoc();
          stopLoad();
          stopSelection();
          document.removeEventListener("focusin", trackFocus);
          editor = undefined;
        },
      });
      if (content.isConnected && !content.contains(document.activeElement))
        search.focus({ preventScroll: true });
    },
  };
}
