import { APP_URL } from "./protocol.mjs";

export const POPUP_URL = `${APP_URL}popup.html`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPEN_TIMEOUT = 15000;

function validText(value, limit) {
  return typeof value === "string" && value.length <= limit && !value.includes("\0");
}

export function validatePopupRequest(value) {
  const dimension = (size) => size === undefined || (Number.isFinite(size) && size > 0);
  if (
    !value ||
    typeof value.id !== "string" ||
    !UUID.test(value.id) ||
    !["dialog", "panel"].includes(value.kind) ||
    !validText(value.title, 4096) ||
    !dimension(value.width) ||
    !dimension(value.height) ||
    (value.resizable !== undefined && typeof value.resizable !== "boolean") ||
    (value.dock !== undefined && !["center", "top-right"].includes(value.dock)) ||
    (value.panelId !== undefined &&
      (value.kind !== "panel" || !validText(value.panelId, 512) || !value.panelId))
  ) {
    throw new Error("Invalid popup request");
  }
  const { id, kind, title, width, height, resizable, dock, panelId } = value;
  return { id, kind, title, width, height, resizable, dock, panelId };
}

export function validateMessageRequest(value) {
  const index = (i) => Number.isInteger(i) && i >= 0 && i < value.buttons.length;
  if (
    !value ||
    !validText(value.title, 4096) ||
    !validText(value.message, 65536) ||
    !["info", "warning", "question"].includes(value.type) ||
    !Array.isArray(value.buttons) ||
    !value.buttons.length ||
    value.buttons.length > 32 ||
    !Array.from(value.buttons).every((button) => validText(button, 4096) && button.trim()) ||
    !index(value.defaultId) ||
    !index(value.cancelId)
  ) {
    throw new Error("Invalid message request");
  }
  const { title, message, buttons, type, defaultId, cancelId } = value;
  return { title, message, buttons, type, defaultId, cancelId, noLink: true };
}

/** Native coordinates are DIPs. Refit a saved panel if a monitor was removed. */
export function popupBounds(request, owner, screen, saved) {
  const area = screen.getDisplayMatching(saved ?? owner).workArea;
  const width = Math.min(area.width, Math.max(100, Math.round(saved?.width ?? request.width ?? 520)));
  const height = Math.min(area.height, Math.max(100, Math.round(saved?.height ?? request.height ?? 480)));
  const right = request.dock === "top-right";
  const x = saved?.x ?? owner.x + (right ? owner.width - width - 12 : (owner.width - width) / 2);
  const y = saved?.y ?? owner.y + (right ? 52 : (owner.height - height) / 2);
  return {
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))),
    width,
    height,
  };
}

