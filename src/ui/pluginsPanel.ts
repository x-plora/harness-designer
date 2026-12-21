/**
 * The plugin panel: the installed list with status and contributions, enable,
 * disable and remove, plus installing from a URL or from
 * file locale.
 *
 * The trust warning is the first thing shown: a plugin runs with the same
 * permissions as the page, so the decision to install one should be informed.
 */
import type { AppContext, PluginRecord } from "@/app/context";
import { isDesktop } from "@/app/desktop";
import { createButton } from "./form-controls";

interface PluginPanelState {
  changed: boolean;
  content?: HTMLElement;
  render?: () => void;
}

// Plugin activation can refresh the entire panel before its initiating action
// completes. Keep that panel's reload hint and the current renderer together.
const panelStates = new WeakMap<HTMLElement, PluginPanelState>();

export function renderPluginsPanel(app: AppContext, host: HTMLElement): void {
  const { t } = app;
  const document = host.ownerDocument;
  const state = panelStates.get(host) ?? { changed: false };
  panelStates.set(host, state);

  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // The host may also contain sections rendered by plugins. Only replace our
  // own controls when an asynchronous plugin action finishes.
  const content = make("div", "plugins-panel");
  if (state.content?.parentElement === host) state.content.replaceWith(content);
  else host.append(content);
  state.content = content;

  const markChanged = (): void => {
    state.changed = true;
    if (host.isConnected) state.render?.();
  };

  const fileInput = make("input");
  fileInput.type = "file";
  fileInput.accept = ".js,.mjs,text/javascript";
  fileInput.hidden = true;
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) void installFromFile(file);
  });

  async function installFromUrl(): Promise<void> {
    const url = await app.dialogs.prompt({
      title: t("plugins.url.title"),
      label: t("plugins.url.label"),
      placeholder: t("plugins.url.placeholder"),
    });
    const value = url?.trim();
    if (!value) return;
    await install({ kind: "url", value });
  }

  async function installFromFile(file: File): Promise<void> {
    let code: string;
    try {
      code = await file.text();
    } catch {
      app.toast.error(t("plugins.error.fileRead"));
      return;
    }
    await install({ kind: "inline", value: code });
  }

  async function install(source: { kind: "url" | "inline"; value: string }): Promise<void> {
    try {
      await app.plugins.install(source);
    } catch (err) {
      app.toast.error(err instanceof Error ? err.message : String(err));
    }
    markChanged();
  }

  async function toggle(record: PluginRecord): Promise<void> {
    await app.plugins.setEnabled(record.id, record.status === "disabled");
    markChanged();
  }

  async function remove(record: PluginRecord): Promise<void> {
    const ok = await app.dialogs.confirm({
      title: t("plugins.remove"),
      body: t("plugins.remove.body", { name: record.name }),
      confirmLabel: t("plugins.remove"),
      danger: true,
    });
    if (!ok) return;
    app.plugins.remove(record.id);
    markChanged();
  }

  /** The "v1.2 · by Someone · built-in" line, with only the parts actually known. */
  function metaLine(record: PluginRecord): string {
    const parts: string[] = [];
    if (record.version) parts.push(`v${record.version}`);
    if (record.author) parts.push(t("plugins.author", { author: record.author }));
    if (record.source.kind === "builtin") parts.push(t("plugins.builtin"));
    else if (record.source.kind === "url") parts.push(t("plugins.source.url", { url: record.source.value }));
    else parts.push(t("plugins.source.file"));
    return parts.join(" · ");
  }

  function statusChip(record: PluginRecord): HTMLElement {
    const map = {
      enabled: { cls: "chip chip--ok", key: "plugins.enabled" },
      disabled: { cls: "chip chip--off", key: "plugins.disabled" },
      failed: { cls: "chip chip--error", key: "plugins.failed" },
    } as const;
    const style = map[record.status];
    return make("span", style.cls, t(style.key));
  }

  function namedAction(label: string, pluginName: string, danger = false): ReturnType<typeof createButton> {
    const button = createButton(
      label,
      {
        variant: danger ? "danger" : "neutral",
        appearance: danger ? "plain" : "outlined",
      },
      document,
    );
    const accessibleName = `${label} · ${pluginName}`;
    button.setAttribute("aria-label", accessibleName);
    void button.updateComplete.then(() => {
      if (button.isConnected) button.button.setAttribute("aria-label", accessibleName);
    });
    return button;
  }

  function card(record: PluginRecord): HTMLElement {
    const box = make("div", "plugin");
    const { name, description } = record;

    const head = make("div", "plugin__head");
    head.append(make("span", "plugin__name", name), statusChip(record));
    box.append(head, make("div", "plugin__meta", metaLine(record)));

    if (description) box.append(make("div", "plugin__meta", description));
    if (record.contributions.length > 0) {
      const list = record.contributions.map((key) => t(key)).join(", ");
      box.append(make("div", "plugin__meta", t("plugins.contributes", { list })));
    }
    if (record.error) box.append(make("div", "plugin__error", record.error));

    const actions = make("div", "plugin__actions");
    const enabled = record.status !== "disabled";
    const toggleBtn = namedAction(t(enabled ? "plugins.disable" : "plugins.enable"), name);
    toggleBtn.addEventListener("click", () => void toggle(record));
    actions.append(toggleBtn);

    // a built-in plugin cannot be uninstalled: it would come back at next startup
    if (record.source.kind !== "builtin") {
      const removeBtn = namedAction(t("plugins.remove"), name, true);
      removeBtn.addEventListener("click", () => void remove(record));
      actions.append(removeBtn);
    }

    box.append(actions);
    return box;
  }

  function render(): void {
    content.replaceChildren();

    content.append(make("p", "muted", t(isDesktop ? "plugins.desktopBuiltinsOnly" : "plugins.trustWarning")));

    if (!isDesktop) {
      const tools = make("div", "stack");
      const urlBtn = createButton(
        t("plugins.addFromUrl"),
        { variant: "neutral", appearance: "outlined" },
        document,
      );
      urlBtn.addEventListener("click", () => void installFromUrl());
      const fileBtn = createButton(
        t("plugins.addFromFile"),
        { variant: "neutral", appearance: "outlined" },
        document,
      );
      fileBtn.addEventListener("click", () => fileInput.click());
      tools.append(urlBtn, fileBtn, fileInput);
      content.append(tools);
    }

    const records = app.plugins.list();
    const section = make("div", "field");
    section.append(make("div", "field__label", t("plugins.installed")));
    if (records.length === 0) {
      section.append(make("p", "muted", t("plugins.none")));
    } else {
      for (const record of records) section.append(card(record));
    }
    content.append(section);

    if (state.changed) content.append(make("p", "muted", t("plugins.reloadHint")));

    // The guide is available directly from the plugin panel.
    const docs = createButton(
      t("plugins.docsLink"),
      { variant: "neutral", appearance: "outlined" },
      document,
    );
    docs.addEventListener("click", () => app.showPluginGuide());
    content.append(docs);
  }

  state.render = render;
  render();
}
