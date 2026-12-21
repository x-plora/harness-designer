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
import { desktopBridge, type DesktopMessageRequest } from "@/app/desktop";
import type { Translate } from "@/i18n";
import type WaInput from "@awesome.me/webawesome/dist/components/input/input.js";
import { createButton, createInput, focusWhenReady, textValue, withControlDocument } from "./form-controls";
import { deepActiveElement, isActivationEvent, isComposingKey, isHTMLInputElement } from "./focus";
import { focusedPopupDocument, openPopup, type PopupHost } from "./popup-host";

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

/** Unique body ids also seed the ids of controls and descriptions inside dialogs. */
let idSeed = 0;

export interface DialogConfig<T> {
  title: string;
  confirmLabel: string;
  /** Initial native window size for forms that need a wider or taller layout. */
  width?: number;
  height?: number;
  /** Optional form validity, reevaluated on input and change. */
  canConfirm?(): boolean;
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
 * result before flushing the document. An open, uncommitted custom form never
 * waits. Native message boxes remain tracked until their IPC reply arrives. */
export async function waitForClosingDialogs(): Promise<void> {
  while (closingDialogs.size) {
    await Promise.all([...closingDialogs]);
    // Let promise continuations (including a second modal in a multi-step
    // operation) run before the desktop rescans the input lock.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

function trackClosing(): () => void {
  let finish!: () => void;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  closingDialogs.add(closed);
  return () => {
    closingDialogs.delete(closed);
    finish();
  };
}

/** Both hosts use the same form callbacks, validity checks and initial focus. */
function buildDialogContent<T>(
  config: DialogConfig<T>,
  root: HTMLElement,
  close: (value: T) => void,
  unavailable: () => boolean,
) {
  const doc = root.ownerDocument;
  const body = doc.createElement("div");
  body.className = "dialog__body";
  body.id = `dialog-body-${++idSeed}`;
  const actions = doc.createElement("div");
  actions.className = "dialog__actions";
  actions.slot = "footer";
  const cancel = (): void => {
    if (!unavailable()) close(config.cancelValue());
  };
  const submit = (): void => {
    if (!unavailable() && config.canConfirm?.() !== false) close(config.confirmValue());
  };
  const initialFocus = config.fillBody(body, submit, cancel);
  let confirmButton: ReturnType<typeof createButton> | undefined;
  if (!config.bodyOnly) {
    if (config.cancelLabel !== undefined) {
      const cancelButton = createButton(config.cancelLabel, { variant: "neutral", appearance: "plain" }, doc);
      cancelButton.addEventListener("click", cancel);
      actions.append(cancelButton);
    }

    for (const alternative of config.extra ?? []) {
      const button = createButton(alternative.label, { variant: "neutral", appearance: "plain" }, doc);
      button.addEventListener("click", () => close(alternative.value));
      actions.append(button);
    }
    const confirm = createButton(
      config.confirmLabel,
      {
        variant: config.danger ? "danger" : "brand",
        appearance: config.danger ? "plain" : "accent",
      },
      doc,
    );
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
  root.append(body);
  if (!config.bodyOnly) root.append(actions);

  // Select options may use document-level keyboard handling. Leave their Escape
  // to the host unless a control has already handled it or is composing text.
  root.addEventListener("keydown", (ev: KeyboardEvent) => {
    if (unavailable()) {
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
      ev.composedPath().some(isHTMLInputElement)
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      submit();
    }
  });

  const firstEnabled = (): HTMLElement | undefined =>
    Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(
      (element) =>
        !element.closest("[hidden]") &&
        !element.hasAttribute("disabled") &&
        (element.tabIndex >= 0 || element.localName.startsWith("wa-")),
    );
  const toFocus = initialFocus ?? (!confirmButton || confirmButton.disabled ? firstEnabled() : confirmButton);
  return { body, initialFocus, toFocus, cancel };
}

async function focusDialogControl(element: HTMLElement, unavailable: () => boolean): Promise<void> {
  await focusWhenReady(element, { preventScroll: true }, () => !unavailable());
  if (!unavailable() && (isHTMLInputElement(element) || element.localName === "wa-input")) {
    (element as HTMLInputElement | WaInput).select();
  }
}

/** Mount the original form in the child document and settle only after Main
 * has closed the native window. A native window failure rejects the caller. */
function openDesktopDialog<T>(config: DialogConfig<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const previous = deepActiveElement(focusedPopupDocument() ?? document);
    let host: PopupHost | undefined;
    let result: { value: T } | undefined;
    let settled = false;
    let shown = false;
    let closing = false;
    let finishClosing: (() => void) | undefined;
    let toFocus: HTMLElement | undefined;
    let cancel = (): void => undefined;
    const unavailable = (): boolean => settled || !!result || host?.root.inert === true;
    openDialogs++;

    const finish = (): void => {
      settled = true;
      openDialogs--;
      try {
        if (previous?.isConnected && !previous.closest("[inert]")) {
          previous.focus({ preventScroll: true });
        }
      } catch (error) {
        console.error("[harness] failed to restore dialog focus", error);
      } finally {
        finishClosing?.();
      }
    };
    const failed = (error: unknown): void => {
      if (settled) return;
      finish();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const closeAccepted = (): void => {
      if (!host || !shown || !result || closing || settled) return;
      const accepted = result.value;
      closing = true;
      void host.close().then(() => {
        if (settled) return;
        finish();
        resolve(accepted);
      }, failed);
    };
    const close = (value: T): void => {
      if (unavailable()) return;
      result = { value };
      finishClosing = trackClosing();
      if (host) host.root.inert = true;
      closeAccepted();
    };

    void openPopup(
      {
        kind: "dialog",
        title: config.title,
        width: config.width ?? 560,
        ...(config.height !== undefined && { height: config.height }),
        resizable: true,
      },
      {
        closeRequested: () => {
          // A previous IPC close failure has already rejected the form. X
          // can remove its unusable window without replaying the result.
          if (settled && host) {
            void host
              .close()
              .catch((error: unknown) => console.error("[harness] failed to close native dialog", error));
          } else {
            cancel();
          }
        },
        closed: () => {
          // openPopup reports the actual error for a window that never showed.
          if (shown && !closing) failed(new Error("Native dialog closed unexpectedly"));
        },
      },
      (popup) => {
        host = popup;
        popup.root.setAttribute("role", "dialog");
        popup.root.setAttribute("aria-label", config.title);
        popup.root.setAttribute("aria-modal", "true");
        const content = withControlDocument(popup.document, () =>
          buildDialogContent(config, popup.root, close, unavailable),
        );
        cancel = content.cancel;
        toFocus = content.toFocus;
        if (!content.initialFocus && (content.body.textContent ?? "").trim()) {
          popup.root.setAttribute("aria-describedby", content.body.id);
        }
        // WA select and dropdown controls dismiss at the document level. Only
        // an Escape that reaches the window unhandled dismisses the form.
        popup.window.addEventListener("keydown", (event) => {
          if (event.key !== "Escape" || event.defaultPrevented || isComposingKey(event)) return;
          if (!unavailable()) {
            event.preventDefault();
            cancel();
          }
        });
      },
    )
      .then(async () => {
        shown = true;
        closeAccepted();
        if (toFocus && !unavailable()) await focusDialogControl(toFocus, unavailable);
      })
      .catch(async (error: unknown) => {
        // openPopup cleans up an unsuccessful mount. If initial focus failed
        // after mounting, close the already visible child as well.
        if (shown && host && !closing) {
          closing = true;
          try {
            await host.close();
          } catch (cleanupError) {
            failed(new AggregateError([error, cleanupError], "Native dialog failed to focus and close"));
            return;
          }
        }
        failed(error);
      });
  });
}

async function nativeMessage<T>(request: DesktopMessageRequest, values: readonly T[]): Promise<T> {
  const bridge = desktopBridge?.popups;
  if (!bridge) throw new Error("Missing native popup bridge");
  openDialogs++;
  // Main keeps the owner blocked during the native message. When the OS
  // releases it, a close request may reach this renderer before the reply.
  const finishClosing = trackClosing();
  try {
    const index = await bridge.message(request);
    if (!Number.isInteger(index) || index < 0 || index >= values.length) {
      throw new Error("Invalid native dialog response");
    }
    // The native box cannot report a choice until its IPC response arrives.
    // Retain accepted replies through the caller's Promise continuations.
    setTimeout(finishClosing, 0);
    return values[index]!;
  } catch (error) {
    finishClosing();
    throw error;
  } finally {
    openDialogs--;
  }
}

export function openDialog<T>(config: DialogConfig<T>): Promise<T> {
  if (desktopBridge) return openDesktopDialog(config);
  return new Promise<T>((resolve, reject) => {
    const previous = deepActiveElement();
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

    let result: { value: T } | undefined;
    let settled = false;
    let finishClosing: (() => void) | undefined;
    const blocked = (): boolean => dialog.inert || dialog.dialog?.inert === true;

    const accept = (value: T): void => {
      result = { value };
      finishClosing = trackClosing();
    };
    const close = (value: T): void => {
      if (result || settled || blocked()) return;
      accept(value);
      dialog.open = false;
    };
    const unavailable = (): boolean => settled || !!result || blocked();
    const { body, initialFocus, toFocus, cancel } = buildDialogContent(config, dialog, close, unavailable);
    if (!config.bodyOnly) dialog.prepend(title);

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
      await focusDialogControl(toFocus, unavailable);
    })().catch((err: unknown) => {
      if (settled) return;
      remove();
      reject(err instanceof Error ? err : new Error(String(err)));
      finish();
    });
  });
}

/** A small table of words, the first row being the heading. */
function compareTable(rows: string[][], doc: Document): HTMLTableElement {
  const table = doc.createElement("table");
  table.className = "dialog__compare";
  rows.forEach((cells, r) => {
    const tr = table.insertRow();
    for (const text of cells) {
      const td = doc.createElement(r === 0 ? "th" : "td");
      td.textContent = text;
      tr.append(td);
    }
  });
  return table;
}

export function createDialogs(t: Translate): DialogsApi {
  return {
    confirm(options: ConfirmOptions): Promise<boolean> {
      const confirmLabel = options.confirmLabel ?? t("dialog.confirm");
      const cancelLabel = options.cancelLabel ?? t("dialog.cancel");
      if (desktopBridge) {
        return nativeMessage(
          {
            title: options.title,
            message: options.body,
            buttons: [confirmLabel, cancelLabel],
            type: options.danger ? "warning" : "question",
            defaultId: 0,
            cancelId: 1,
          },
          [true, false],
        );
      }
      return openDialog<boolean>({
        title: options.title,
        confirmLabel,
        cancelLabel,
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
      const cancelLabel = options.cancelLabel ?? t("dialog.cancel");
      if (desktopBridge && !options.rows?.length) {
        return nativeMessage<T | null>(
          {
            title: options.title,
            message: options.body,
            buttons: [...options.choices.map((choice) => choice.label), cancelLabel],
            type: "question",
            defaultId: 0,
            cancelId: options.choices.length,
          },
          [...options.choices.map((choice) => choice.value), null],
        );
      }
      return openDialog<T | null>({
        title: options.title,
        confirmLabel: first.label,
        cancelLabel,
        extra: others,
        fillBody: (body) => {
          const text = body.ownerDocument.createElement("p");
          text.textContent = options.body;
          body.append(text);
          if (options.rows?.length) body.append(compareTable(options.rows, body.ownerDocument));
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
          input = createInput(
            {
              label: options.label,
              value: options.value ?? "",
              autocomplete: "off",
              ...(options.placeholder !== undefined && { placeholder: options.placeholder }),
            },
            body.ownerDocument,
          );
          body.append(input);
          return input;
        },
        // The value is not trimmed: spaces can be deliberate in a label.
        confirmValue: () => (input ? textValue(input) : null),
        cancelValue: () => null,
      });
    },

    alert(options: { title: string; body: string; scrollable?: boolean }): Promise<void> {
      const confirmLabel = t("dialog.ok");
      if (desktopBridge && !options.scrollable) {
        return nativeMessage(
          {
            title: options.title,
            message: options.body,
            buttons: [confirmLabel],
            type: "info",
            defaultId: 0,
            cancelId: 0,
          },
          [undefined],
        );
      }
      return openDialog<void>({
        title: options.title,
        confirmLabel,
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
