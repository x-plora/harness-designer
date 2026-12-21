import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  createPopupService,
  popupBounds,
  POPUP_URL,
  validateMessageRequest,
  validatePopupRequest,
} from "./popup-windows.mjs";

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const panel = (number, options = {}) => ({
  id: id(number),
  kind: "panel",
  title: "Panel",
  panelId: "panel",
  ...options,
});
const modal = (number) => ({ id: id(number), kind: "dialog", title: "Dialog" });

class Contents extends EventEmitter {
  messages = [];
  destroyed = false;
  session = {};
  url = POPUP_URL;
  isDestroyed() {
    return this.destroyed;
  }
  getURL() {
    return this.url;
  }
  setWindowOpenHandler(handler) {
    this.openHandler = handler;
  }
  setIgnoreMenuShortcuts(ignore) {
    this.ignoreShortcuts = ignore;
  }
  send(channel, value) {
    this.messages.push([channel, value]);
  }
}

class Window extends EventEmitter {
  webContents = new Contents();
  enabled = true;
  focusable = true;
  ignoreMouseEvents = false;
  enabledChanges = [];
  focusableChanges = [];
  mouseChanges = [];
  focused = false;
  visible = false;
  destroyed = false;
  minimized = false;
  constructor(options = {}) {
    super();
    this.options = options;
    this.bounds = { x: 40, y: 30, width: 900, height: 700 };
    if (options.width)
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
  }
  isDestroyed() {
    return this.destroyed;
  }
  isVisible() {
    return this.visible;
  }
  isEnabled() {
    return this.enabled;
  }
  isFocusable() {
    return this.focusable;
  }
  isFocused() {
    return this.focused;
  }
  isMinimized() {
    return this.minimized;
  }
  getBounds() {
    return this.bounds;
  }
  setBounds(bounds) {
    this.bounds = bounds;
    this.emit("move");
  }
  setEnabled(enabled) {
    this.enabledChanges.push(enabled);
    this.enabled = enabled;
    if (!enabled) this.focused = false;
  }
  setFocusable(focusable) {
    this.focusableChanges.push(focusable);
    this.focusable = focusable;
    // macOS keeps existing keyboard focus when a window becomes unfocusable.
  }
  setIgnoreMouseEvents(ignore) {
    this.mouseChanges.push(ignore);
    this.ignoreMouseEvents = ignore;
  }
  setTitle(title) {
    this.title = title;
  }
  removeMenu() {
    this.menuRemoved = true;
  }
  show() {
    assert.equal(this.enabled, true);
    assert.equal(this.focusable, true);
    this.visible = true;
    this.focus();
  }
  showInactive() {
    this.visible = true;
  }
  hide() {
    this.visible = false;
    this.focused = false;
  }
  focus() {
    this.focused = true;
  }
  restore() {
    this.minimized = false;
  }
  destroy() {
    assert.equal(this.destroyed, false);
    this.destroyed = true;
    this.webContents.destroyed = true;
    this.webContents.emit("destroyed");
    this.emit("closed");
  }
  close() {
    let prevented = false;
    this.emit("close", {
      preventDefault: () => {
        prevented = true;
      },
    });
    if (!prevented) this.destroy();
  }
}

const screen = { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) };

function setup(options = {}) {
  const context = { window: new Window(), activeId: "first", tabs: new Map() };
  const service = createPopupService({
    screen,
    platform: "win32",
    preload: "/bundled/popup-preload.cjs",
    showMessageBox: async () => ({ response: 0 }),
    ...options,
  });
  const shell = new Contents();
  service.guardKeyboardInput(context, context.window, shell);
  function tab(name) {
    const result = { id: name, context, view: { webContents: new Contents() } };
    context.tabs.set(name, result);
    service.attach(result);
    return result;
  }
  const first = tab("first"),
    second = tab("second");
  function open(tab, request, ready = true) {
    service.prepare(tab, request);
    const details = { url: POPUP_URL, frameName: request.id, features: "" };
    const response = tab.view.webContents.openHandler(details);
    assert.equal(response.action, "allow");
    const win = new Window(response.overrideBrowserWindowOptions);
    tab.view.webContents.emit("did-create-window", win, details);
    if (ready) win.webContents.emit("did-finish-load");
    return win;
  }
  return { context, first, second, shell, service, open };
}

