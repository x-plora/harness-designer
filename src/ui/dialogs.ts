/**
 * The application's modal windows: confirm, ask for text, notify.
 *
 * They replace the native `confirm()`/`prompt()`/`alert()`: they block the page
 * just as those do, but they return a Promise, can be translated and stay
 * inside the application theme. Focus is trapped in the window while it is open
 * and goes back to where it came from on close. Without that, anyone using a
 * keyboard or a screen reader would end up navigating the page underneath.
 */
import type { ChooseOptions, ConfirmOptions, DialogsApi, PromptOptions } from "@/app/context";
import type { Translate } from "@/i18n";
import type WaInput from "@awesome.me/webawesome/dist/components/input/input.js";
import { createButton, createInput, focusWhenReady, textValue } from "./form-controls";
import { deepActiveElement, isActivationEvent, isComposingKey } from "./focus";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "wa-button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "wa-input:not([disabled])",
  "wa-select:not([disabled])",
  "wa-textarea:not([disabled])",
  "wa-checkbox:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Counter for the ids used by aria-labelledby and aria-describedby. */
let idSeed = 0;

export interface DialogConfig<T> {
  title: string;
  confirmLabel: string;
  /** Optional form validity, reevaluated on input and change. */
  canConfirm?(): boolean;
  /** Retained for callers with long bodies. The WA dialog always scrolls its body as needed. */
  scrollBody?: boolean;
  /** For bodies that provide their own actions and keep the title as an accessible label. */
  bodyOnly?: boolean;
  /** absent means a notice-only window, with the confirm button on its own */
  cancelLabel?: string;
  danger?: boolean;
  /** more answers, as buttons between cancel and confirm */
  extra?: { label: string; value: T }[];
  /**
   * Fills the body and returns the element to focus when it opens. `submit`
   * closes the window as the confirm button would, for a body that holds
   * something to click on. `cancel` dismisses even when confirmation is disabled.
   */
  fillBody(body: HTMLElement, submit: () => void, cancel: () => void): HTMLElement | null;
  confirmValue(): T;
  cancelValue(): T;
}

let openDialogs = 0;
const closingDialogs = new Set<Promise<void>>();

/**
 * True while a modal window is open. The keyboard shortcuts consult it: with
 * focus on a confirm button, pressing "B" or Delete must not act on the
 * drawing behind.
 */
export const isDialogOpen = (): boolean => openDialogs > 0;

/** A desktop close must let an accepted action finish hiding and apply its
 * result before flushing the document. An open, uncommitted form never waits. */
