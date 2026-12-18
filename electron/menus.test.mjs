import assert from "node:assert/strict";
import test from "node:test";
import {
  applicationMenuTemplate,
  createMenuService,
  normalizeApplicationMenu,
  normalizePopupRequest,
  popupPoint,
} from "./menus.mjs";

const items = [
  { type: "header", label: "Connector & contact" },
  { type: "separator" },
  { type: "action", id: "edit", label: "Edit & select", enabled: true, shortcut: "Ctrl+O", checked: true },
  { type: "action", id: "disabled", label: "Unavailable", enabled: false },
];
const request = (requestId = "request") => ({ requestId, x: 10, y: 20, items });
const snapshot = (epoch) => ({ epoch, groups: [{ label: "File & tools", items }] });

test("native menu inputs reject invalid shapes, bounds and ambiguous popup action IDs", () => {
  assert.deepEqual(normalizePopupRequest(request()), request());
  assert.equal(normalizePopupRequest({ ...request(), x: Infinity }), null);
  assert.equal(normalizePopupRequest({ ...request(), items: [items[2], items[2]] }), null);
  assert.equal(
    normalizePopupRequest({ ...request(), items: [{ type: "submenu", label: "Injected" }] }),
    null,
  );
  assert.equal(normalizePopupRequest({ ...request(), items: [{ ...items[2], enabled: "yes" }] }), null);
  const unusual = normalizePopupRequest({
    ...request(),
    items: [
      { ...items[2], label: "  pasted\n\t label " + "x".repeat(600) },
      { type: "header", label: "\x00\n" },
    ],
  });
  assert.ok(unusual.items[0].label.startsWith("pasted label "));
  assert.equal(unusual.items[0].label.length, 500);
  assert.ok(unusual.items[0].label.endsWith("…"));
  assert.equal(unusual.items[1].label, "—");
  assert.equal(normalizeApplicationMenu({ ...snapshot("epoch"), epoch: "" }), null);
  const sanitized = normalizeApplicationMenu({
    epoch: "epoch",
    groups: [{ label: "File", items: [{ ...items[2], role: "quit", icon: "C:/private.ico" }] }],
  });
  assert.deepEqual(sanitized.groups[0].items, [items[2]]);
});

test("native menus preserve headers, separators, checkboxes and display-only shortcuts", () => {
  const selected = [];
  const windows = applicationMenuTemplate(snapshot("one"), "win32", (...args) => selected.push(args));
  assert.equal(windows[0].label, "File && tools");
  assert.deepEqual(windows[0].submenu[0], { label: "Connector && contact", enabled: false });
  assert.deepEqual(windows[0].submenu[1], { type: "separator" });
  const checked = windows[0].submenu[2];
  assert.equal(checked.label, "Edit && select");
  assert.equal(checked.accelerator, "Ctrl+O");
  assert.equal(checked.registerAccelerator, false);
  assert.equal(checked.type, "checkbox");
  assert.equal(checked.checked, true);
  const toggled = { checked: false };
  checked.click(toggled, null, {});
  assert.equal(toggled.checked, true);
  assert.deepEqual(selected, [["edit", false]]);
  windows[0].submenu[3].click({}, null, {});
  assert.equal(selected.length, 1);
  assert.deepEqual(windows[0].submenu.at(-1), { role: "quit" });

  const mac = applicationMenuTemplate(snapshot("one"), "darwin", () => {});
  assert.deepEqual(mac[0], { role: "appMenu" });
  assert.equal(mac[1].submenu[2].label, "Edit & select    Ctrl+O");
  assert.equal(mac[1].submenu[2].accelerator, undefined);
  const descriptive = applicationMenuTemplate(
    {
      epoch: "x",
      groups: [
        {
          label: "Part",
          items: [{ ...items[2], shortcut: "1.25–2.5 mm²" }],
        },
      ],
    },
    "win32",
    () => {},
  );
  assert.equal(descriptive[0].submenu[0].label, "Edit && select    1.25–2.5 mm²");
  assert.equal(descriptive[0].submenu[0].accelerator, undefined);
});

test("popup anchors include the tab strip and renderer zoom and stay inside the view", () => {
  const bounds = { x: 8, y: 40, width: 800, height: 600 };
  assert.deepEqual(popupPoint({ x: 10, y: 20 }, bounds, 1.5), { x: 23, y: 70 });
  assert.deepEqual(popupPoint({ x: 5000, y: -3 }, bounds, 1.5), { x: 807, y: 40 });
  assert.equal(popupPoint(request(), bounds, NaN), null);
});

function fixture(nativeLabels) {
  const built = [];
  const installed = [];
  const resized = [];
  const events = [];
  const Menu = {
    buildFromTemplate(template) {
      const menu = {
        template,
        popup(options) {
          this.options = options;
        },
        closePopup() {
          this.options.callback();
        },
      };
      built.push(menu);
      return menu;
    },
    setApplicationMenu(menu) {
      installed.push(menu);
    },
  };
  const window = { isDestroyed: () => false };
  const makeTab = (id) => ({
    id,
    context: { window },
    view: {
      getBounds: () => ({ x: 0, y: 40, width: 500, height: 400 }),
      webContents: {
        getZoomFactor: () => 1,
        send: (channel, action) => events.push({ id, channel, action }),
      },
    },
  });
  const a = makeTab("a");
  const b = makeTab("b");
  let active = a;
  const service = createMenuService(
    Menu,
    (tab) => tab === active,
    "win32",
    (tab) => resized.push(tab?.id),
    nativeLabels,
  );
  return {
    service,
    built,
    installed,
    resized,
    events,
    a,
    b,
    activate: (tab) => {
      active = tab;
    },
  };
}