function keyboardBlocked(contents) {
  let blocked = false;
  contents.emit("before-input-event", {
    preventDefault: () => {
      blocked = true;
    },
  });
  return blocked;
}

function assertMacWindowInput(win, allowed) {
  assert.deepEqual(win.enabledChanges, []);
  assert.equal(win.enabled, true);
  assert.equal(win.focusable, allowed);
  assert.equal(win.ignoreMouseEvents, !allowed);
}

test("popup and message requests validate fields and clamp restored bounds", () => {
  assert.throws(() => validatePopupRequest(panel(1, { id: "foreign" })));
  assert.throws(() => validatePopupRequest(panel(1, { width: Infinity })));
  assert.throws(() => validatePopupRequest(panel(1, { panelId: "" })));
  assert.throws(() => validatePopupRequest({ ...modal(1), panelId: "panel" }));
  const bounds = popupBounds(panel(1), { x: 0, y: 0, width: 800, height: 600 }, screen, {
    x: -300,
    y: 1300,
    width: 600,
    height: 400,
  });
  assert.deepEqual(bounds, { x: 0, y: 680, width: 600, height: 400 });
  const message = {
    title: "Title",
    message: "Body",
    buttons: ["OK", "Cancel"],
    defaultId: 0,
    cancelId: 1,
    type: "question",
  };
  assert.equal(validateMessageRequest(message).noLink, true);
  assert.throws(() => validateMessageRequest({ ...message, cancelId: -1 }));
  const sparse = Array(2);
  sparse[0] = "OK";
  assert.throws(() => validateMessageRequest({ ...message, buttons: sparse }));
});

test("window.open permission is one-use and scoped to the owning tab and exact URL", async () => {
  const { first, second, service } = setup();
  const request = panel(1);
  service.prepare(first, request);
  const details = { url: POPUP_URL, frameName: request.id, features: "" };
  assert.equal(second.view.webContents.openHandler(details).action, "deny");
  assert.equal(first.view.webContents.openHandler({ ...details, url: POPUP_URL + "?other" }).action, "deny");
  assert.equal(
    first.view.webContents.openHandler({ ...details, features: "nodeIntegration=yes" }).action,
    "deny",
  );
  const allowed = first.view.webContents.openHandler(details);
  assert.equal(allowed.action, "allow");
  assert.equal(first.view.webContents.openHandler(details).action, "deny");
  const { webPreferences, ...options } = allowed.overrideBrowserWindowOptions;
  assert.equal(options.parent, first.context.window);
  assert.equal(options.show, false);
  assert.equal(options.modal, false);
  assert.equal(webPreferences.session, first.view.webContents.session);
  assert.equal(webPreferences.preload, "/bundled/popup-preload.cjs");
  assert.equal(webPreferences.sandbox, true);
  assert.equal(webPreferences.nodeIntegration, false);
  assert.equal(webPreferences.contextIsolation, true);
  const win = new Window(allowed.overrideBrowserWindowOptions);
  first.view.webContents.emit("did-create-window", win, details);
  const ready = service.show(first, request.id);
  assert.equal(win.visible, false);
  win.webContents.emit("did-finish-load");
  await ready;
  assert.equal(win.visible, true);
  assert.equal(win.webContents.openHandler(details).action, "deny");
  assert.equal(win.webContents.ignoreShortcuts, true);
  assert.equal(win.menuRemoved, true);
  assert.throws(() => service.close(second, request.id));
  service.close(first, request.id);
  service.close(first, request.id);
  assert.throws(() => service.prepare(first, request));
  assert.equal(win.destroyed, true);
});

