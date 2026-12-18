const MAX_ITEMS = 512;
const MAX_GROUPS = 24;
const MAX_LABEL = 500;
const MAX_ID = 160;
const MAX_SHORTCUT = 120;

function text(value, limit) {
  if (typeof value !== "string" || value.length > limit || !value.trim()) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

function displayText(value, limit, required = true) {
  if (typeof value !== "string") return null;
  const result = [];
  for (const character of value) {
    const code = character.charCodeAt(0);
    const next = code < 32 || code === 127 || /\s/.test(character) ? " " : character;
    if (next === " " && (!result.length || result.at(-1) === " ")) continue;
    if (result.length === limit)
      return (
        result
          .slice(0, limit - 1)
          .join("")
          .trimEnd() + "…"
      );
    result.push(next);
  }
  return result.join("").trimEnd() || (required ? "—" : "");
}

function menuEntries(raw, uniqueIds) {
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) return null;
  const entries = [];
  const ids = new Set();
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    if (item.type === "separator") {
      entries.push({ type: "separator" });
      continue;
    }
    const label = displayText(item.label, MAX_LABEL);
    if (label === null) return null;
    if (item.type === "header") {
      entries.push({ type: "header", label });
      continue;
    }
    const shortcut = item.shortcut === undefined ? "" : displayText(item.shortcut, MAX_SHORTCUT, false);
    if (
      item.type !== "action" ||
      !text(item.id, MAX_ID) ||
      (uniqueIds && ids.has(item.id)) ||
      typeof item.enabled !== "boolean" ||
      (item.checked !== undefined && typeof item.checked !== "boolean") ||
      shortcut === null
    ) {
      return null;
    }
    ids.add(item.id);
    entries.push({
      type: "action",
      id: item.id,
      label,
      enabled: item.enabled,
      ...(item.checked !== undefined ? { checked: item.checked } : {}),
      ...(shortcut ? { shortcut } : {}),
    });
  }
  return entries;
}

export function normalizePopupRequest(raw) {
  if (!raw || !text(raw.requestId, MAX_ID) || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return null;
  const items = menuEntries(raw.items, true);
  return items ? { requestId: raw.requestId, x: raw.x, y: raw.y, items } : null;
}

export function normalizeApplicationMenu(raw) {
  if (!raw || !text(raw.epoch, MAX_ID) || !Array.isArray(raw.groups) || raw.groups.length > MAX_GROUPS) {
    return null;
  }
  const groups = [];
  let count = 0;
  for (const group of raw.groups) {
    if (!group) return null;
    const label = displayText(group.label, MAX_LABEL);
    if (label === null) return null;
    const items = menuEntries(group.items, false);
    if (!items) return null;
    count += items.length;
    if (count > MAX_ITEMS) return null;
    groups.push({ label, items });
  }
  return { epoch: raw.epoch, groups };
}

/** CSS client coordinates relative to the editor become window-content DIPs. */
export function popupPoint(request, bounds, zoom) {
  if (
    !Number.isFinite(request.x) ||
    !Number.isFinite(request.y) ||
    !Number.isFinite(zoom) ||
    zoom <= 0 ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return null;
  }
  return {
    x: Math.round(bounds.x + Math.min(Math.max(0, request.x * zoom), bounds.width - 1)),
    y: Math.round(bounds.y + Math.min(Math.max(0, request.y * zoom), bounds.height - 1)),
  };
}

const modifiers = new Map([
  ["ctrl", "Ctrl"],
  ["control", "Ctrl"],
  ["shift", "Shift"],
  ["alt", "Alt"],
  ["option", "Alt"],
  ["cmd", "Command"],
  ["command", "Command"],
  ["commandorcontrol", "CommandOrControl"],
  ["cmdorctrl", "CommandOrControl"],
  ["super", "Super"],
  ["meta", "Super"],
]);
const keys = new Map([
  ["+", "Plus"],
  ["plus", "Plus"],
  ["-", "-"],
  ["delete", "Delete"],
  ["del", "Delete"],
  ["backspace", "Backspace"],
  ["escape", "Escape"],
  ["esc", "Escape"],
  ["space", "Space"],
  ["tab", "Tab"],
  ["enter", "Return"],
  ["return", "Return"],
  ["insert", "Insert"],
  ["home", "Home"],
  ["end", "End"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
  ["arrowup", "Up"],
  ["arrowdown", "Down"],
  ["arrowleft", "Left"],
  ["arrowright", "Right"],
  ["up", "Up"],
  ["down", "Down"],
  ["left", "Left"],
  ["right", "Right"],
]);

function acceleratorOf(shortcut) {
  if (shortcut === "+") return "Plus";
  const parts = shortcut.endsWith("++") ? [...shortcut.slice(0, -2).split("+"), "+"] : shortcut.split("+");
  const rawKey = parts.pop()?.toLowerCase();
  const key =
    keys.get(rawKey) ?? (/^(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-4]))$/.test(rawKey) ? rawKey.toUpperCase() : null);
  const mods = parts.map((part) => modifiers.get(part.toLowerCase()));
  return key && mods.every(Boolean) && new Set(mods).size === mods.length ? [...mods, key].join("+") : null;
}

function menuLabel(value, platform) {
  return platform === "darwin" ? value : value.replaceAll("&", "&&");
}