test("a popup resolves once, ignores stale dismissal and drops selections after switching editors", async () => {
  const { service, built, a, b, activate } = fixture();
  const first = service.popup(a, request("first"));
  const old = built.at(-1);
  service.dismiss(a, "stale");
  const second = service.popup(a, request("second"));
  assert.equal(await first, null);
  const native = built.at(-1);
  old.template[2].click({ checked: false }, null, {});
  old.options.callback();
  native.template[2].click({ checked: false }, null, {});
  native.options.callback();
  assert.equal(await second, "edit");

  const stale = service.popup(a, request("third"));
  const popup = built.at(-1);
  activate(b);
  popup.template[2].click({}, null, {});
  popup.options.callback();
  assert.equal(await stale, null);
  assert.equal(await service.popup(a, request("hidden")), null);
});

test("application menu actions are scoped to active snapshots, including repeated epochs", () => {
  const { service, installed, events, a, b, activate } = fixture();
  service.install(undefined);
  assert.deepEqual(installed[0].template[0].submenu, [{ role: "quit" }]);
  assert.equal(service.setSnapshot(a, snapshot("one")), true);
  const old = installed.at(-1);
  assert.equal(service.setSnapshot(b, snapshot("two")), true);
  assert.equal(installed.at(-1), old);
  old.template[0].submenu[2].click({}, null, {});
  assert.deepEqual(events.at(-1), {
    id: "a",
    channel: "harness:menus:action",
    action: { epoch: "one", id: "edit", accelerator: false },
  });
  service.setSnapshot(a, snapshot("one"));
  const count = events.length;
  old.template[0].submenu[2].click({}, null, {});
  assert.equal(events.length, count);
  const aMenu = installed.at(-1);
  activate(b);
  service.install(b);
  aMenu.template[0].submenu[2].click({}, null, {});
  assert.equal(events.length, count);
  installed.at(-1).template[0].submenu[2].click({}, null, { triggeredByAccelerator: true });
  assert.deepEqual(events.at(-1), {
    id: "b",
    channel: "harness:menus:action",
    action: { epoch: "two", id: "edit", accelerator: true },
  });
});

test("application menu installation and resize wait until the context menu has closed", async () => {
  const { service, built, installed, resized, events, a } = fixture();
  service.setSnapshot(a, snapshot("initial"));
  const initialMenu = installed.at(-1);
  const pending = service.popup(a, request("pending"));
  const popup = built.at(-1);
  service.setSnapshot(a, snapshot("first update"));
  service.setSnapshot(a, snapshot("newest update"));
  assert.equal(installed.length, 1);
  assert.deepEqual(resized, ["a"]);
  initialMenu.template[0].submenu[2].click({}, null, {});
  assert.deepEqual(events, []);

  popup.options.callback();
  assert.equal(await pending, null);
  assert.equal(installed.length, 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(installed.length, 2);
  assert.deepEqual(resized, ["a", "a"]);
  installed.at(-1).template[0].submenu[2].click({}, null, {});
  assert.equal(events.at(-1).action.epoch, "newest update");
});

test("a replacement popup and editor switch keep pending installations scoped", async () => {
  const { service, installed, resized, events, a, b, activate } = fixture();
  service.setSnapshot(a, snapshot("a"));
  service.setSnapshot(b, snapshot("b"));
  const pendingA = service.popup(a, request("first"));
  service.setSnapshot(a, snapshot("a new"));
  service.cancel();
  activate(b);
  service.install(b);
  const pendingB = service.popup(b, request("second"));
  service.setSnapshot(b, snapshot("b new"));
  assert.equal(await pendingA, null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(installed.length, 1);
  assert.deepEqual(resized, ["a"]);

  service.dismiss(b, "second");
  assert.equal(await pendingB, null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(installed.length, 2);
  assert.deepEqual(resized, ["a", "b"]);
  installed.at(-1).template[0].submenu[2].click({}, null, {});
  assert.equal(events.at(-1).action.epoch, "b new");
});

test("native fallback and Quit labels follow the active locale without changing renderer-provided menu names", () => {
  let nativeLabels = { file: "File", quit: "Quit" };
  const { service, installed, a } = fixture(() => nativeLabels);
  service.install(undefined);
  assert.deepEqual(installed.at(-1).template, [
    { label: "File", submenu: [{ role: "quit", label: "Quit" }] },
  ]);
  nativeLabels = { file: "Файл", quit: "Выход" };
  service.install(undefined);
  assert.deepEqual(installed.at(-1).template, [
    { label: "Файл", submenu: [{ role: "quit", label: "Выход" }] },
  ]);
  service.setSnapshot(a, snapshot("unchanged renderer menu"));
  nativeLabels = { file: "File", quit: "Esci" };
  service.install(a);
  assert.equal(installed.at(-1).template[0].label, "File && tools");
  assert.deepEqual(installed.at(-1).template[0].submenu.at(-1), { role: "quit", label: "Esci" });
  assert.deepEqual(
    applicationMenuTemplate(undefined, "darwin", () => {}, nativeLabels),
    [{ role: "appMenu" }],
  );
});