test("native X requests owner close; programmatic close emits closed exactly once", async () => {
  const { first, service, open } = setup();
  const win = open(first, panel(1));
  await service.show(first, id(1));
  win.close();
  assert.equal(win.destroyed, false);
  assert.deepEqual(first.view.webContents.messages, [["harness:popups:close-requested", id(1)]]);
  service.close(first, id(1));
  assert.equal(win.destroyed, true);
  assert.deepEqual(first.view.webContents.messages, [
    ["harness:popups:close-requested", id(1)],
    ["harness:popups:closed", id(1)],
  ]);
});

test("pending modal blocks tab actions, nested modal blocks root and sibling panels", async () => {
  const { context, first, second, service, open } = setup();
  const win = open(first, panel(1));
  await service.show(first, id(1));
  assert.equal(service.blocked(context), false);
  service.prepare(first, modal(5));
  assert.equal(context.window.enabled, false);
  assert.equal(win.enabled, false);
  service.close(first, id(5));
  assert.equal(context.window.enabled, true);
  assert.equal(win.enabled, true);
  win.focus();
  const dialog = open(first, modal(2), false);
  assert.equal(service.blocked(context), true);
  assert.equal(dialog.options.parent, win);
  assert.equal(dialog.options.modal, true);
  assert.equal(context.window.enabled, false);
  assert.equal(win.enabled, false);
  assert.equal(dialog.enabled, false);
  assert.throws(() => service.prepare(first, modal(3)));
  assert.throws(() => service.prepare(second, modal(4)));
  dialog.webContents.emit("did-finish-load");
  await service.show(first, id(2));
  assert.equal(context.window.enabled, false);
  assert.equal(win.enabled, false);
  assert.equal(dialog.enabled, true);
  service.prepare(first, modal(6));
  assert.equal(dialog.enabled, false);
  service.close(first, id(6));
  assert.equal(dialog.enabled, true);
  assert.equal(context.window.enabled, false);
  const nested = open(first, modal(3), false);
  assert.equal(nested.options.parent, dialog);
  assert.equal(dialog.enabled, false);
  assert.equal(nested.enabled, false);
  nested.webContents.emit("did-finish-load");
  await service.show(first, id(3));
  assert.equal(dialog.enabled, false);
  assert.equal(nested.enabled, true);
  service.close(first, id(3));
  assert.equal(dialog.enabled, true);
  assert.equal(context.window.enabled, false);
  service.close(first, id(2));
  assert.equal(service.blocked(context), false);
  assert.equal(context.window.enabled, true);
  assert.equal(win.enabled, true);
  service.clear(first, true);
});

