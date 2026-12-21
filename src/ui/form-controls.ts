import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import type WaInput from "@awesome.me/webawesome/dist/components/input/input.js";
import type WaTextarea from "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import type WaSelect from "@awesome.me/webawesome/dist/components/select/select.js";
import type WaCheckbox from "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import type WaOption from "@awesome.me/webawesome/dist/components/option/option.js";

let controlDocument: Document | undefined;

/** Use the custom element registry of the window in which controls will mount.
 * This scope covers synchronous builders. Event handlers and async builders
 * can pass the containing element's ownerDocument directly to each factory. */
export function withControlDocument<T>(ownerDocument: Document, build: () => T): T {
  const previous = controlDocument;
  controlDocument = ownerDocument;
  try {
    return build();
  } finally {
    controlDocument = previous;
  }
}

type ButtonOptions = Partial<Pick<WaButton, "variant" | "appearance" | "size" | "disabled" | "type">>;

export function createButton(
  label: string,
  options: ButtonOptions = {},
  ownerDocument = controlDocument ?? document,
): WaButton {
  const control = ownerDocument.createElement("wa-button");
  Object.assign(control, { type: "button", size: "s" }, options);
  control.textContent = label;
  return control;
}

type InputOptions = Partial<
  Pick<
    WaInput,
    | "label"
    | "hint"
    | "value"
    | "type"
    | "placeholder"
    | "disabled"
    | "readonly"
    | "required"
    | "size"
    | "min"
    | "max"
    | "step"
    | "autocomplete"
    | "inputmode"
    | "pattern"
    | "minlength"
    | "maxlength"
    | "withClear"
  >
>;

export function createInput(
  options: InputOptions = {},
  ownerDocument = controlDocument ?? document,
): WaInput {
  const control = ownerDocument.createElement("wa-input");
  Object.assign(control, { type: "text", size: "s", value: "" }, options);
  return control;
}

type TextareaOptions = Partial<
  Pick<
    WaTextarea,
    | "label"
    | "hint"
    | "value"
    | "placeholder"
    | "disabled"
    | "readonly"
    | "required"
    | "size"
    | "rows"
    | "resize"
    | "minlength"
    | "maxlength"
    | "autocomplete"
  >
>;

export function createTextarea(
  options: TextareaOptions = {},
  ownerDocument = controlDocument ?? document,
): WaTextarea {
  const control = ownerDocument.createElement("wa-textarea");
  Object.assign(control, { size: "s", value: "" }, options);
  return control;
}

/** Read the text exactly as entered, including spaces and an empty value. */
export function textValue(control: WaInput | WaTextarea | HTMLInputElement | HTMLTextAreaElement): string {
  return control.value ?? "";
}

/** A blank number is optional; malformed input must remain invalid rather
 * than turn into a blank value. The native control inside WA renders later. */