function nativeEntries(entries, platform, choose) {
  return entries.map((entry) => {
    if (entry.type === "separator") return { type: "separator" };
    if (entry.type === "header") return { label: menuLabel(entry.label, platform), enabled: false };
    // On Windows/Linux a visible accelerator can be left unregistered. On
    // macOS this option is unavailable; keep the editor as the keyboard owner.
    const accelerator = entry.shortcut && platform !== "darwin" ? acceleratorOf(entry.shortcut) : null;
    const label = accelerator || !entry.shortcut ? entry.label : `${entry.label}    ${entry.shortcut}`;
    return {
      label: menuLabel(label, platform),
      enabled: entry.enabled,
      ...(entry.checked !== undefined ? { type: "checkbox", checked: entry.checked } : {}),
      ...(accelerator ? { accelerator, registerAccelerator: false } : {}),
      click: (menuItem, _window, event) => {
        if (entry.checked !== undefined) menuItem.checked = entry.checked;
        if (entry.enabled) choose(entry.id, event?.triggeredByAccelerator === true);
      },
    };
  });
}

export function applicationMenuTemplate(snapshot, platform, choose, nativeLabels = { file: "File" }) {
  const groups = (snapshot?.groups ?? []).map(({ label, items }) => ({
    label: menuLabel(label, platform),
    submenu: nativeEntries(items, platform, choose),
  }));
  if (platform === "darwin") return [{ role: "appMenu" }, ...groups];
  if (!groups.length) groups.push({ label: menuLabel(nativeLabels.file, platform), submenu: [] });
  if (groups[0].submenu.length) groups[0].submenu.push({ type: "separator" });
  groups[0].submenu.push({
    role: "quit",
    ...(nativeLabels.quit ? { label: menuLabel(nativeLabels.quit, platform) } : {}),
  });
  return groups;
}

/** Keep native menu actions scoped to the currently displayed editor and epoch. */
export function createMenuService(
  Menu,
  isActive,
  platform = process.platform,
  onInstalled = () => {},
  nativeLabels = () => ({ file: "File" }),
) {
  let currentPopup;
  let installed;
  let installedTab;
  let installedOnce = false;
  let installedFallback;
  let installedQuit;
  let pendingInstall;
  let installScheduled = false;

  function scheduleInstall() {
    if (installScheduled) return;
    installScheduled = true;
    setImmediate(() => {
      installScheduled = false;
      if (currentPopup || !pendingInstall) return;
      const { tab } = pendingInstall;
      pendingInstall = undefined;
      if (!tab || isActive(tab)) installNow(tab);
    });
  }

  function settle(record, selected) {
    if (currentPopup !== record) return;
    currentPopup = undefined;
    // Let the OS finish closing its native menu before resizing the editor.
    // A replacement popup keeps the newest application snapshot deferred.
    scheduleInstall();
    record.resolve(selected);
  }

  function cancel(tab, requestId) {
    const record = currentPopup;
    if (!record || (tab && record.tab !== tab) || (requestId !== undefined && record.requestId !== requestId))
      return;
    settle(record, null);
    try {
      if (!record.tab.context.window.isDestroyed()) record.menu.closePopup(record.tab.context.window);
    } catch {
      // The window can have closed while its menu was open.
    }
  }

  function installNow(tab) {
    const target = tab && isActive(tab) ? tab : undefined;
    const snapshot = target?.menuSnapshot;
    const labels = platform !== "darwin" ? nativeLabels() : { file: "File" };
    const fallback = !snapshot?.groups.length ? labels.file : undefined;
    if (
      installedOnce &&
      installedTab === target &&
      installed === snapshot &&
      installedFallback === fallback &&
      installedQuit === labels.quit
    )
      return;
    const template = applicationMenuTemplate(
      snapshot,
      platform,
      (id, accelerator) => {
        if (!target || !isActive(target) || target.menuSnapshot !== snapshot) return;
        target.view.webContents.send("harness:menus:action", { epoch: snapshot.epoch, id, accelerator });
      },
      labels,
    );
    try {
      Menu.setApplicationMenu(Menu.buildFromTemplate(template));
      installedOnce = true;
      installedTab = target;
      installed = snapshot;
      installedFallback = fallback;
      installedQuit = labels.quit;
      onInstalled(target);
    } catch (error) {
      console.error("[harness desktop] application menu could not be installed", error);
    }
  }

  function install(tab) {
    if (currentPopup || installScheduled) {
      pendingInstall = { tab };
      return;
    }
    // A request made after the last scheduled tick supersedes older requests.
    pendingInstall = undefined;
    installNow(tab);
  }

  return {
    install,
    setSnapshot(tab, raw) {
      const snapshot = normalizeApplicationMenu(raw);
      if (!snapshot) return false;
      tab.menuSnapshot = snapshot;
      if (isActive(tab)) install(tab);
      return true;
    },
    popup(tab, raw) {
      const request = normalizePopupRequest(raw);
      if (!isActive(tab) || !request?.items.length) return Promise.resolve(null);
      const point = popupPoint(request, tab.view.getBounds(), tab.view.webContents.getZoomFactor());
      if (!point) return Promise.resolve(null);
      cancel();
      return new Promise((resolve) => {
        const record = { tab, requestId: request.requestId, resolve, selected: null };
        try {
          record.menu = Menu.buildFromTemplate(
            nativeEntries(request.items, platform, (id) => {
              if (currentPopup === record && isActive(tab)) record.selected = id;
            }),
          );
          currentPopup = record;
          record.menu.popup({
            window: tab.context.window,
            ...point,
            callback: () => setImmediate(() => settle(record, isActive(tab) ? record.selected : null)),
          });
        } catch {
          if (currentPopup === record) settle(record, null);
          else resolve(null);
        }
      });
    },
    dismiss(tab, requestId) {
      if (text(requestId, MAX_ID)) cancel(tab, requestId);
    },
    cancel,
  };
}