test("macOS modal locks mouse and keyboard without a native overlay, including pending and nested dialogs", async () => {
  const { context, first, second, shell, service, open } = setup({ platform: "darwin" });
  const win = open(first, panel(1));
  await service.show(first, id(1));
  const background = [first.view.webContents, second.view.webContents, shell, win.webContents];
  assertMacWindowInput(context.window, true);
  assertMacWindowInput(win, true);
  assert.ok(background.every((contents) => !keyboardBlocked(contents)));

  service.prepare(first, modal(2));
  assert.equal(service.blocked(context), true);
  assertMacWindowInput(context.window, false);
  assertMacWindowInput(win, false);
  assert.equal(win.isFocused(), true);
  assert.ok(background.every(keyboardBlocked));
  service.close(first, id(2));
  assertMacWindowInput(win, true);
  assertMacWindowInput(context.window, true);
  assert.ok(background.every((contents) => !keyboardBlocked(contents)));

  const dialog = open(first, modal(3), false);
  assert.equal(dialog.options.parent, win);
  assert.equal(dialog.options.modal, false);
  assert.equal(dialog.isVisible(), false);
  assertMacWindowInput(dialog, false);
  assert.equal(keyboardBlocked(dialog.webContents), true);
  assert.ok(background.every(keyboardBlocked));
  dialog.webContents.emit("did-finish-load");
  await service.show(first, id(3));
  assert.equal(dialog.isVisible(), true);
  assert.equal(dialog.isFocused(), true);
  assertMacWindowInput(dialog, true);
  assert.equal(keyboardBlocked(dialog.webContents), false);
  assert.ok(background.every(keyboardBlocked));

  const nested = open(first, modal(4), false);
  assert.equal(nested.options.parent, dialog);
  assert.equal(nested.options.modal, false);
  assert.equal(nested.isVisible(), false);
  assertMacWindowInput(dialog, false);
  assertMacWindowInput(nested, false);
  assert.equal(keyboardBlocked(dialog.webContents), true);
  assert.equal(keyboardBlocked(nested.webContents), true);
  nested.webContents.emit("did-finish-load");
  await service.show(first, id(4));
  assertMacWindowInput(nested, true);
  assert.equal(keyboardBlocked(nested.webContents), false);
  assert.equal(keyboardBlocked(dialog.webContents), true);
  service.close(first, id(4));
  assert.equal(nested.destroyed, true);
  assertMacWindowInput(dialog, true);
  assert.equal(keyboardBlocked(dialog.webContents), false);
  assert.ok(background.every(keyboardBlocked));

  dialog.close();
  assert.equal(dialog.destroyed, false);
  assert.deepEqual(first.view.webContents.messages.at(-1), ["harness:popups:close-requested", id(3)]);
  service.close(first, id(3));
  assert.equal(service.blocked(context), false);
  assertMacWindowInput(context.window, true);
  assertMacWindowInput(win, true);
  assert.ok(background.every((contents) => !keyboardBlocked(contents)));
  service.clear(first, true);
});

test("expired reservations restore the previous modal or all editor windows", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { context, first, service, open } = setup();
  service.prepare(first, modal(1));
  assert.equal(context.window.enabled, false);
  t.mock.timers.tick(15000);
  assert.equal(service.blocked(context), false);
  assert.equal(context.window.enabled, true);
  const outer = open(first, modal(2));
  await service.show(first, id(2));
  service.prepare(first, modal(3));
  assert.equal(outer.enabled, false);
  t.mock.timers.tick(15000);
  assert.equal(service.blocked(context), true);
  assert.equal(outer.enabled, true);
  assert.equal(context.window.enabled, false);
  service.clear(first, true);
  assert.equal(context.window.enabled, true);
});

test("macOS releases the input lock after a popup timeout or failed load", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { context, first, shell, service, open } = setup({ platform: "darwin" });
  service.prepare(first, modal(1));
  assertMacWindowInput(context.window, false);
  assert.equal(keyboardBlocked(shell), true);
  t.mock.timers.tick(15000);
  assert.equal(service.blocked(context), false);
  assertMacWindowInput(context.window, true);
  assert.equal(keyboardBlocked(shell), false);
  assert.equal(keyboardBlocked(first.view.webContents), false);

  const outer = open(first, modal(2));
  assert.equal(outer.options.parent, context.window);
  await service.show(first, id(2));
  service.prepare(first, modal(3));
  assertMacWindowInput(outer, false);
  assert.equal(keyboardBlocked(outer.webContents), true);
  t.mock.timers.tick(15000);
  assertMacWindowInput(outer, true);
  assert.equal(keyboardBlocked(outer.webContents), false);
  assertMacWindowInput(context.window, false);
  assert.equal(keyboardBlocked(shell), true);

  const failed = open(first, modal(4), false);
  const loading = service.show(first, id(4));
  failed.webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", POPUP_URL, true, 1, 1);
  await assert.rejects(loading);
  assert.equal(failed.destroyed, true);
  assertMacWindowInput(outer, true);
  assert.equal(keyboardBlocked(outer.webContents), false);
  assertMacWindowInput(context.window, false);
  service.close(first, id(2));
  assertMacWindowInput(context.window, true);
  assert.equal(keyboardBlocked(shell), false);
  assert.equal(keyboardBlocked(first.view.webContents), false);
});

