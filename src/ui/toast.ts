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
import type WaDialog from "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import type WaToastItem from "@awesome.me/webawesome/dist/components/toast-item/toast-item.js";

const DEFAULT_DURATION = 3200;
/** Errors stay longer: they are meant to be read, not just glimpsed. */
const ERROR_DURATION = 5200;
/** Past this count the messages cover each other and become unreadable. */
const MAX_VISIBLE = 4;
const FADE_MS = 160;

export function createToasts(host: HTMLElement): ToastApi {
  /** Messages still alive, oldest first. */
  const live: WaToastItem[] = [];
  const timers = new Map<WaToastItem, number>();

  const supportsPopover = typeof host.showPopover === "function";
  const closePopover = (): void => {
    if (supportsPopover && host.matches(":popover-open")) host.hidePopover();
  };
  const placeHost = (): void => {
    // WA dialogs use native showModal(), so an ordinary fixed sibling cannot
    // appear above them regardless of z-index. Keep the same live region in
    // the current modal's flat tree and lift it out of the scrollable body.
    const modal = host.childElementCount
      ? Array.from(document.querySelectorAll<WaDialog>("wa-dialog"))
          .reverse()
          .find((dialog) => dialog.dialog?.open)
      : undefined;
    const parent = modal ?? document.body;
    if (host.parentNode !== parent) {
      closePopover();
      parent.appendChild(host);
    }
    if (modal && supportsPopover) {
      host.setAttribute("popover", "manual");
      if (!host.matches(":popover-open")) host.showPopover();
    } else {
      closePopover();
      host.removeAttribute("popover");
    }
  };
  const isModalEvent = (event: Event): boolean =>
    event.target instanceof Element && event.target.localName === "wa-dialog";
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
    el.remove();
    placeHost();
  };

  const drop = (el: WaToastItem): boolean => {
    const index = live.indexOf(el);
    if (index >= 0) live.splice(index, 1);
    const timer = timers.get(el);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.delete(el);
    }
    return index >= 0;
  };

  const dismiss = (el: WaToastItem, animate: boolean): boolean => {
    if (!drop(el)) return false;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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

    const el = document.createElement("wa-toast-item");
    el.className = options?.action ? "app-toast app-toast--action" : "app-toast";
    el.variant = kind === "error" ? "danger" : "neutral";
    el.size = "s";
    // Keep the app's timing rather than WA's hover/focus-resetting countdown.
    // The existing status region also announces each message exactly once.
    el.duration = 0;
    el.textContent = message;
    el.addEventListener("wa-hide", (event) => {
      if (event.target === el) drop(el);
    });
    el.addEventListener("wa-after-hide", (event) => {
      if (event.target === el) queueMicrotask(placeHost);
    });

    const action = options?.action;
    if (action) {
      // the container ignores the pointer so a message never sits in the way of
      // the drawing; one that asks to be clicked has to take it back
      const button = createButton(action.label, { variant: "brand", appearance: "accent" });
      button.className = "app-toast__action";
      button.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (dismiss(el, false)) action.run();
      });
      el.append(button);
      // clicking the message itself is how it is sent away unanswered
      el.addEventListener("click", () => dismiss(el, true));
    }

    host.append(el);
    live.push(el);

    // The oldest make way at once, with no fade: otherwise the stack would sit
    // still for the length of the animation.
    while (host.childElementCount > MAX_VISIBLE) {
      const oldest = host.firstElementChild as WaToastItem | null;
      if (!oldest) break;
      drop(oldest);
      // Include a message awaiting the end of its existing fade in the cap.
      oldest.remove();
    }
    placeHost();

    // a message offering something waits to be answered rather than timing out
    if (action) return;
    timers.set(
      el,
      window.setTimeout(() => dismiss(el, true), duration),
    );
  };

  return {
    show,
    error: (message: string): void => show(message, { kind: "error" }),
  };
}
