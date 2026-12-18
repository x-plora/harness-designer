import { t } from "@/i18n";
import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import { createButton } from "./form-controls";
import { isComposingKey } from "./focus";
import { icon } from "./icons";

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
  titleText: PanelOptions["title"];
  refresh: PanelOptions["refresh"];
  onClose: (() => void) | undefined;
}

const panels = new Map<string, OpenPanel>();
const positions = new Map<string, { x: number; y: number }>();
let host: HTMLElement | null = null;
let offsetSeed = 0;

export function initPanels(container: HTMLElement): void {
  host = container;
  window.addEventListener("resize", () => {
    for (const { root } of panels.values()) keepOnScreen(root);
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
  /** preferred width in pixels */
  width?: number;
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
  return panels.has(id);
}

export function closePanel(id: string): void {
  const panel = panels.get(id);
  if (!panel) return;
  panel.root.remove();
  panels.delete(id);
  panel.onClose?.();
}

export function closeAllPanels(): void {
  for (const id of [...panels.keys()]) closePanel(id);
}

/** Redraws the contents of the open panels: language change, document edit. */
export function refreshPanels(): void {
  for (const [id, panel] of panels) {
    const render = renderers.get(id);
    if (!render) continue;
    try {
      refreshPanelLabels(panel);
      if (panel.refresh) panel.refresh(panel.body);
      else {
        panel.body.replaceChildren();
        render(panel.body);
      }
      requestAnimationFrame(() => keepOnScreen(panel.root));
    } catch (err) {
      console.error(`[harness] panel "${id}" threw`, err);
    }
  }
}

const renderers = new Map<string, (body: HTMLElement) => void>();

function refreshPanelLabels(panel: OpenPanel): void {
  const title = typeof panel.titleText === "function" ? panel.titleText() : panel.titleText;
  panel.title.textContent = title;
  panel.root.setAttribute("aria-label", title);
  const closeLabel = t("panel.close");
  panel.closeLabel.data = closeLabel;
  panel.close.dataset["tip"] = closeLabel;
}

/** Opens a panel, or brings it to the front and refreshes it if already open. */
export function openPanel(options: PanelOptions): void {
  if (!host) return;
  renderers.set(options.id, options.render);

  const existing = panels.get(options.id);
  if (existing) {
    existing.onClose = options.onClose;
    existing.titleText = options.title;
    existing.refresh = options.refresh;
    refreshPanelLabels(existing);
    existing.body.replaceChildren();
    options.render(existing.body);
    if (host.lastElementChild !== existing.root) host.appendChild(existing.root); // in primo piano
    requestAnimationFrame(() => keepOnScreen(existing.root));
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
  const panel: OpenPanel = {
    root,
    body,
    title,
    close,
    closeLabel,
    titleText: options.title,
    refresh: options.refresh,
    onClose: options.onClose,
  };
  refreshPanelLabels(panel);
  options.render(body);

  root.append(header, body);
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
  requestAnimationFrame(() => keepOnScreen(root));

  makeDraggable(root, header, (x, y) => positions.set(options.id, { x, y }));

  root.addEventListener("keydown", (ev) => {
    // Let an open WA select dismiss its own popup before closing the panel.
    if (
      ev.key === "Escape" &&
      !ev.defaultPrevented &&
      !isComposingKey(ev) &&
      !root.querySelector("wa-select[open]")
    ) {
      ev.stopPropagation();
      closePanel(options.id);
    }
  });
}

function keepOnScreen(root: HTMLElement): void {
  if (!root.isConnected) return;
  place(root, Number.parseFloat(root.style.left), Number.parseFloat(root.style.top));
}

function place(root: HTMLElement, x: number, y: number): void {
  const box = root.getBoundingClientRect();
  const maxX = Math.max(8, window.innerWidth - box.width - 8);
  const maxY = Math.max(8, window.innerHeight - box.height - 8);
  root.style.left = `${Math.min(Math.max(8, x), maxX)}px`;
  root.style.top = `${Math.min(Math.max(8, y), maxY)}px`;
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