export async function waitForClosingDialogs(): Promise<void> {
  while (closingDialogs.size) {
    await Promise.all([...closingDialogs]);
    // Let promise continuations (including a second modal in a multi-step
    // operation) run before the desktop rescans the input lock.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

export function openDialog<T>(config: DialogConfig<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const previous = deepActiveElement();
    const seq = ++idSeed;
    const dialog = document.createElement("wa-dialog");
    dialog.className = "app-dialog";
    dialog.label = config.title;
    dialog.withoutHeader = config.bodyOnly === true;
    dialog.withFooter = !config.bodyOnly;
    dialog.withLabel = !config.bodyOnly;

    const title = document.createElement("span");
    title.className = "dialog__title";
    title.slot = "label";
    title.textContent = config.title;

    const body = document.createElement("div");
    body.className = "dialog__body";
    body.id = `dialog-body-${seq}`;

    const actions = document.createElement("div");
    actions.className = "dialog__actions";
    actions.slot = "footer";

    let result: { value: T } | undefined;
    let settled = false;
    let finishClosing: (() => void) | undefined;
    const closed = new Promise<void>((done) => {
      finishClosing = done;
    });
    const blocked = (): boolean => dialog.inert || dialog.dialog?.inert === true;

    const accept = (value: T): void => {
      result = { value };
      closingDialogs.add(closed);
    };
    const close = (value: T): void => {
      if (result || settled || blocked()) return;
      accept(value);
      dialog.open = false;
    };
    const cancel = (): void => {
      if (!result && !settled && !blocked()) close(config.cancelValue());
    };

    function submit(): void {
      if (result || settled || blocked() || config.canConfirm?.() === false) return;
      close(config.confirmValue());
    }

    const initialFocus = config.fillBody(body, submit, cancel);

    let confirmButton: ReturnType<typeof createButton> | undefined;
    if (!config.bodyOnly) {
      if (config.cancelLabel !== undefined) {
        const cancelButton = createButton(config.cancelLabel, { variant: "neutral", appearance: "plain" });
        cancelButton.addEventListener("click", cancel);
        actions.append(cancelButton);
      }

      for (const alternative of config.extra ?? []) {
        const button = createButton(alternative.label, { variant: "neutral", appearance: "plain" });
        button.addEventListener("click", () => close(alternative.value));
        actions.append(button);
      }

      const confirm = createButton(config.confirmLabel, {
        variant: config.danger ? "danger" : "brand",
        appearance: config.danger ? "plain" : "accent",
      });
      confirm.addEventListener("click", submit);
      if (config.canConfirm) {
        const updateConfirm = (): void => {
          confirm.disabled = config.canConfirm?.() === false;
        };
        body.addEventListener("input", updateConfirm);
        body.addEventListener("change", updateConfirm);
        updateConfirm();
      }
      actions.append(confirm);
      confirmButton = confirm;
    }

    // WA's native dialog owns the focus trap and Escape. Its select options
    // may use a document-level keyboard listener, so their events can bubble.
    dialog.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (blocked() || result) {
        ev.stopPropagation();
        ev.preventDefault();
        return;
      }
      if (isComposingKey(ev) || ev.defaultPrevented) {
        if (ev.key === "Escape" || isComposingKey(ev)) ev.stopPropagation();
        return;
      }
      if (
        ev.key === "Enter" &&
        !ev.altKey &&
        !ev.ctrlKey &&
        !ev.metaKey &&
        !isActivationEvent(ev) &&
        ev.composedPath().some((target) => target instanceof HTMLInputElement)
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        submit();
      }
    });

    dialog.addEventListener("wa-hide", (event) => {
      // Select menus and other WA controls emit events with the same names.
      if (event.target !== dialog || result) return;
      if (blocked()) {
        event.preventDefault();
        return;
      }
      accept(config.cancelValue());
    });

    const remove = (): void => {
      settled = true;
      openDialogs--;
      dialog.remove();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
    const finish = (): void => {
      closingDialogs.delete(closed);
      finishClosing?.();
    };
    const settle = (): void => {
      if (settled) return;
      const value = result ? result.value : config.cancelValue();
      remove();
      resolve(value);
      finish();
    };
    dialog.addEventListener("wa-after-hide", (event) => {
      if (event.target === dialog) settle();
    });

    if (config.bodyOnly) dialog.append(body);
    else dialog.append(title, body, actions);
    const firstEnabled = (): HTMLElement | undefined =>
      Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(
        (element) =>
          !element.closest("[hidden]") &&
          !element.hasAttribute("disabled") &&
          (element.tabIndex >= 0 || element.localName.startsWith("wa-")),
      );
    const toFocus =
      initialFocus ?? (!confirmButton || confirmButton.disabled ? firstEnabled() : confirmButton);
    toFocus?.setAttribute("autofocus", "");
    openDialogs++;
    document.body.append(dialog);

    void (async () => {
      // Mount closed so WA runs its normal show lifecycle after the first render.
      await dialog.updateComplete;
      // Programmatic dismissal can arrive before the first render. There is
      // no native hide event for a dialog that has never been opened.
      if (result) {
        settle();
        return;
      }
      const native = dialog.dialog;
      if (!initialFocus && (body.textContent ?? "").trim()) {
        native.ariaDescribedByElements = [body];
      }

      // Preserve the original pointer gesture: both press and release must be
      // outside the panel. WA's built-in light-dismiss acts on press alone.
      let pointer: number | null = null;
      const outside = (ev: PointerEvent): boolean => {
        if (ev.target !== native) return false;
        const bounds = native.getBoundingClientRect();
        return (
          ev.clientX < bounds.left ||
          ev.clientX > bounds.right ||
          ev.clientY < bounds.top ||
          ev.clientY > bounds.bottom
        );
      };
      native.addEventListener(
        "pointerdown",
        (ev) => {
          pointer = outside(ev) ? ev.pointerId : null;
          if (pointer !== null) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
          }
        },
        true,
      );
      native.addEventListener(
        "pointerup",
        (ev) => {
          if (pointer === ev.pointerId && outside(ev)) cancel();
          pointer = null;
        },
        true,
      );
      native.addEventListener("pointercancel", () => {
        pointer = null;
      });

      dialog.open = true;
      await dialog.updateComplete;
      // The requested open can also be superseded before Lit applies it.
      if (result && !native.open) {
        settle();
        return;
      }
      if (!toFocus || result || blocked()) return;
      await focusWhenReady(toFocus);
      if (toFocus instanceof HTMLInputElement || toFocus.localName === "wa-input") {
        (toFocus as HTMLInputElement | WaInput).select();
      }
    })().catch((err: unknown) => {
      if (settled) return;
      remove();
      reject(err instanceof Error ? err : new Error(String(err)));
      finish();
    });
  });
}

