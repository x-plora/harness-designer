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
import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "wa-button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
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
  /** Use Web Awesome actions in the simple confirmation and notice dialogs. */
  webAwesomeActions?: boolean;
  /** Keep the title and actions visible while a long body scrolls. */
  scrollBody?: boolean;
  /** absent means a notice-only window, with the confirm button on its own */
  cancelLabel?: string;
  danger?: boolean;
  /** more answers, as buttons between cancel and confirm */
  extra?: { label: string; value: T }[];
  /**
   * Fills the body and returns the element to focus when it opens. `submit`
   * closes the window as the confirm button would, for a body that holds
   * something to click on.
   */
  fillBody(body: HTMLElement, submit: () => void): HTMLElement | null;
  confirmValue(): T;
  cancelValue(): T;
}

const isWaButton = (target: EventTarget | null): target is WaButton =>
  target instanceof HTMLElement && target.localName === "wa-button";

function focusableInside(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("hidden") && (isWaButton(el) ? !el.disabled : el.tabIndex >= 0),
  );
}

function actionButton(
  label: string,
  style: "plain" | "primary" | "danger",
  webAwesome: boolean | undefined,
): HTMLButtonElement | WaButton {
  if (webAwesome) {
    const button = document.createElement("wa-button");
    button.type = "button";
    button.size = "s";
    button.variant = style === "primary" ? "brand" : style === "danger" ? "danger" : "neutral";
    button.appearance = style === "primary" ? "accent" : "plain";
    button.textContent = label;
    return button;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = style === "plain" ? "btn" : `btn btn--${style}`;
  button.textContent = label;
  return button;
}

let openDialogs = 0;

/**
 * True while a modal window is open. The keyboard shortcuts consult it: with
 * focus on a confirm button, pressing "B" or Delete must not act on the
 * drawing behind.
 */
export const isDialogOpen = (): boolean => openDialogs > 0;

export function openDialog<T>(config: DialogConfig<T>): Promise<T> {
  return new Promise<T>((resolve) => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const seq = ++idSeed;
    openDialogs++;

    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";

    const dialog = document.createElement("div");
    dialog.className = config.scrollBody ? "dialog dialog--scroll-body" : "dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", `dialog-title-${seq}`);

    const title = document.createElement("h3");
    title.className = "dialog__title";
    title.id = `dialog-title-${seq}`;
    title.textContent = config.title;

    const body = document.createElement("div");
    body.className = "dialog__body";
    body.id = `dialog-body-${seq}`;
    const initialFocus = config.fillBody(body, submit);
    // The body describes the window only when it is prose: if it holds a
    // field, that field's label is already the useful part and repeating it is
    // just noise.
    if (!initialFocus && (body.textContent ?? "").trim() !== "") {
      dialog.setAttribute("aria-describedby", body.id);
    }

    const actions = document.createElement("div");
    actions.className = "dialog__actions";

    let closed = false;
    const close = (value: T): void => {
      if (closed) return;
      closed = true;
      openDialogs = Math.max(0, openDialogs - 1);
      backdrop.remove();
      if (previous && previous.isConnected) previous.focus();
      resolve(value);
    };

    function submit(): void {
      if (config.canConfirm?.() === false) return;
      close(config.confirmValue());
    }

    if (config.cancelLabel !== undefined) {
      const cancelButton = actionButton(config.cancelLabel, "plain", config.webAwesomeActions);
      cancelButton.addEventListener("click", () => close(config.cancelValue()));
      actions.append(cancelButton);
    }

    for (const alternative of config.extra ?? []) {
      const button = actionButton(alternative.label, "plain", config.webAwesomeActions);
      button.addEventListener("click", () => close(alternative.value));
      actions.append(button);
    }

    const confirmButton = actionButton(
      config.confirmLabel,
      config.danger ? "danger" : "primary",
      config.webAwesomeActions,
    );
    confirmButton.addEventListener("click", submit);
    if (config.canConfirm) {
      const updateConfirm = (): void => {
        confirmButton.disabled = config.canConfirm?.() === false;
      };
      body.addEventListener("input", updateConfirm);
      body.addEventListener("change", updateConfirm);
      updateConfirm();
    }
    actions.append(confirmButton);

    dialog.addEventListener("keydown", (ev: KeyboardEvent) => {
      // The focused control can handle the key; global drawing shortcuts cannot.
      ev.stopPropagation();
      if (ev.key === "Escape") {
        ev.preventDefault();
        close(config.cancelValue());
        return;
      }
      if (ev.key === "Enter" && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
        // On a button Enter already activates it, so intercepting would confirm
        // even when focus is on cancel.
        const target = ev.target;
        if (
          target instanceof HTMLButtonElement ||
          target instanceof HTMLTextAreaElement ||
          isWaButton(target)
        )
          return;
        ev.preventDefault();
        submit();
        return;
      }
      if (ev.key === "Tab") {
        const items = focusableInside(dialog);
        if (items.length === 0) {
          ev.preventDefault();
          return;
        }
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const at = active ? items.indexOf(active) : -1;
        const last = items.length - 1;
        const index =
          at < 0 ? (ev.shiftKey ? last : 0) : (at + (ev.shiftKey ? -1 : 1) + items.length) % items.length;
        ev.preventDefault();
        items[index]?.focus();
      }
    });

    // Click-outside close, but only when press and release both land on the
    // backdrop; otherwise a drag started in the field would close it.
    let pressedOnBackdrop = false;
    backdrop.addEventListener("pointerdown", (ev: PointerEvent) => {
      pressedOnBackdrop = ev.target === backdrop;
    });
    backdrop.addEventListener("pointerup", (ev: PointerEvent) => {
      const outside = pressedOnBackdrop && ev.target === backdrop;
      pressedOnBackdrop = false;
      if (outside) close(config.cancelValue());
    });

    dialog.append(title, body, actions);
    backdrop.append(dialog);
    document.body.append(backdrop);

    const toFocus = initialFocus ?? (confirmButton.disabled ? focusableInside(dialog)[0] : confirmButton);
    if (!toFocus) return;
    const focusInitial = (): void => {
      if (closed) return;
      toFocus.focus();
      if (toFocus instanceof HTMLInputElement) toFocus.select();
      // A window opened from a pointer press, a double click on the sheet, has
      // focus taken straight back by the browser when the press finishes.
      window.setTimeout(() => {
        if (!closed && !dialog.contains(document.activeElement)) toFocus.focus();
      }, 0);
    };
    // WA's real, focusable button is created in the first shadow DOM update.
    if (isWaButton(toFocus)) void toFocus.updateComplete.then(focusInitial);
    else focusInitial();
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
        webAwesomeActions: true,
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
      let input: HTMLInputElement | null = null;
      return openDialog<string | null>({
        title: options.title,
        confirmLabel: t("dialog.ok"),
        cancelLabel: t("dialog.cancel"),
        fillBody: (body) => {
          const seq = ++idSeed;
          const field = document.createElement("div");
          field.className = "field";
          const label = document.createElement("label");
          label.className = "field__label";
          label.htmlFor = `dialog-input-${seq}`;
          label.textContent = options.label;
          const control = document.createElement("input");
          control.type = "text";
          control.id = `dialog-input-${seq}`;
          control.value = options.value ?? "";
          control.autocomplete = "off";
          if (options.placeholder !== undefined) control.placeholder = options.placeholder;
          field.append(label, control);
          body.append(field);
          input = control;
          return control;
        },
        // The value is not trimmed: spaces can be deliberate in a label.
        confirmValue: () => (input ? input.value : null),
        cancelValue: () => null,
      });
    },

    alert(options: { title: string; body: string }): Promise<void> {
      return openDialog<void>({
        title: options.title,
        confirmLabel: t("dialog.ok"),
        webAwesomeActions: true,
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
