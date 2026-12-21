import { t } from "@/i18n";
import { isDesktop } from "@/app/desktop";
import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import { createButton, withControlDocument } from "./form-controls";
import { isComposingKey } from "./focus";
import { icon } from "./icons";
import { openPopup, type PopupHost } from "./popup-host";

/**
 * Floating panels.
 *
 * They replace the sidebar for what cannot be edited straight on the drawing:
 * the check report, plugins, the guide. They are movable, non-modal windows
 * that stay open while work continues on the sheet, which is exactly why they
 * are not dialogs.
 *
 * Every panel has an id: reopening one refreshes the existing window instead of
 * piling up new ones, and the position the user chose is kept for the whole
 * session.
 */

interface OpenPanel {
  root: HTMLElement;
  body: HTMLElement;
  title: HTMLElement;
  close: WaButton;
  closeLabel: Text;
  resize?: HTMLButtonElement;
  titleText: PanelOptions["title"];
  refresh: PanelOptions["refresh"];
  preserveScroll?: boolean;
  onClose: (() => void) | undefined;
}

const panels = new Map<string, OpenPanel>();
interface NativePanel {
  options: PanelOptions;
  popup?: PopupHost;
  body?: HTMLElement;
  ready: boolean;
  cancelled: boolean;
}

const nativePanels = new Map<string, NativePanel>();
const cancelledOpen = new Error("Panel closed before loading");
const positions = new Map<string, { x: number; y: number }>();
const sizes = new Map<string, { width: number; height: number }>();
const PANEL_MARGIN = 8;
let host: HTMLElement | null = null;
let reportOpenError: ((error: unknown) => void) | undefined;
let offsetSeed = 0;

export function initPanels(container: HTMLElement, onOpenError?: (error: unknown) => void): void {
  host = container;
  reportOpenError = onOpenError;
  window.addEventListener("resize", () => {
    for (const [id, { root }] of panels) keepOnScreen(id, root);
  });
}

export interface PanelOptions {
  id: string;
  /** A dynamic title is evaluated again when the interface language changes. */
  title: string | (() => string);
  /** fills the body; called again on every refresh */
  render: (body: HTMLElement) => void;
  /** Update mounted controls in place when the document or language changes. */
  refresh?: (body: HTMLElement) => void;
  /** Called after mounting and activating the window, including on reopen. */
  onOpen?: (body: HTMLElement) => void;
  /** preferred width in pixels */
  width?: number;
  /** allow the user to resize this panel for the current session */
  resizable?: boolean;
  /** Keep the section of a long report the user has scrolled to when it refreshes. */
  preserveScroll?: boolean;
  /** called once when the panel is closed, by whatever means */
  onClose?: () => void;
  /**
   * Where it first appears, unless it has been moved before: the middle of the
   * screen by default, or the top right for a panel that is used while looking
   * at the drawing and so must not sit on top of it.
   */
  dock?: "center" | "top-right";
}

export function isPanelOpen(id: string): boolean {
  return panels.has(id) || nativePanels.has(id);
}

export function closePanel(id: string): void {
  const native = nativePanels.get(id);
  if (native) {
    closeNativePanel(id, native);
    return;
  }
  const panel = panels.get(id);
  if (!panel) return;
  panel.root.remove();
  panels.delete(id);
  panel.onClose?.();
}

export function closeAllPanels(): void {
  for (const id of [...panels.keys(), ...nativePanels.keys()]) closePanel(id);
}

/** Redraws the contents of the open panels: language change, document edit. */
export function refreshPanels(): void {
  for (const id of panels.keys()) refreshPanel(id);
  for (const id of nativePanels.keys()) refreshPanel(id);
}

export function refreshPanel(id: string): void {
  const native = nativePanels.get(id);
  if (native) {
    refreshNativePanel(native);
    return;
  }
  const panel = panels.get(id);
  const render = renderers.get(id);
  if (!panel || !render) return;
  const scroll = panel.body.scrollTop;
  try {
    refreshPanelLabels(panel);
    if (panel.refresh) panel.refresh(panel.body);
    else {
      panel.body.replaceChildren();
      render(panel.body);
    }
    if (panel.preserveScroll) panel.body.scrollTop = scroll;
    requestAnimationFrame(() => keepOnScreen(id, panel.root));
  } catch (err) {
    console.error(`[harness] panel "${id}" threw`, err);
  }
}