export function optionalNumberValue(control: WaInput | HTMLInputElement): number | undefined {
  const native =
    control.localName === "wa-input" ? (control as WaInput).input : (control as HTMLInputElement);
  if (native) {
    if (native.validity.badInput) return NaN;
    return native.value === "" ? undefined : native.valueAsNumber;
  }
  const value = control.value;
  if (value == null || value === "") return undefined;
  if (!/^-?(?:\d+|\d*\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

type CheckboxOptions = Partial<Pick<WaCheckbox, "disabled" | "indeterminate" | "required" | "size" | "hint">>;

export function createCheckbox(
  label: string,
  checked = false,
  options: CheckboxOptions = {},
  ownerDocument = controlDocument ?? document,
): WaCheckbox {
  const control = ownerDocument.createElement("wa-checkbox");
  Object.assign(control, { size: "s", checked }, options);
  control.textContent = label;
  return control;
}

export interface SelectChoice {
  value: string;
  label: string;
  partNumber?: string;
  disabled?: boolean;
}

type SelectOptions = Partial<
  Pick<WaSelect, "label" | "hint" | "size" | "placeholder" | "disabled" | "required" | "withClear">
>;
type SelectEntry = SelectChoice & { token: string };

interface SelectState {
  choices: SelectEntry[];
  value: string;
  placeholder: string;
  nextToken: number;
  revision: number;
}

const selects = new WeakMap<WaSelect, SelectState>();

function selectState(control: WaSelect): SelectState {
  const state = selects.get(control);
  if (!state) throw new Error("Select must be created with createSelect");
  return state;
}

/** WA option values are tokens. The model may contain empty strings or spaces,
 * and a disabled saved choice must still be readable until the user changes it. */
export function createSelect(
  choices: readonly SelectChoice[],
  value?: string,
  options: SelectOptions = {},
  ownerDocument = controlDocument ?? document,
): WaSelect {
  const control = ownerDocument.createElement("wa-select");
  Object.assign(control, { size: "s" }, options);
  const state: SelectState = {
    choices: [],
    value: "",
    placeholder: options.placeholder ?? "",
    nextToken: 0,
    revision: 0,
  };
  selects.set(control, state);
  const readSelection = (): void => {
    const choice = state.choices.find(({ token }) => token === control.value);
    if (!choice) return;
    state.value = choice.value;
    state.revision++;
    control.placeholder = state.placeholder;
  };
  control.addEventListener("input", readSelection);
  control.addEventListener("change", readSelection);
  control.addEventListener("wa-clear", () => {
    state.value = "";
    state.revision++;
    control.placeholder = state.placeholder;
  });
  replaceSelectOptions(control, choices, value ?? choices.find((choice) => !choice.disabled)?.value ?? "");
  return control;
}

export function getSelectValue(control: WaSelect): string {
  return selectState(control).value;
}

export function setSelectValue(control: WaSelect, value: string): void {
  const state = selectState(control);
  const choice = state.choices.find((entry) => entry.value === value);
  state.value = choice?.value ?? "";
  const revision = ++state.revision;
  const apply = (): void => {
    // WA itself omits disabled options from its value. Show the unavailable
    // choice as the placeholder while retaining the real value for the caller.
    control.placeholder = choice?.disabled ? choice.label : state.placeholder;
    control.value = choice?.disabled ? null : (choice?.token ?? null);
  };
  apply();
  // WA refreshes its internal option list on slot change, after this call.
  if (control.isConnected) {
    void control.updateComplete.then(() => {
      if (state.revision === revision) apply();
    });
  }
}

export function replaceSelectOptions(
  control: WaSelect,
  choices: readonly SelectChoice[],
  value = getSelectValue(control),
): void {
  const state = selectState(control);
  const previous = new Map<string, SelectEntry[]>();
  for (const entry of state.choices) {
    const matching = previous.get(entry.value) ?? [];
    matching.push(entry);
    previous.set(entry.value, matching);
  }
  const elements: WaOption[] = [];
  state.choices = choices.map((choice) => {
    const token = previous.get(choice.value)?.shift()?.token ?? `choice-${state.nextToken++}`;
    const option = control.ownerDocument.createElement("wa-option");
    option.value = token;
    option.disabled = choice.disabled === true;
    option.textContent = choice.label;
    if (choice.partNumber) {
      const article = control.ownerDocument.createElement("span");
      article.slot = "end";
      article.textContent = choice.partNumber;
      option.append(article);
      // The selected value and the select's text lookup also identify the article.
      option.label = `${choice.label} · ${choice.partNumber}`;
    }
    elements.push(option);
    return { ...choice, token };
  });
  control.replaceChildren(...elements);
  setSelectValue(control, value);
}

/** WA's public focus method needs the internal control to have rendered. */
export async function focusWhenReady(
  element: HTMLElement | null,
  options?: FocusOptions,
  canFocus: () => boolean = () => true,
): Promise<void> {
  if (!element) return;
  if ("updateComplete" in element) await element.updateComplete;
  if (element.isConnected && !element.closest("[inert]") && !element.hasAttribute("disabled") && canFocus()) {
    element.focus(options);
  }
}
