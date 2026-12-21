/**
 * Temporary messages at the bottom of the page.
 *
 * The container (#toasts) is already `aria-live="polite"`, so inserting the
 * text is enough for it to be announced. Messages queue up, disappear on their
 * own and are removed from the DOM, so a run of autosaves does not leave dozens
 * of invisible nodes behind.
 */
import type { ToastApi, ToastOptions } from "@/app/context";
import { createButton } from "./form-controls";
import { activePopupDocument, onPopupDocumentsChange } from "./popup-host";
import type WaDialog from "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import type WaToastItem from "@awesome.me/webawesome/dist/components/toast-item/toast-item.js";

const DEFAULT_DURATION = 3200;
/** Errors stay longer: they are meant to be read, not just glimpsed. */
const ERROR_DURATION = 5200;
/** Past this count the messages cover each other and become unreadable. */
const MAX_VISIBLE = 4;
const FADE_MS = 160;

interface Notice {
  message: string;
  kind: NonNullable<ToastOptions["kind"]>;
  action: ToastOptions["action"];
  element?: WaToastItem;
  timer?: number;
}

export function createToasts(host: HTMLElement): ToastApi {
  // Keep the messages and timers in the owner. Web Awesome controls are
  // recreated when feedback moves between windows and their registries.
  const live: Notice[] = [];
  let currentHost = host;

  const closePopover = (): void => {
    if (typeof currentHost.hidePopover === "function" && currentHost.matches(":popover-open"))
      currentHost.hidePopover();
  };
  const placeHost = (): void => {
    // WA dialogs use native showModal(), so an ordinary fixed sibling cannot
    // appear above them regardless of z-index. Keep the same live region in
    // the current modal's flat tree and lift it out of the scrollable body.
    const target = currentHost.ownerDocument;
    const modal = currentHost.childElementCount
      ? Array.from(target.querySelectorAll<WaDialog>("wa-dialog"))
          .reverse()
          .find((dialog) => dialog.dialog?.open)
      : undefined;
    const parent = modal ?? target.body;
    if (currentHost.parentNode !== parent) {
      closePopover();
      parent.appendChild(currentHost);
    }
    if (modal && typeof currentHost.showPopover === "function") {
      currentHost.setAttribute("popover", "manual");
      if (!currentHost.matches(":popover-open")) currentHost.showPopover();
    } else {
      closePopover();
      currentHost.removeAttribute("popover");
    }
  };
  const isModalEvent = (event: Event): boolean => (event.target as Element | null)?.localName === "wa-dialog";
  document.addEventListener(
    "wa-show",
    (event) => {
      if (isModalEvent(event)) queueMicrotask(placeHost);
    },
    true,
  );
  document.addEventListener(
    "wa-after-show",
    (event) => {
      if (isModalEvent(event)) placeHost();
    },
    true,
  );
  document.addEventListener(
    "wa-after-hide",
    (event) => {
      // Capture before the dialog's own handler removes its host. The
      // native dialog is already closed and the next one can take the stack.
      if (isModalEvent(event)) placeHost();
    },
    true,
  );

  const remove = (el: WaToastItem): void => {
    if (el.parentNode !== currentHost) return;
    el.remove();
    placeHost();
  };

  const drop = (notice: Notice): boolean => {
    const index = live.indexOf(notice);
    if (index >= 0) live.splice(index, 1);
    window.clearTimeout(notice.timer);
    delete notice.timer;
    delete notice.element;
    return index >= 0;
  };

  const dismiss = (notice: Notice, animate: boolean): boolean => {
    const el = notice.element;
    if (!el || !drop(notice)) return false;
    const view = el.ownerDocument.defaultView;
    const reduced =
      typeof view?.matchMedia === "function" && view.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduced || typeof el.animate !== "function") {
      remove(el);
      return true;
    }
    const fade = el.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(6px)" }], {
      duration: FADE_MS,
      easing: "ease-in",
      fill: "forwards",
    });
    fade.addEventListener("finish", () => remove(el));
    fade.addEventListener("cancel", () => remove(el));
    return true;
  };

  const render = (notice: Notice): void => {
    const { message, kind, action } = notice;
    const target = currentHost.ownerDocument;
    const el = target.createElement("wa-toast-item");
    notice.element = el;
    el.className = action ? "app-toast app-toast--action" : "app-toast";
    el.variant = kind === "error" ? "danger" : "neutral";
    el.size = "s";
    // Keep the app's timing rather than WA's hover/focus-resetting countdown.
    // The status region announces the new message in its destination window.
    el.duration = 0;
    el.textContent = message;
    el.addEventListener("wa-hide", (event) => {
      if (event.target === el && notice.element === el) drop(notice);
    });
    el.addEventListener("wa-after-hide", (event) => {
      if (event.target === el) queueMicrotask(placeHost);
    });

    if (action) {
      // the container ignores the pointer so a message never sits in the way of
      // the drawing; one that asks to be clicked has to take it back
      const button = createButton(action.label, { variant: "brand", appearance: "accent" }, target);
      button.className = "app-toast__action";
      button.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (notice.element === el && dismiss(notice, false)) action.run();
      });
      el.append(button);
      // clicking the message itself is how it is sent away unanswered
      el.addEventListener("click", () => {
        if (notice.element === el) dismiss(notice, true);
      });
    }
    currentHost.append(el);
  };

  const route = (): void => {
    const target = activePopupDocument() ?? document;
    if (target === currentHost.ownerDocument) return;
    // Retire old controls before rendering replacements. Any queued event
    // from them must be unable to dismiss or execute a still-live action.
    for (const notice of live) delete notice.element;
    currentHost.replaceChildren();
    if (currentHost === host) placeHost();
    else currentHost.remove();

    if (target === document) {
      currentHost = host;
    } else {
      currentHost = target.createElement("div");
      currentHost.id = "toasts";
      currentHost.className = "toasts";
      currentHost.setAttribute("role", "status");
      currentHost.setAttribute("aria-live", "polite");
      target.body.append(currentHost);
    }
    for (const notice of live) render(notice);
    placeHost();
  };
  onPopupDocumentsChange(route);

  const show = (message: string, options?: ToastOptions): void => {
    if (message === "") return;
    const kind = options?.kind ?? "info";
    const requested = options?.duration;
    const duration =
      requested !== undefined && Number.isFinite(requested) && requested > 0
        ? requested
        : kind === "error"
          ? ERROR_DURATION
          : DEFAULT_DURATION;

    route();
    const notice: Notice = { message, kind, action: options?.action };
    live.push(notice);
    render(notice);

    // The oldest make way at once, with no fade: otherwise the stack would sit
    // still for the length of the animation.
    while (currentHost.childElementCount > MAX_VISIBLE) {
      const oldest = currentHost.firstElementChild;
      if (!oldest) break;
      const entry = live.find(({ element }) => element === oldest);
      if (entry) drop(entry);
      // Include a message awaiting the end of its existing fade in the cap.
      oldest.remove();
    }
    placeHost();

    // a message offering something waits to be answered rather than timing out
    if (notice.action) return;
    notice.timer = window.setTimeout(() => dismiss(notice, true), duration);
  };

  return {
    show,
    error: (message: string): void => show(message, { kind: "error" }),
  };
}
