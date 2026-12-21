/**
 * The defaults for new wires, in a floating panel.
 *
 * Wire size, wire type and wire colour: what a wire starts with when it is
 * connected. Each is a starting point only (it fills what is empty and never
 * changes what is written), and each can be left empty.
 */
import type { AppContext } from "@/app/context";
import { setDefaults } from "@/core/defaults";
import { colorsOf } from "@/core/colors";
import { sizesFor, unitLabel, wireUnitOf } from "@/core/wiresize";
import { WIRE_TYPES } from "@/core/wiretype";
import { openColorPicker } from "./colorpicker";
import { createButton } from "./form-controls";
import { isComposingKey } from "./focus";
import { isPanelOpen, openPanel, refreshPanels } from "./panel";

const PANEL_ID = "defaults";

let watching = false;

function field(label: string, control: HTMLElement): { wrap: HTMLElement; caption: HTMLElement } {
  const document = control.ownerDocument;
  const wrap = document.createElement("div");
  wrap.className = "field";
  const text = document.createElement("span");
  text.className = "field__label";
  text.textContent = label;
  wrap.append(text, control);
  return { wrap, caption: text };
}

function option(document: Document, value: string): HTMLOptionElement {
  const item = document.createElement("option");
  item.value = value;
  item.textContent = value;
  return item;
}

function datalist(id: string, values: readonly string[], document: Document): HTMLDataListElement {
  const el = document.createElement("datalist");
  el.id = id;
  for (const value of values) el.append(option(document, value));
  return el;
}

function small(
  label: string,
  onClick: () => void,
  document: Document,
  disabled = false,
): ReturnType<typeof createButton> {
  const b = createButton(label, { variant: "neutral", appearance: "outlined", disabled }, document);
  b.addEventListener("click", onClick);
  return b;
}

/** A text field with the usual values offered; committed when it is left or Enter is pressed. */
function suggested(
  value: string,
  list: string,
  label: string,
  commit: (value: string) => void,
  document: Document,
): HTMLInputElement {
  const el = document.createElement("input");
  el.type = "text";
  el.value = value;
  el.autocomplete = "off";
  el.spellcheck = false;
  el.setAttribute("list", list);
  el.setAttribute("aria-label", label);
  el.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.key === "Enter" && !isComposingKey(ev)) {
      ev.preventDefault();
      el.blur();
    }
  });
  el.addEventListener("change", () => commit(el.value.trim()));
  return el;
}

/** A colour as the swatch the sheet would draw for it, with its name beside it. */
function colourChip(value: string, none: string, document: Document): HTMLElement {
  const chip = document.createElement("span");
  chip.className = "defaults__chip";
  const bands = colorsOf(value);
  if (bands) {
    const swatch = document.createElement("span");
    swatch.className = "defaults__swatch";
    swatch.style.background =
      bands.length > 1
        ? `linear-gradient(90deg, ${bands.map((c, i) => `${c} ${(i * 100) / bands.length}% ${((i + 1) * 100) / bands.length}%`).join(", ")})`
        : (bands[0] ?? "");
    chip.append(swatch);
  }
  chip.append(document.createTextNode(value || none));
  return chip;
}

function render(app: AppContext, body: HTMLElement): () => void {
  const { t } = app;
  const document = body.ownerDocument;
  body.replaceChildren();
  body.classList.add("defaults");
  let doc = app.doc;
  let unit = wireUnitOf(doc);
  let savedSize = doc.defaults?.size ?? "";
  let savedType = doc.defaults?.type ?? "";

  const intro = document.createElement("p");
  intro.className = "small muted";
  intro.textContent = t("defaults.intro");
  body.append(intro);

  const set = (patch: Parameters<typeof setDefaults>[1]): void => {
    app.store.edit((doc) => setDefaults(doc, patch), "defaults");
  };

  const sizeList = datalist(
    "defaults-sizes",
    sizesFor(unit).map((s) => s.label),
    document,
  );
  const typeList = datalist("defaults-types", WIRE_TYPES, document);
  // These native datalists offer standard values and also accept arbitrary text.
  const sizeInput = suggested(
    savedSize,
    sizeList.id,
    t("defaults.size", { unit: unitLabel(unit) }),
    (size) => {
      set({ size });
      sizeInput.value = app.doc.defaults?.size ?? "";
    },
    document,
  );
  const typeInput = suggested(
    savedType,
    typeList.id,
    t("defaults.type"),
    (type) => {
      set({ type });
      typeInput.value = app.doc.defaults?.type ?? "";
    },
    document,
  );
  const sizeField = field(t("defaults.size", { unit: unitLabel(unit) }), sizeInput);
  const typeField = field(t("defaults.type"), typeInput);
  body.append(sizeList, typeList, sizeField.wrap, typeField.wrap);

  const colour = document.createElement("div");
  colour.className = "stack";
  let chip = colourChip(doc.defaults?.color ?? "", t("defaults.none"), document);
  const choose = small(
    t("defaults.choose"),
    () => {
      openColorPicker({
        anchor: choose,
        value: app.doc.defaults?.color ?? "",
        onPick: (color) => set({ color }),
      });
    },
    document,
  );
  const clear = small(t("defaults.clear"), () => set({ color: "" }), document, !doc.defaults?.color);
  colour.append(chip, choose, clear);
  const colorField = field(t("defaults.color"), colour);
  body.append(colorField.wrap);

  return () => {
    const next = app.doc;
    const nextUnit = wireUnitOf(next);
    const nextSize = next.defaults?.size ?? "";
    const nextType = next.defaults?.type ?? "";
    // Keep an unfinished entry through presentation-only refreshes and
    // unrelated edits. Opening another document or changing its defaults
    // replaces the entry with the new model value.
    if (next !== doc || nextUnit !== unit || nextSize !== savedSize) sizeInput.value = nextSize;
    if (next !== doc || nextType !== savedType) typeInput.value = nextType;
    if (nextUnit !== unit) {
      sizeList.replaceChildren(...sizesFor(nextUnit).map((size) => option(document, size.label)));
    }
    doc = next;
    unit = nextUnit;
    savedSize = nextSize;
    savedType = nextType;
    intro.textContent = t("defaults.intro");
    sizeField.caption.textContent = t("defaults.size", { unit: unitLabel(unit) });
    sizeInput.setAttribute("aria-label", sizeField.caption.textContent);
    typeField.caption.textContent = t("defaults.type");
    typeInput.setAttribute("aria-label", typeField.caption.textContent);
    colorField.caption.textContent = t("defaults.color");
    const nextChip = colourChip(doc.defaults?.color ?? "", t("defaults.none"), document);
    chip.replaceWith(nextChip);
    chip = nextChip;
    choose.textContent = t("defaults.choose");
    clear.textContent = t("defaults.clear");
    clear.disabled = !doc.defaults?.color;
  };
}

export function openDefaults(app: AppContext): void {
  let refresh: (() => void) | undefined;
  openPanel({
    id: PANEL_ID,
    title: () => app.t("defaults.title"),
    width: 340,
    render: (body) => {
      refresh = render(app, body);
    },
    refresh: () => refresh?.(),
  });
  // the panel follows the drawing: a change of unit converts the size shown,
  // and an undo puts back what was there
  if (!watching) {
    watching = true;
    app.store.on("doc", ({ reason }) => {
      if (!isPanelOpen(PANEL_ID)) return;
      if (reason === "view" || reason === "selection" || reason === "tool") return;
      refreshPanels();
    });
  }
}
