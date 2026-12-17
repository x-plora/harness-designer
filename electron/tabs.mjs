/* Loaded as a classic local script: no module fetch across file:// origins. */
(() => {
  const bridge = window.harnessTabs;
  const strip = document.querySelector(".tab-strip");
  const list = document.getElementById("tab-list");
  const newTab = document.getElementById("new-tab");
  if (!bridge || !strip || !list || !newTab) return;

  const cells = new Map();
  const defaults = {
    aria: "Tabs",
    new: "New tab",
    close: "Close {name}",
    dirty: "Unsaved changes",
    stale: "Changed on disk",
    protectedSource: "Protected source",
  };
  let order = [];
  let activeId = "";

  const run = (action) => {
    Promise.resolve()
      .then(action)
      .catch((error) => console.error("Tab action failed", error));
  };

  function focusTab(id) {
    const cell = cells.get(id);
    if (!cell) return;
    cell.select.focus({ preventScroll: true });
    cell.item.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function navigate(event, id) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Delete") {
      event.preventDefault();
      run(() => bridge.closeTab(id));
      return;
    }

    const index = order.indexOf(id);
    let target;
    switch (event.key) {
      case "ArrowLeft":
        target = order[(index + order.length - 1) % order.length];
        break;
      case "ArrowRight":
        target = order[(index + 1) % order.length];
        break;
      case "Home":
        target = order[0];
        break;
      case "End":
        target = order.at(-1);
        break;
      default:
        return;
    }
    if (!target) return;
    event.preventDefault();
    focusTab(target);
    run(() => bridge.activate(target));
  }

  function createCell(id) {
    const item = document.createElement("div");
    item.className = "tab";
    item.dataset.tabId = id;
    item.setAttribute("role", "presentation");

    const select = document.createElement("button");
    select.type = "button";
    select.className = "tab-select";
    select.setAttribute("role", "tab");
    select.addEventListener("click", () => run(() => bridge.activate(id)));
    select.addEventListener("keydown", (event) => navigate(event, id));

    const title = document.createElement("span");
    title.className = "tab-title";
    const statuses = document.createElement("span");
    statuses.className = "tab-statuses";
    statuses.setAttribute("aria-hidden", "true");
    select.append(title, statuses);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "tab-close";
    const cross = document.createElement("span");
    cross.textContent = "×";
    cross.setAttribute("aria-hidden", "true");
    close.append(cross);
    close.addEventListener("click", () => run(() => bridge.closeTab(id)));
    item.append(select, close);

    const cell = { item, select, title, statuses, close };
    cells.set(id, cell);
    return cell;
  }

  function updateCell(cell, tab, selected, labels) {
    cell.item.classList.toggle("is-selected", selected);
    cell.select.setAttribute("aria-selected", String(selected));
    cell.select.tabIndex = selected ? 0 : -1;
    cell.close.tabIndex = selected ? 0 : -1;
    cell.title.textContent = tab.title;

    const states = [
      { show: tab.dirty, cls: "dirty", label: labels.dirty },
      { show: tab.stale, cls: "stale", label: labels.stale, glyph: "!" },
      { show: tab.requiresNewCopy, cls: "protected", label: labels.protectedSource },
    ].filter(({ show }) => show);
    cell.statuses.replaceChildren(
      ...states.map(({ cls, glyph }) => {
        const indicator = document.createElement("span");
        indicator.className = `status status-${cls}`;
        if (glyph) indicator.textContent = glyph;
        return indicator;
      }),
    );
    const description = [tab.title, ...states.map(({ label }) => label)];
    cell.select.title = description.join("\n");
    cell.select.setAttribute("aria-label", description.join(", "));
    const closeLabel = labels.close.replaceAll("{name}", () => tab.title);
    cell.close.title = closeLabel;
    cell.close.setAttribute("aria-label", closeLabel);
  }

  function render(state) {
    const labels = { ...defaults, ...state.labels };
    const previousFocus = document.activeElement?.closest?.("[data-tab-id]");
    const focusId = document.hasFocus() ? previousFocus?.dataset.tabId : undefined;
    const nextIds = new Set(state.tabs.map(({ id }) => id));
    for (const [id, cell] of cells) {
      if (!nextIds.has(id)) {
        cell.item.remove();
        cells.delete(id);
      }
    }

    document.documentElement.lang = state.locale;
    document.documentElement.dataset.theme = state.theme;
    strip.setAttribute("aria-label", labels.aria);
    list.setAttribute("aria-label", labels.aria);
    newTab.title = labels.new;
    newTab.setAttribute("aria-label", labels.new);
    newTab.disabled = false;

    let before = list.firstElementChild;
    for (const tab of state.tabs) {
      const cell = cells.get(tab.id) ?? createCell(tab.id);
      updateCell(cell, tab, tab.id === state.activeId, labels);
      if (cell.item !== before) list.insertBefore(cell.item, before);
      before = cell.item.nextElementSibling;
    }

    order = state.tabs.map(({ id }) => id);
    if (focusId && !nextIds.has(focusId)) {
      if (cells.has(state.activeId)) focusTab(state.activeId);
      else newTab.focus();
    } else if (activeId !== state.activeId) {
      cells.get(state.activeId)?.item.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    activeId = state.activeId;
  }

  newTab.addEventListener("click", () => run(() => bridge.newTab()));
  list.addEventListener(
    "wheel",
    (event) => {
      if (!event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const step = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? list.clientWidth : 1;
      const before = list.scrollLeft;
      list.scrollLeft += event.deltaY * step;
      if (list.scrollLeft !== before) event.preventDefault();
    },
    { passive: false },
  );

  // Subscribe first so a delayed initial IPC reply cannot overwrite a newer push.
  let received = false;
  const unsubscribe = bridge.onState((state) => {
    received = true;
    render(state);
  });
  window.addEventListener("pagehide", () => unsubscribe(), { once: true });
  bridge
    .getState()
    .then((state) => {
      if (!received) render(state);
    })
    .catch((error) => console.error("Could not load tabs", error));
})();