function panelTitle(options: PanelOptions): string {
  return typeof options.title === "function" ? options.title() : options.title;
}

function logPanelError(id: string, err: unknown): void {
  if (err !== cancelledOpen) console.error(`[harness] panel "${id}" threw`, err);
}

function closeNativePanel(id: string, panel: NativePanel, alreadyClosed = false): void {
  if (nativePanels.get(id) !== panel) return;
  nativePanels.delete(id);
  if (!alreadyClosed) panel.cancelled = true;
  panel.body?.remove();
  if (!alreadyClosed && panel.popup) {
    void panel.popup.close().catch((err) => logPanelError(id, err));
  }
  panel.options.onClose?.();
}

function refreshNativePanel(panel: NativePanel, reopen = false): void {
  const { options, body, popup } = panel;
  if (!body || !popup) return;
  const scroll = body.scrollTop;
  try {
    const title = panelTitle(options);
    popup.root.setAttribute("aria-label", title);
    void popup.setTitle(title).catch((err) => logPanelError(options.id, err));
    withControlDocument(popup.document, () => {
      if (!reopen && options.refresh) options.refresh(body);
      else {
        body.replaceChildren();
        options.render(body);
      }
    });
    if (options.preserveScroll) body.scrollTop = scroll;
  } catch (err) {
    logPanelError(options.id, err);
  }
}

function activateNativePanel(panel: NativePanel, alreadyShown = false): void {
  const { options, popup, body } = panel;
  if (!popup || !body || !panel.ready || nativePanels.get(options.id) !== panel) return;
  void (alreadyShown ? Promise.resolve() : popup.focus())
    .then(() => {
      if (nativePanels.get(options.id) === panel && panel.options === options)
        withControlDocument(popup.document, () => options.onOpen?.(body));
    })
    .catch((err) => logPanelError(options.id, err));
}

function openNativePanel(options: PanelOptions): void {
  const { id } = options;
  const existing = nativePanels.get(id);
  if (existing) {
    existing.options = options;
    refreshNativePanel(existing, true);
    activateNativePanel(existing);
    return;
  }
  const panel: NativePanel = { options, ready: false, cancelled: false };
  nativePanels.set(id, panel);

  void openPopup(
    {
      kind: "panel",
      panelId: id,
      title: panelTitle(options),
      width: options.width,
      resizable: true,
      dock: options.dock,
    },
    {
      closeRequested: () => {
        if (!panel.popup?.root.inert) closeNativePanel(id, panel);
      },
      closed: () => closeNativePanel(id, panel, true),
    },
    (popup) => {
      if (nativePanels.get(id) !== panel) throw cancelledOpen;
      panel.popup = popup;
      const body = popup.document.createElement("div");
      body.className = "panel__body";
      popup.root.append(body);
      panel.body = body;
      popup.root.setAttribute("aria-label", panelTitle(panel.options));
      popup.root.setAttribute("role", "dialog");
      popup.root.addEventListener("keydown", (ev) => {
        if (canCloseWithEscape(ev, popup.root)) {
          ev.stopPropagation();
          closeNativePanel(id, panel);
        }
      });
      withControlDocument(popup.document, () => panel.options.render(body));
    },
  )
    .then((popup) => {
      if (nativePanels.get(id) !== panel) return;
      panel.ready = true;
      void popup.setTitle(panelTitle(panel.options)).catch((err) => logPanelError(id, err));
      activateNativePanel(panel, true);
    })
    .catch((err) => {
      closeNativePanel(id, panel, true);
      if (!panel.cancelled && err !== cancelledOpen) {
        logPanelError(id, err);
        reportOpenError?.(err);
      }
    });
}

const renderers = new Map<string, (body: HTMLElement) => void>();

function refreshPanelLabels(panel: OpenPanel): void {
  const title = typeof panel.titleText === "function" ? panel.titleText() : panel.titleText;
  panel.title.textContent = title;
  panel.root.setAttribute("aria-label", title);
  const closeLabel = t("panel.close");
  panel.closeLabel.data = closeLabel;
  panel.close.dataset["tip"] = closeLabel;
  if (panel.resize) {
    const resizeLabel = t("panel.resize");
    panel.resize.setAttribute("aria-label", resizeLabel);
    panel.resize.dataset["tip"] = resizeLabel;
  }
}

