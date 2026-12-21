import { desktopBridge, type DesktopPopupRequest } from "@/app/desktop";
import { getLocale, onLocaleChange } from "@/i18n";
import { applyThemeToDocument, onThemeChange, resolvedTheme } from "./theme";

const POPUP_URL = "harness://app/popup.html";
const LOAD_TIMEOUT = 15000;

export interface PopupHost {
  readonly id: string;
  readonly document: Document;
  readonly window: Window & typeof globalThis;
  readonly root: HTMLElement;
  close(): Promise<void>;
  focus(): Promise<void>;
  setTitle(title: string): Promise<void>;
}

interface PopupHandlers {
  closeRequested(): void;
  closed(): void;
}

interface PopupEntry {
  kind: DesktopPopupRequest["kind"];
  host?: PopupHost;
  shown: boolean;
  closed: boolean;
}

const popups = new Map<string, PopupEntry>();
const blockedEntries = new Map<PopupEntry, boolean | undefined>();
const listeners = new Set<() => void>();
let inputBlocked = false;

function notifyDocuments(): void {
  for (const listener of listeners) listener();
}

export function onPopupDocumentsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function popupDocuments(): readonly Document[] {
  return [...popups.values()].flatMap(({ host }) => (host ? [host.document] : []));
}

export function focusedPopupDocument(): Document | undefined {
  return popupDocuments().find((target) => target.hasFocus());
}

/** Modal feedback belongs to the newest visible dialog; otherwise follow the
 * actual keyboard focus when a non-modal panel is active. */
export function activePopupDocument(): Document | undefined {
  const modal = [...popups.values()].reverse().find((entry) => entry.kind === "dialog" && entry.shown);
  return modal?.host?.document ?? focusedPopupDocument();
}

/** Freeze the windows already open (including those being prepared) during a
 * desktop close. A later close-confirmation dialog remains interactive until
 * the owner explicitly rescans the input lock. */
export function setPopupInputBlocked(blocked: boolean, rescan = false): void {
  if (inputBlocked === blocked && !(blocked && rescan)) return;
  inputBlocked = blocked;
  if (blocked) {
    for (const entry of popups.values()) {
      if (!blockedEntries.has(entry)) blockedEntries.set(entry, entry.host?.root.inert);
      if (entry.host) entry.host.root.inert = true;
    }
  } else {
    for (const [entry, inert] of blockedEntries) {
      if (entry.host) entry.host.root.inert = inert ?? false;
    }
    blockedEntries.clear();
  }
}

/** window.open initially exposes about:blank. Only mount after the trusted
 * popup page has loaded its CSS and registered that realm's custom elements. */
async function waitForPopup(child: Window, entry: PopupEntry): Promise<HTMLElement> {
  const deadline = Date.now() + LOAD_TIMEOUT;
  while (Date.now() < deadline) {
    if (entry.closed || child.closed) throw new Error("Popup closed before loading");
    try {
      const target = child.document;
      if (
        target.URL === POPUP_URL &&
        target.readyState === "complete" &&
        target.documentElement.dataset["popupReady"] === "true"
      ) {
        const root = target.getElementById("popup");
        if (root) return root;
      }
    } catch (error) {
      // The WindowProxy can be between documents while its initial navigation
      // commits. Main only allows the application popup URL.
      if (!(error instanceof DOMException) || error.name !== "SecurityError") throw error;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Popup page did not finish loading");
}

/** Render from the owning tab into a same-origin child. All callbacks keep
 * their original document Store and services. A failed native open rejects
 * the operation and releases the reservation in Main. */
export async function openPopup(
  request: Omit<DesktopPopupRequest, "id">,
  handlers: PopupHandlers,
  render: (host: PopupHost) => void | Promise<void>,
): Promise<PopupHost> {
  const bridge = desktopBridge?.popups;
  if (!bridge) throw new Error("Desktop popup bridge is unavailable");
  const id = crypto.randomUUID();
  const entry: PopupEntry = { kind: request.kind, shown: false, closed: false };
  const disposers: (() => void)[] = [];
  let closing: Promise<void> | undefined;

  const release = (): void => {
    popups.delete(id);
    blockedEntries.delete(entry);
    for (const dispose of disposers.splice(0)) dispose();
  };
  const finish = (): void => {
    if (entry.closed) return;
    entry.closed = true;
    release();
    handlers.closed();
    notifyDocuments();
  };
  const close = (): Promise<void> => {
    if (entry.closed) return Promise.resolve();
    closing ??= bridge.close(id).then(finish, (error: unknown) => {
      closing = undefined;
      throw error;
    });
    return closing;
  };

  popups.set(id, entry);
  disposers.push(
    bridge.onCloseRequested((requested) => {
      if (requested === id && !entry.closed && !closing) handlers.closeRequested();
    }),
    bridge.onClosed((closed) => {
      if (closed === id) finish();
    }),
  );

  let prepared = false;
  try {
    await bridge.prepare({ ...request, id });
    prepared = true;
    if (entry.closed) throw new Error("Popup closed before opening");
    const child = window.open(POPUP_URL, id) as (Window & typeof globalThis) | null;
    if (!child) throw new Error("Desktop popup window could not be opened");
    const root = await waitForPopup(child, entry);
    const target = root.ownerDocument;
    root.className = request.kind === "dialog" ? "app-dialog" : "panel panel--desktop";
    target.title = request.title;
    const syncLocale = (): void => {
      target.documentElement.lang = getLocale();
    };
    const syncTheme = (): void => applyThemeToDocument(target, resolvedTheme());
    syncLocale();
    syncTheme();
    child.addEventListener("focus", notifyDocuments);
    child.addEventListener("blur", notifyDocuments);
    // Child event listeners live with its Window. Only the subscriptions in
    // the owning tab need removal when Main has destroyed that window.
    disposers.push(onLocaleChange(syncLocale), onThemeChange(syncTheme));
    const host: PopupHost = {
      id,
      document: target,
      window: child,
      root,
      close,
      focus: () => bridge.focus(id),
      setTitle: async (title) => {
        await bridge.setTitle(id, title);
        if (!entry.closed) target.title = title;
      },
    };
    entry.host = host;
    if (blockedEntries.has(entry)) {
      blockedEntries.set(entry, root.inert);
      root.inert = true;
    }
    notifyDocuments();
    await render(host);
    if (closing) await closing;
    else {
      if (entry.closed) throw new Error("Popup closed before showing");
      await bridge.show(id);
      if (entry.closed) throw new Error("Popup closed while showing");
      entry.shown = true;
      notifyDocuments();
    }
    return host;
  } catch (error) {
    try {
      if (prepared) await close();
      else release();
    } catch (cleanupError) {
      release();
      throw new AggregateError([error, cleanupError], "Desktop popup failed to open and close", {
        cause: cleanupError,
      });
    }
    throw error;
  }
}