/** A small table of words, the first row being the heading. */
function compareTable(rows: string[][]): HTMLTableElement {
  const table = document.createElement("table");
  table.className = "dialog__compare";
  rows.forEach((cells, r) => {
    const tr = table.insertRow();
    for (const text of cells) {
      const td = document.createElement(r === 0 ? "th" : "td");
      td.textContent = text;
      tr.append(td);
    }
  });
  return table;
}

export function createDialogs(t: Translate): DialogsApi {
  return {
    confirm(options: ConfirmOptions): Promise<boolean> {
      return openDialog<boolean>({
        title: options.title,
        confirmLabel: options.confirmLabel ?? t("dialog.confirm"),
        cancelLabel: options.cancelLabel ?? t("dialog.cancel"),
        danger: options.danger === true,
        fillBody: (body) => {
          body.textContent = options.body;
          return null;
        },
        confirmValue: () => true,
        cancelValue: () => false,
      });
    },

    choose<T>(options: ChooseOptions<T>): Promise<T | null> {
      const [first, ...others] = options.choices;
      if (!first) return Promise.resolve(null);
      return openDialog<T | null>({
        title: options.title,
        confirmLabel: first.label,
        cancelLabel: options.cancelLabel ?? t("dialog.cancel"),
        extra: others,
        fillBody: (body) => {
          const text = document.createElement("p");
          text.textContent = options.body;
          body.append(text);
          if (options.rows?.length) body.append(compareTable(options.rows));
          return null;
        },
        confirmValue: () => first.value,
        cancelValue: () => null,
      });
    },

    prompt(options: PromptOptions): Promise<string | null> {
      let input: WaInput | null = null;
      return openDialog<string | null>({
        title: options.title,
        confirmLabel: t("dialog.ok"),
        cancelLabel: t("dialog.cancel"),
        fillBody: (body) => {
          input = createInput({
            label: options.label,
            value: options.value ?? "",
            autocomplete: "off",
            ...(options.placeholder !== undefined && { placeholder: options.placeholder }),
          });
          body.append(input);
          return input;
        },
        // The value is not trimmed: spaces can be deliberate in a label.
        confirmValue: () => (input ? textValue(input) : null),
        cancelValue: () => null,
      });
    },

    alert(options: { title: string; body: string }): Promise<void> {
      return openDialog<void>({
        title: options.title,
        confirmLabel: t("dialog.ok"),
        fillBody: (body) => {
          body.textContent = options.body;
          return null;
        },
        confirmValue: () => undefined,
        cancelValue: () => undefined,
      });
    },
  };
}