/** Opens a panel, or brings it to the front and refreshes it if already open. */
export function openPanel(options: PanelOptions): void {
  if (isDesktop) {
    openNativePanel(options);
    return;
  }
  if (!host) return;
  renderers.set(options.id, options.render);

  const existing = panels.get(options.id);
  if (existing) {
    existing.onClose = options.onClose;
    existing.titleText = options.title;
    existing.refresh = options.refresh;
    existing.preserveScroll = options.preserveScroll;
    refreshPanelLabels(existing);
    const scroll = existing.body.scrollTop;
    existing.body.replaceChildren();
    options.render(existing.body);
    if (existing.preserveScroll) existing.body.scrollTop = scroll;
    if (host.lastElementChild !== existing.root) host.appendChild(existing.root); // in primo piano
    requestAnimationFrame(() => keepOnScreen(options.id, existing.root));
    options.onOpen?.(existing.body);
    return;
  }

  const root = document.createElement("section");
  root.className = "panel";
  root.setAttribute("role", "dialog");
  if (options.width) root.style.width = `${options.width}px`;

  const header = document.createElement("header");
  header.className = "panel__head";

  const title = document.createElement("h2");
  title.className = "panel__title";

  const close = createButton("", { appearance: "plain" });
  close.className = "panel__close";
  const closeIcon = icon("close", 13);
  closeIcon.setAttribute("slot", "start");
  const closeLabel = document.createTextNode("");
  close.append(closeIcon, closeLabel);
  close.addEventListener("click", () => closePanel(options.id));

  header.append(title, close);

  const body = document.createElement("div");
  body.className = "panel__body";
  root.append(header, body);
  let resize: HTMLButtonElement | undefined;
  if (options.resizable) {
    root.classList.add("panel--resizable");
    const fromLeft = options.dock === "top-right";
    if (fromLeft) root.classList.add("panel--resize-left");
    const footer = document.createElement("div");
    footer.className = "panel__resize-bar";
    resize = document.createElement("button");
    resize.type = "button";
    resize.className = "panel__resize";
    footer.append(resize);
    root.append(footer);
    const savedSize = sizes.get(options.id);
    if (savedSize) applySize(root, savedSize);
    makeResizable(options.id, root, resize, fromLeft);
  }
  const panel: OpenPanel = {
    root,
    body,
    title,
    close,
    closeLabel,
    ...(resize ? { resize } : {}),
    titleText: options.title,
    refresh: options.refresh,
    preserveScroll: options.preserveScroll,
    onClose: options.onClose,
  };
  refreshPanelLabels(panel);
  options.render(body);

  host.appendChild(root);
  panels.set(options.id, panel);

  // position: the one chosen before, otherwise the centre of the screen, with
  // a small offset if another panel is already sitting there
  const saved = positions.get(options.id);
  const box = root.getBoundingClientRect();
  const shift = panels.size > 1 ? (offsetSeed % 4) * 26 : 0;
  offsetSeed++;
  const corner = options.dock === "top-right";
  const barBottom = document.querySelector("#topbar")?.getBoundingClientRect().bottom ?? 0;
  const startX =
    saved?.x ?? (corner ? window.innerWidth - box.width - 16 : (window.innerWidth - box.width) / 2 + shift);
  const startY = saved?.y ?? (corner ? barBottom + 12 : (window.innerHeight - box.height) / 2 + shift);
  place(root, startX, startY);
  requestAnimationFrame(() => keepOnScreen(options.id, root));

  makeDraggable(root, header, (x, y) => positions.set(options.id, { x, y }));

  root.addEventListener("keydown", (ev) => {
    // Let an open WA select dismiss its own popup before closing the panel.
    if (canCloseWithEscape(ev, root)) {
      ev.stopPropagation();
      closePanel(options.id);
    }
  });
  options.onOpen?.(body);
}

function canCloseWithEscape(ev: KeyboardEvent, root: HTMLElement): boolean {
  return (
    ev.key === "Escape" &&
    !ev.defaultPrevented &&
    !isComposingKey(ev) &&
    !root.querySelector("wa-select[open]")
  );
}

