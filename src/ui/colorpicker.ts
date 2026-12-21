import { WIRE_PALETTE, colorsOf, wireColorOf } from "@/core/colors";
import type { WireColor } from "@/core/colors";
import { getLocale, t } from "@/i18n";
import { setTip } from "@/ui/tooltip";
import { openDialog } from "./dialogs";
import { createInput, focusWhenReady, textValue } from "./form-controls";

/**
 * Wire colour picker.
 *
 * In a harness the colour is not a free tint but a code: the palette is the
 * standard one (IEC 60757 / DIN 47002) and a wire can have a base and a tracer.
 * The order of the two bands tells "white/yellow" from "yellow/white", so the
 * picker keeps them apart instead of listing every combination.
 *
 * A free-text field remains, for non-standard cases and for documents that were
 * already written.
 */

/** Colour name in the interface language: this is the text written into the cell. */
export function wireColorName(c: WireColor): string {
  const locale = getLocale();
  if (locale === "ru") return c.ru;
  return locale === "en" ? c.en : c.it;
}

/** Readable label with the code, for the button and the tooltips. */
export const wireColorLabel = (c: WireColor): string => `${wireColorName(c)} · ${c.code}`;

/** Splits a written value into base and tracer, where they can be recognized. */
export function splitWireColor(value: string): { base?: WireColor; trace?: WireColor; free: boolean } {
  const bands = colorsOf(value);
  if (bands && bands.length <= 2) {
    const [base, trace] = bands.map(wireColorOf);
    if (base && (bands.length === 1 || trace)) {
      return { base, ...(trace ? { trace } : {}), free: false };
    }
  }
  const parts = value
    .split(/[,/+]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return { free: false };
  const base = parts[0] ? wireColorOf(parts[0]) : undefined;
  const trace = parts[1] ? wireColorOf(parts[1]) : undefined;
  // "free" when the text cannot be rebuilt from the palette
  const free = !base || parts.length > 2 || (parts.length === 2 && !trace);
  return { ...(base ? { base } : {}), ...(trace ? { trace } : {}), free };
}

const compose = (base: WireColor | null, trace: WireColor | null): string =>
  base ? (trace ? `${wireColorName(base)}/${wireColorName(trace)}` : wireColorName(base)) : "";

/** Banded swatch, used both in the button and in the palette entries. */
export function swatch(value: string, width = 26, height = 14, ownerDocument = document): HTMLElement {
  const box = ownerDocument.createElement("span");
  box.className = "swatch";
  box.style.width = `${width}px`;
  box.style.height = `${height}px`;
  const bands = colorsOf(value);
  if (bands) {
    box.style.background =
      bands.length === 1
        ? bands[0]!
        : `linear-gradient(90deg, ${bands
            .map((c, i) => `${c} ${(i * 100) / bands.length}%, ${c} ${((i + 1) * 100) / bands.length}%`)
            .join(", ")})`;
  } else {
    box.classList.add("swatch--empty");
  }
  return box;
}

interface PickerOptions {
  /** element to hand focus back to on close */
  anchor?: HTMLElement | null;
  value: string;
  onPick: (value: string) => void;
}

let closePicker: (() => void) | null = null;
let queuedPicker: PickerOptions | null = null;

export function closeColorPicker(): void {
  queuedPicker = null;
  closePicker?.();
}

/**
 * Opens the palette in the centre of the screen.
 *
 * It is not anchored to the cell: tables can sit anywhere on the sheet at any
 * scale, and a window that jumps from one corner to another has to be hunted
 * for every time. In the centre it is always where you expect it.
 */
export function openColorPicker(options: PickerOptions): void {
  if (closePicker) {
    // Let the old dialog finish restoring focus before mounting its replacement.
    queuedPicker = options;
    closePicker();
    return;
  }

  let cancel: (() => void) | undefined;
  let closeRequested = false;
  closePicker = () => {
    closeRequested = true;
    cancel?.();
  };
  void openDialog<void>({
    title: t("color.picker.title"),
    width: 420,
    height: 460,
    confirmLabel: t("dialog.ok"),
    confirmValue: () => undefined,
    cancelValue: () => undefined,
    fillBody: (body, _submit, dismiss) => {
      cancel = dismiss;
      const focus = renderColorPicker(body, options);
      if (closeRequested) dismiss();
      return focus;
    },
  })
    .catch((err: unknown) => console.error("[harness] failed to open the wire colour picker", err))
    .finally(() => {
      closePicker = null;
      const next = queuedPicker;
      queuedPicker = null;
      if (next) openColorPicker(next);
      else void focusWhenReady(options.anchor ?? null, { preventScroll: true });
    });
}

function renderColorPicker(panel: HTMLElement, { value, onPick }: PickerOptions): HTMLElement | null {
  const doc = panel.ownerDocument;
  const current = splitWireColor(value);
  let base: WireColor | null = current.base ?? null;
  let trace: WireColor | null = current.trace ?? null;

  const preview = doc.createElement("div");
  preview.className = "picker__preview";
  const freeInput = createInput({ label: t("color.picker.free"), value }, doc);
  const updateCells: Array<() => void> = [];

  const renderSelection = (raw: string, free: boolean): void => {
    preview.replaceChildren();
    const text = free ? raw : compose(base, trace);
    preview.appendChild(swatch(raw, 34, 16, doc));
    const label = doc.createElement("span");
    label.textContent = text || t("color.picker.empty");
    preview.appendChild(label);
    updateCells.forEach((update) => update());
  };

  const section = (
    labelKey: string,
    selected: () => WireColor | null,
    pick: (c: WireColor | null) => void,
  ): HTMLElement => {
    const wrap = doc.createElement("div");
    const title = doc.createElement("div");
    title.className = "picker__label";
    title.textContent = t(labelKey);
    wrap.appendChild(title);

    const grid = doc.createElement("div");
    grid.className = "picker__grid";
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", t(labelKey));

    const cell = (color: WireColor | null): HTMLButtonElement => {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "picker__cell";
      const label = color ? wireColorLabel(color) : t("color.picker.none");
      // data-tip and not title: the native tooltip is slow, cannot be styled
      // and never appears on touch, which is where this palette is used most
      setTip(b, label);
      b.setAttribute("aria-label", label);
      if (color) {
        b.appendChild(swatch(color.it, 22, 14, doc));
        const code = doc.createElement("span");
        code.className = "picker__code";
        code.textContent = color.code;
        b.appendChild(code);
      } else {
        b.textContent = "-";
      }
      updateCells.push(() => {
        const active = selected() === color;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      b.addEventListener("click", () => {
        pick(color);
        const raw = compose(base, trace);
        freeInput.value = raw;
        renderSelection(raw, false);
        onPick(raw);
      });
      return b;
    };

    grid.appendChild(cell(null));
    for (const color of WIRE_PALETTE) grid.appendChild(cell(color));
    wrap.appendChild(grid);
    return wrap;
  };

  panel.appendChild(preview);
  panel.appendChild(
    section(
      "color.picker.base",
      () => base,
      (c) => {
        base = c;
        if (!c) trace = null;
      },
    ),
  );
  panel.appendChild(
    section(
      "color.picker.trace",
      () => trace,
      (c) => {
        trace = c;
      },
    ),
  );

  // free field: for non-standard codes and for documents already written
  const freeWrap = doc.createElement("div");
  freeWrap.className = "picker__free";
  freeInput.addEventListener("input", () => {
    const raw = textValue(freeInput);
    const parsed = splitWireColor(raw);
    base = parsed.base ?? null;
    trace = parsed.trace ?? null;
    renderSelection(raw, parsed.free);
    onPick(raw);
  });
  freeWrap.appendChild(freeInput);
  panel.appendChild(freeWrap);
  renderSelection(value, current.free);
  return panel.querySelector<HTMLElement>(".picker__cell");
}

/**
 * Any colour at all, through the one the operating system already provides.
 *
 * The palette above is for wires, where a colour is a name from a fixed list
 * and often two of them; a label is not a wire and takes a single free colour,
 * so what it needs is a colour picker and not a wire palette. The browser has
 * one built in, it works offline and it costs no dependency, which is the
 * standing rule here.
 *
 * The control itself is never seen: it exists to be opened. It goes as soon as
 * a colour is chosen, and if the picker is dismissed instead it goes on the way
 * back: a cancelled pick fires nothing, so waiting for one would leave it in
 * the page for good.
 */
export function pickFreeColor(current: string, onPick: (hex: string) => void): void {
  const input = document.createElement("input");
  input.type = "color";
  input.value = /^#[0-9a-f]{6}$/i.test(current.trim()) ? current.trim() : "#e8942a";
  input.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;opacity:0;pointer-events:none";
  document.body.appendChild(input);

  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    window.removeEventListener("focus", onReturn);
    input.remove();
  };
  const onReturn = (): void => {
    // the picker has closed one way or the other; a chosen colour has already
    // been reported by then, so anything left here is a dismissal
    window.setTimeout(finish, 300);
  };

  input.addEventListener("change", () => {
    onPick(input.value);
    finish();
  });
  window.addEventListener("focus", onReturn);
  input.click();
}