/** Each record belongs to exactly one editor WebContents. The child has no IPC bridge. */
export function createPopupService({
  screen,
  preload,
  showMessageBox,
  cancelMenu = () => {},
  onUnblocked = () => {},
  platform = process.platform,
}) {
  const owners = new Map();
  const nativeDialogs = new Map();
  const blockedContexts = new Set();

  function state(tab) {
    const owner = owners.get(tab);
    if (!owner || tab.crashed || tab.view.webContents.isDestroyed() || tab.context.window.isDestroyed())
      throw new Error("Editor window is closed");
    return owner;
  }

  function active(tab) {
    return tab.context.activeId === tab.id;
  }

  function records(context) {
    return [...owners.values()].flatMap((owner) =>
      [...owner.windows.values()].filter((record) => record.tab.context === context),
    );
  }

  function topModal(context) {
    return records(context)
      .filter((record) => record.shown && record.request.kind === "dialog")
      .at(-1);
  }

  function nativeParent(context) {
    return nativeDialogs.get(context)?.window;
  }

  function pendingModal(context) {
    return records(context).some((record) => record.request.kind === "dialog" && !record.shown);
  }

  function inputLock(context) {
    const native = nativeParent(context);
    const pending = pendingModal(context);
    const modal = topModal(context)?.window;
    return {
      native,
      allowed: native || pending ? undefined : modal,
      blocked: !!(native || pending || modal),
    };
  }

  function blocked(context) {
    return inputLock(context).blocked;
  }

  function acceptsInput(context, win) {
    const lock = inputLock(context);
    return !lock.blocked || lock.allowed === win;
  }

  function guardKeyboardInput(context, win, contents) {
    if (platform !== "darwin") return;
    // On macOS an unfocusable window can retain keyboard focus. Prevent
    // residual keyboard input while a popup or a native dialog owns input.
    contents.on("before-input-event", (event) => {
      if (!acceptsInput(context, win)) event.preventDefault();
    });
  }

  function parent(tab) {
    const modal = topModal(tab.context);
    if (modal) {
      if (modal.tab !== tab) throw new Error("Another document owns the modal window");
      return modal.window;
    }
    const focused = [...state(tab).windows.values()].find((record) => record.window?.isFocused());
    return focused?.window ?? tab.context.window;
  }

  function sync(context) {
    if (context.window.isDestroyed()) {
      blockedContexts.delete(context);
      return;
    }
    const lock = inputLock(context);
    // The OS owns the enabled state of the immediate native dialog parent.
    // Disable its siblings explicitly, including non-modal document panels.
    const update = (win) => {
      if (win.isDestroyed() || win === lock.native) return;
      const enabled = !lock.blocked || win === lock.allowed;
      if (platform === "darwin") {
        // setEnabled(false) creates a native overlay that can obscure even
        // the child popup. Lock mouse input and focus without that overlay.
        win.setIgnoreMouseEvents(!enabled);
        if (win.isFocusable() !== enabled) win.setFocusable(enabled);
      } else if (win.isEnabled() !== enabled) win.setEnabled(enabled);
    };
    update(context.window);
    for (const record of records(context)) {
      if (record.window) update(record.window);
    }
    if (lock.blocked) blockedContexts.add(context);
    else if (blockedContexts.delete(context)) onUnblocked(context);
  }

  function redirectFocus(context) {
    const modal = inputLock(context).allowed;
    if (modal && !modal.isDestroyed()) modal.focus();
  }

  function notify(record, event) {
    const { tab, request } = record;
    const contents = tab.view.webContents;
    if (!contents.isDestroyed() && !tab.crashed) {
      contents.send(`harness:popups:${event}`, request.id);
    }
  }

  function saveBounds(record) {
    const owner = owners.get(record.tab);
    if (
      record.request.kind === "panel" &&
      record.request.panelId &&
      record.shown &&
      owner?.latestPanels.get(record.request.panelId) === record.request.id &&
      !record.window.isDestroyed()
    ) {
      owner.bounds.set(record.request.panelId, record.window.getBounds());
    }
  }

  function finish(record) {
    const owner = owners.get(record.tab);
    if (owner?.windows.get(record.request.id) !== record) return;
    owner.windows.delete(record.request.id);
    clearTimeout(record.timer);
    record.resolveLoaded(false);
    notify(record, "closed");
    sync(record.tab.context);
  }

  function destroy(record) {
    if (record.destroying) return;
    record.destroying = true;
    saveBounds(record);
    if (record.window && !record.window.isDestroyed()) {
      // A child modal may still be open when its parent is torn down.
      for (const child of records(record.tab.context)) {
        if (child.parent === record.window) destroy(child);
      }
      record.window.destroy();
    }
    finish(record);
  }

  function lookup(tab, id) {
    const record = state(tab).windows.get(id);
    if (!record) throw new Error("Unknown popup window");
    return record;
  }

  function prepare(tab, raw) {
    const owner = state(tab);
    const request = validatePopupRequest(raw);
    if (owner.windows.has(request.id) || owner.used.has(request.id))
      throw new Error("Popup identity already used");
    if (request.kind === "dialog" && (!active(tab) || nativeParent(tab.context) || pendingModal(tab.context)))
      throw new Error("The editor cannot open a dialog now");
    // Capture the focused owner before the reservation disables input.
    const parentWindow = request.kind === "dialog" ? parent(tab) : tab.context.window;
    const record = { tab, request, parent: parentWindow, claimed: false, shown: false };
    record.loaded = new Promise((resolve) => {
      record.resolveLoaded = resolve;
    });
    owner.windows.set(request.id, record);
    owner.used.add(request.id);
    if (request.panelId) owner.latestPanels.set(request.panelId, request.id);
    record.timer = setTimeout(() => destroy(record), OPEN_TIMEOUT);
    record.timer.unref();
    if (request.kind === "dialog") {
      cancelMenu(tab);
      sync(tab.context);
    }
  }

  function openHandler(tab, details) {
    const owner = owners.get(tab);
    const record = owner?.windows.get(details.frameName);
    if (
      !record ||
      record.claimed ||
      details.url !== POPUP_URL ||
      details.postBody ||
      details.features?.trim()
    )
      return { action: "deny" };
    if (tab.crashed || tab.context.window.isDestroyed()) return { action: "deny" };
    const modal = record.request.kind === "dialog";
    if (modal && (!active(tab) || nativeParent(tab.context))) return { action: "deny" };
    const parentWindow = record.parent;
    if (parentWindow.isDestroyed()) {
      destroy(record);
      return { action: "deny" };
    }
    record.claimed = true;
    const saved = modal ? undefined : owner.bounds.get(record.request.panelId);
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        ...popupBounds(record.request, parentWindow.getBounds(), screen, saved),
        title: record.request.title,
        parent: parentWindow,
        // macOS presents modal BrowserWindows as sheets attached to the
        // parent. Keep a movable native window and enforce the same input lock.
        modal: modal && platform !== "darwin",
        show: false,
        frame: true,
        transparent: false,
        fullscreen: false,
        alwaysOnTop: false,
        resizable: record.request.resizable ?? true,
        maximizable: record.request.resizable ?? true,
        minimizable: !modal,
        autoHideMenuBar: true,
        webPreferences: {
          session: tab.view.webContents.session,
          preload,
          additionalArguments: [],
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          webSecurity: true,
          webviewTag: false,
          backgroundThrottling: false,
        },
      },
    };
  }

  function didCreate(tab, win, details) {
    const record = owners.get(tab)?.windows.get(details.frameName);
    if (!record?.claimed || record.window || details.url !== POPUP_URL) {
      win.destroy();
      return;
    }
    record.window = win;
    const contents = win.webContents;
    win.setTitle(record.request.title);
    win.removeMenu();
    contents.setIgnoreMenuShortcuts(true);
    guardKeyboardInput(tab.context, win, contents);
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    // Electron emits the frame navigation event for window.open's initial
    // local load too. Once that document is loaded it must never navigate.
    contents.on("will-navigate", (event) => {
      if (record.loadedOnce || event.url !== POPUP_URL) event.preventDefault();
    });
    contents.on("will-frame-navigate", (event) => {
      if (record.loadedOnce || !event.isMainFrame || event.url !== POPUP_URL) event.preventDefault();
    });
    for (const name of ["will-redirect", "will-attach-webview"]) {
      contents.on(name, (event) => event.preventDefault());
    }
    contents.on("did-start-navigation", (event) => {
      if (!event.isMainFrame || event.isSameDocument) return;
      if (record.loadedOnce || event.url !== POPUP_URL) destroy(record);
    });
    contents.on("did-finish-load", () => {
      if (contents.getURL() !== POPUP_URL) return destroy(record);
      record.loadedOnce = true;
      record.resolveLoaded(true);
    });
    const failedLoad = (_event, _errorCode, _description, _url, isMainFrame) => {
      if (isMainFrame && !record.loadedOnce) destroy(record);
    };
    contents.on("did-fail-load", failedLoad);
    contents.on("did-fail-provisional-load", failedLoad);
    contents.once("render-process-gone", () => destroy(record));
    contents.once("destroyed", () => destroy(record));
    win.on("page-title-updated", (event) => event.preventDefault());
    win.on("move", () => saveBounds(record));
    win.on("resize", () => saveBounds(record));
    win.on("focus", () => {
      if (!acceptsInput(tab.context, win)) redirectFocus(tab.context);
    });
    win.on("close", (event) => {
      event.preventDefault();
      notify(record, "close-requested");
    });
    win.once("closed", () => finish(record));
    sync(tab.context);
  }

  async function show(tab, id) {
    const record = lookup(tab, id);
    if (!(await record.loaded) || lookup(tab, id) !== record) throw new Error("Popup window failed to load");
    if (record.request.kind === "dialog" && (!active(tab) || nativeParent(tab.context))) {
      destroy(record);
      throw new Error("The document is no longer active");
    }
    clearTimeout(record.timer);
    record.shown = true;
    // Enable the new top modal before Electron tries to show and focus it.
    sync(tab.context);
    if (active(tab)) {
      cancelMenu(tab);
      if (record.request.kind === "panel" && blocked(tab.context)) record.window.showInactive();
      else record.window.show();
    }
    sync(tab.context);
  }

  function focus(tab, id) {
    const record = lookup(tab, id);
    if (!record.shown || !active(tab) || record.window.isDestroyed())
      throw new Error("Popup is not available");
    if (!acceptsInput(tab.context, record.window)) return redirectFocus(tab.context);
    if (record.window.isMinimized()) record.window.restore();
    if (!record.window.isVisible()) record.window.show();
    record.window.focus();
  }

  function activate(context) {
    for (const record of records(context)) {
      if (!record.shown || record.request.kind !== "panel" || record.window.isDestroyed()) continue;
      if (!active(record.tab)) record.window.hide();
      else if (!record.window.isVisible()) {
        const bounds = popupBounds(
          record.request,
          context.window.getBounds(),
          screen,
          record.window.getBounds(),
        );
        record.window.setBounds(bounds);
        record.window.showInactive();
      }
    }
    sync(context);
  }

  function clear(tab, forget = false) {
    const owner = owners.get(tab);
    if (!owner) return;
    const message = nativeDialogs.get(tab.context)?.message;
    if (message?.tab === tab) message.controller.abort();
    for (const record of [...owner.windows.values()].reverse()) destroy(record);
    if (forget) owners.delete(tab);
  }

  async function withNativeDialog(tab, run, controller) {
    const win = parent(tab);
    if (!active(tab) && !tab.closeRequest) throw new Error("The document is no longer active");
    return withNativeWindow(tab.context, win, run, controller ? { tab, controller } : undefined);
  }

  // Also used for synchronous Chromium download prompts. Keep unrelated windows
  // disabled until the OS dialog settles, regardless of errors or cancellation.
  function withNativeWindow(context, win, run, message) {
    if (nativeParent(context) || pendingModal(context)) throw new Error("Another dialog is already opening");
    if (win.isDestroyed()) throw new Error("Editor window is closed");
    const modal = topModal(context);
    if (modal && modal.window !== win) throw new Error("Another modal window is open");
    if (win !== context.window) {
      const owner = records(context).find((record) => record.window === win);
      if (!owner || !active(owner.tab)) throw new Error("The document is no longer active");
    }
    const record = { window: win, message };
    nativeDialogs.set(context, record);
    cancelMenu(context.tabs.get(context.activeId));
    sync(context);
    const closed = () => {
      if (message) message.controller.abort();
      else release();
    };
    const release = () => {
      win.removeListener("closed", closed);
      if (nativeDialogs.get(context) === record) nativeDialogs.delete(context);
      sync(context);
    };
    win.once("closed", closed);
    try {
      const result = run(win);
      if (result && typeof result.then === "function") return Promise.resolve(result).finally(release);
      release();
      return result;
    } catch (error) {
      release();
      throw error;
    }
  }

  return {
    attach(tab) {
      const contents = tab.view.webContents;
      owners.set(tab, { windows: new Map(), bounds: new Map(), latestPanels: new Map(), used: new Set() });
      guardKeyboardInput(tab.context, tab.context.window, contents);
      contents.setWindowOpenHandler((details) => openHandler(tab, details));
      contents.on("did-create-window", (win, details) => didCreate(tab, win, details));
    },
    guardKeyboardInput,
    blocked,
    hasNativeDialog: (context) => !!nativeParent(context),
    redirectFocus,
    activate,
    clear,
    prepare,
    show,
    focus,
    setTitle(tab, id, title) {
      if (!validText(title, 4096)) throw new Error("Invalid popup title");
      const record = lookup(tab, id);
      record.request.title = title;
      record.window?.setTitle(title);
    },
    close(tab, id) {
      const owner = state(tab);
      const record = owner.windows.get(id);
      if (record) destroy(record);
      else if (!owner.used.has(id)) throw new Error("Unknown popup window");
    },
    parent,
    withNativeDialog,
    withNativeWindow,
    async message(tab, raw) {
      const options = validateMessageRequest(raw);
      const controller = new AbortController();
      const { response } = await withNativeDialog(
        tab,
        (win) => showMessageBox(win, { ...options, signal: controller.signal }),
        controller,
      );
      if (controller.signal.aborted) throw new Error("The document closed its native message");
      if (!Number.isInteger(response) || response < 0 || response >= options.buttons.length)
        throw new Error("Invalid native message result");
      return response;
    },
  };
}