function keepOnScreen(id: string, root: HTMLElement): void {
  if (!root.isConnected) return;
  const saved = sizes.get(id);
  if (saved && root.classList.contains("panel--resizable")) applySize(root, saved);
  place(root, Number.parseFloat(root.style.left), Number.parseFloat(root.style.top));
}

function place(root: HTMLElement, x: number, y: number): void {
  const box = root.getBoundingClientRect();
  const maxX = Math.max(PANEL_MARGIN, window.innerWidth - box.width - PANEL_MARGIN);
  const maxY = Math.max(PANEL_MARGIN, window.innerHeight - box.height - PANEL_MARGIN);
  root.style.left = `${Math.min(Math.max(PANEL_MARGIN, x), maxX)}px`;
  root.style.top = `${Math.min(Math.max(PANEL_MARGIN, y), maxY)}px`;
}

/** Clamp the displayed size without changing the user's preferred dimensions. */
function fitSize(value: number, minimum: number, available: number): number {
  return Math.min(Math.max(value, minimum), Math.max(1, available));
}

function applySize(root: HTMLElement, size: { width: number; height: number }): void {
  root.classList.add("panel--resized");
  root.style.width = `${fitSize(size.width, 320, window.innerWidth - 2 * PANEL_MARGIN)}px`;
  root.style.height = `${fitSize(size.height, 200, window.innerHeight - 2 * PANEL_MARGIN)}px`;
}

function makeResizable(id: string, root: HTMLElement, handle: HTMLButtonElement, fromLeft: boolean): void {
  const resizeTo = (width: number, height: number): void => {
    const box = root.getBoundingClientRect();
    const nextWidth =
      width === box.width
        ? box.width
        : fitSize(
            width,
            320,
            fromLeft ? box.right - PANEL_MARGIN : window.innerWidth - box.left - PANEL_MARGIN,
          );
    const nextHeight =
      height === box.height ? box.height : fitSize(height, 200, window.innerHeight - box.top - PANEL_MARGIN);
    const widthChanged = nextWidth !== box.width;
    const heightChanged = nextHeight !== box.height;
    if (!widthChanged && !heightChanged) return;

    // Resizing one axis after the viewport shrank preserves the other axis's
    // preferred size. A later viewport expansion can restore it.
    const saved = sizes.get(id);
    const size = {
      width: widthChanged ? nextWidth : (saved?.width ?? box.width),
      height: heightChanged ? nextHeight : (saved?.height ?? box.height),
    };
    sizes.set(id, size);
    applySize(root, size);
    place(root, fromLeft ? box.right - root.getBoundingClientRect().width : box.left, box.top);
    if (fromLeft)
      positions.set(id, { x: Number.parseFloat(root.style.left), y: Number.parseFloat(root.style.top) });
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const box = root.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent): void => {
      if (e.pointerId !== event.pointerId) return;
      resizeTo(
        box.width + (fromLeft ? -1 : 1) * (e.clientX - event.clientX),
        box.height + e.clientY - event.clientY,
      );
    };
    const stop = (e: PointerEvent): void => {
      if (e.pointerId !== event.pointerId) return;
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", stop);
  });

  handle.addEventListener("keydown", (ev) => {
    if (isComposingKey(ev)) return;
    const step = 16;
    const dx = ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0;
    const dy = ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0;
    if (!dx && !dy) return;
    ev.preventDefault();
    ev.stopPropagation();
    const box = root.getBoundingClientRect();
    resizeTo(box.width + (fromLeft ? -dx : dx), box.height + dy);
  });
}

/** Drag by the header: a panel must never cover what is being worked on. */
function makeDraggable(
  root: HTMLElement,
  handle: HTMLElement,
  onMoved: (x: number, y: number) => void,
): void {
  handle.addEventListener("pointerdown", (ev) => {
    if ((ev.target as HTMLElement).closest(".panel__close")) return;
    ev.preventDefault();
    const box = root.getBoundingClientRect();
    const dx = ev.clientX - box.left;
    const dy = ev.clientY - box.top;
    handle.setPointerCapture(ev.pointerId);

    const move = (e: PointerEvent): void => place(root, e.clientX - dx, e.clientY - dy);
    const stop = (): void => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      onMoved(Number.parseFloat(root.style.left), Number.parseFloat(root.style.top));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  });
}