test("native message box locks sibling panels only while pending and validates responses", async () => {
  let settle;
  let expectedParent;
  const { context, first, service, open } = setup({
    showMessageBox: (win, options) => {
      assert.equal(win, expectedParent);
      assert.equal(options.cancelId, 1);
      assert.equal(options.defaultId, 0);
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
  });
  const win = open(first, panel(1));
  await service.show(first, id(1));
  const dialog = open(first, modal(2));
  await service.show(first, id(2));
  expectedParent = dialog;
  const request = {
    title: "Title",
    message: "Body",
    type: "info",
    buttons: ["One", "Two"],
    defaultId: 0,
    cancelId: 1,
  };
  const message = service.message(first, request);
  assert.equal(service.hasNativeDialog(context), true);
  assert.equal(context.window.enabled, false);
  assert.equal(win.enabled, false);
  await assert.rejects(service.message(first, request));
  settle({ response: 1 });
  assert.equal(await message, 1);
  assert.equal(service.hasNativeDialog(context), false);
  assert.equal(dialog.enabled, true);
  const invalid = service.message(first, request);
  settle({ response: 2 });
  await assert.rejects(invalid, /Invalid native message result/);
  service.clear(first);
  assert.equal(context.window.enabled, true);
});

test("macOS lets the OS manage a native dialog parent while blocking its web keyboard input", async () => {
  let settle;
  let expectedParent;
  const { context, first, shell, service, open } = setup({
    platform: "darwin",
    showMessageBox: (win) => {
      assert.equal(win, expectedParent);
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
  });
  const request = {
    title: "Title",
    message: "Body",
    type: "question",
    buttons: ["OK", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  };
  const parentUpdates = (win) => [win.mouseChanges.length, win.focusableChanges.length];
  expectedParent = context.window;
  const initialUpdates = parentUpdates(expectedParent);
  const rootMessage = service.message(first, request);
  assertMacWindowInput(expectedParent, true);
  assert.deepEqual(parentUpdates(expectedParent), initialUpdates);
  assert.equal(keyboardBlocked(first.view.webContents), true);
  assert.equal(keyboardBlocked(shell), true);
  settle({ response: 1 });
  assert.equal(await rootMessage, 1);
  assert.equal(keyboardBlocked(first.view.webContents), false);
  assert.equal(keyboardBlocked(shell), false);

  const panelWindow = open(first, panel(1));
  await service.show(first, id(1));
  const dialog = open(first, modal(2));
  await service.show(first, id(2));
  expectedParent = dialog;
  const modalUpdates = parentUpdates(dialog);
  const modalMessage = service.message(first, request);
  assertMacWindowInput(dialog, true);
  assert.deepEqual(parentUpdates(dialog), modalUpdates);
  assertMacWindowInput(panelWindow, false);
  assertMacWindowInput(context.window, false);
  assert.equal(keyboardBlocked(dialog.webContents), true);
  assert.equal(keyboardBlocked(panelWindow.webContents), true);
  assert.equal(keyboardBlocked(shell), true);
  settle({ response: 0 });
  assert.equal(await modalMessage, 0);
  assertMacWindowInput(dialog, true);
  assert.equal(keyboardBlocked(dialog.webContents), false);
  assert.equal(keyboardBlocked(shell), true);
  assert.throws(() =>
    service.withNativeWindow(context, dialog, () => {
      throw new Error("Native dialog failed");
    }),
  );
  assert.equal(service.hasNativeDialog(context), false);
  assertMacWindowInput(dialog, true);
  assert.equal(keyboardBlocked(dialog.webContents), false);
  service.clear(first, true);
  assertMacWindowInput(context.window, true);
  assert.equal(keyboardBlocked(shell), false);
});

test("clearing a crashed message owner aborts the native dialog and keeps the lock until settlement", async () => {
  let settle;
  let signal;
  const { context, first, second, service, open } = setup({
    showMessageBox: (win, options) => {
      assert.equal(win, context.window);
      signal = options.signal;
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
  });
  const otherPanel = open(second, panel(1));
  await service.show(second, id(1));
  const message = service.message(first, {
    title: "Title",
    message: "Body",
    type: "question",
    buttons: ["OK", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  assert.equal(signal.aborted, false);
  assert.equal(otherPanel.enabled, false);
  first.crashed = true;
  service.clear(first);
  assert.equal(signal.aborted, true);
  assert.equal(service.hasNativeDialog(context), true);
  assert.equal(service.blocked(context), true);
  assert.equal(otherPanel.enabled, false);
  // Even if the OS reports an ordinary button index on abort, the revoked
  // renderer must not receive it as an accepted choice.
  settle({ response: 0 });
  await assert.rejects(message, /closed its native message/);
  assert.equal(service.hasNativeDialog(context), false);
  assert.equal(service.blocked(context), false);
  context.activeId = second.id;
  service.activate(context);
  assert.equal(otherPanel.visible, true);
  assert.equal(otherPanel.enabled, true);
  service.clear(second, true);
});

test("inactive tab panels hide, restore without taking focus, and keep per-tab session bounds", async () => {
  const { context, first, second, service, open } = setup();
  const a = open(first, panel(1));
  const b = open(second, panel(2));
  await service.show(first, id(1));
  await service.show(second, id(2));
  assert.equal(a.visible, true);
  assert.equal(b.visible, false);
  const moved = { x: 55, y: 85, width: 640, height: 380 };
  a.setBounds(moved);
  context.activeId = "second";
  service.activate(context);
  assert.equal(a.visible, false);
  assert.equal(b.visible, true);
  assert.equal(b.focused, false);
  service.close(first, id(1));
  context.activeId = "first";
  service.activate(context);
  const reopened = open(first, panel(3));
  assert.deepEqual(reopened.bounds, moved);
  assert.notDeepEqual(b.bounds, moved);
  service.clear(first, true);
  service.clear(second, true);
});

test("failed load and owner cleanup destroy windows and release modal reservations", async () => {
  const { context, first, service, open } = setup();
  const win = open(first, modal(1), false);
  const loading = service.show(first, id(1));
  win.webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", POPUP_URL, false, 1, 2);
  assert.equal(win.destroyed, false);
  assert.equal(service.blocked(context), true);
  win.webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", POPUP_URL, true, 1, 1);
  await assert.rejects(loading);
  assert.equal(win.destroyed, true);
  assert.equal(service.blocked(context), false);
  assert.equal(context.window.enabled, true);
  const provisional = open(first, modal(4), false);
  const pending = service.show(first, id(4));
  provisional.webContents.emit("did-fail-provisional-load", {}, -3, "ERR_ABORTED", POPUP_URL, true, 1, 1);
  await assert.rejects(pending);
  assert.equal(provisional.destroyed, true);
  assert.equal(context.window.enabled, true);
  const popup = open(first, panel(2));
  await service.show(first, id(2));
  let prevented = false;
  popup.webContents.emit("will-frame-navigate", {
    isMainFrame: true,
    url: POPUP_URL,
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  popup.webContents.emit("did-start-navigation", {
    isMainFrame: true,
    isSameDocument: false,
    url: POPUP_URL,
  });
  assert.equal(popup.destroyed, true);
  const again = open(first, modal(3));
  await service.show(first, id(3));
  service.clear(first, true);
  assert.equal(again.destroyed, true);
  assert.equal(service.blocked(context), false);
  assert.throws(() => service.prepare(first, modal(5)));
});
