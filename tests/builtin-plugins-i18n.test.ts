import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext, PluginSource } from "@/app/context";
import { getLocale, locales, removePluginMessages, setLocale, t } from "@/i18n";
import { en as messagesEn } from "@/i18n/en";
import { PLUGINS_KEY } from "@/plugins/api";
import { createPluginHost } from "@/plugins/host";
import { connectorSymbol } from "@/render/connectors";

const localized: PluginSource = { kind: "builtin", value: "./localized.mjs" };
const overrides: PluginSource = { kind: "builtin", value: "./override.mjs" };
const storage = new Map<string, string>();
let pluginRoot: string;

function fixture(failRegistration = false) {
  const toast = { show: vi.fn(), error: vi.fn() };
  const redraw = vi.fn();
  if (failRegistration) {
    redraw.mockImplementationOnce(() => {
      throw new Error("Registration failed");
    });
  }
  const app = {
    t,
    version: "test",
    refreshUi: vi.fn(),
    renderer: { requestRedraw: redraw },
    schematic: { requestRedraw: vi.fn(), invalidate: vi.fn() },
    toast,
  } as unknown as AppContext;
  return { app, toast };
}

describe("built-in plugin localization", () => {
  beforeAll(async () => {
    pluginRoot = await mkdtemp(join(tmpdir(), "harness-localized-plugin-"));
    await writeFile(
      join(pluginRoot, "localized.mjs"),
      `export default {
        id: "localized", name: "Localized fixture", description: "Fixture description",
        activate(api) {
          api.i18n.add("en", { "plugin.localized.style": "Example symbol" });
          api.i18n.add("it", { "plugin.localized.style": "Simbolo di esempio" });
          api.i18n.add("ru", { "plugin.localized.style": "Пример обозначения" });
          api.symbols.registerConnector({
            id: "localized.symbol", labelKey: "plugin.localized.style", tip: 10, draw() {}
          });
        }
      };`,
    );
    await writeFile(
      join(pluginRoot, "override.mjs"),
      `export default {
        id: "override", name: "Override fixture",
        activate(api) {
          api.i18n.add("en", { "guide.doubleClick": "Hacked", "plugin.override.ok": "OK" });
          api.i18n.registerLocale("fi", "Suomi", { "plugin.override.ok": "OK-fi" });
        }
      };`,
    );
  });

  afterAll(async () => {
    if (pluginRoot) await rm(pluginRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    storage.clear();
    // Load the test plugin through the same URL resolution as the renderer.
    vi.stubGlobal("document", {
      baseURI: pathToFileURL(join(pluginRoot, "index.html")).href,
      documentElement: { lang: "" },
    });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
  });

  afterEach(() => {
    setLocale("it");
    vi.unstubAllGlobals();
  });

  it("loads plugin translations and revokes its connector symbol on disable", async () => {
    const { app } = fixture();
    const host = createPluginHost({ getApp: () => app, builtins: [localized], allowExternal: false });
    await host.loadAll();
    expect(host.list().map(({ status }) => status)).toEqual(["enabled"]);
    const symbol = connectorSymbol("localized.symbol")!;
    expect(symbol).toBeDefined();
    setLocale("en");
    expect(t(symbol.labelKey)).toBe("Example symbol");
    setLocale("it");
    expect(t(symbol.labelKey)).toBe("Simbolo di esempio");
    setLocale("ru");
    expect(t(symbol.labelKey)).toBe("Пример обозначения");
    expect(host.list()[0]?.name).toBe("Localized fixture");
    await host.setEnabled("localized", false);
    expect(connectorSymbol("localized.symbol")).toBeUndefined();
    expect(t("plugin.localized.style")).toBe("plugin.localized.style");
  });

  it("protects built-in keys and removes a plugin language on disable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const { app } = fixture();
      const host = createPluginHost({
        getApp: () => app,
        builtins: [overrides],
        allowExternal: false,
      });
      await host.loadAll();
      setLocale("en");
      expect(t("guide.doubleClick")).toBe(messagesEn["guide.doubleClick"]);
      expect(t("plugin.override.ok")).toBe("OK");

      setLocale("fi");
      expect(locales()).toContain("fi");
      expect(t("plugin.override.ok")).toBe("OK-fi");

      await host.setEnabled("override", false);
      expect(locales()).not.toContain("fi");
      expect(getLocale()).not.toBe("fi");
      expect(t("plugin.override.ok")).toBe("plugin.override.ok");
    } finally {
      removePluginMessages("override");
      warn.mockRestore();
    }
  });

  it("preserves saved metadata for a disabled plugin without activating it", async () => {
    const { app } = fixture();
    storage.set(
      PLUGINS_KEY,
      JSON.stringify([
        {
          id: "localized",
          name: "Saved fixture name",
          description: "Saved fixture description",
          source: localized,
          enabled: false,
        },
      ]),
    );
    const host = createPluginHost({ getApp: () => app, builtins: [localized], allowExternal: false });
    await host.loadAll();
    expect(host.list().map(({ status }) => status)).toEqual(["disabled"]);
    const metadata = { name: "Saved fixture name", description: "Saved fixture description" };
    setLocale("en");
    expect(host.list()[0]).toMatchObject(metadata);
    setLocale("ru");
    expect(host.list()[0]).toMatchObject(metadata);
    expect(connectorSymbol("localized.symbol")).toBeUndefined();
  });

  it.each([true, false])(
    "ignores retired bundled plugins while respecting the external plugin policy (allowExternal: %s)",
    async (allowExternal) => {
      const { app, toast } = fixture();
      vi.stubGlobal("document", { baseURI: "https://example.test/harness/", documentElement: { lang: "" } });
      const report = {
        id: "metraggi",
        name: "Metraggi",
        enabled: true,
      };
      const round = {
        id: "connettore-tondo",
        name: "Connettore tondo (DIN)",
        enabled: true,
      };
      // A third-party module with a similar URL remains external.
      const otherReport = {
        ...report,
        name: "External report",
        source: { kind: "url", value: "https://other.example/plugins/metraggi.js" },
        enabled: false,
      };
      const otherRound = {
        ...round,
        name: "External connector",
        source: { kind: "url", value: "https://other.example/plugins/connettore-tondo.js" },
        enabled: false,
      };
      const retiredRoundSource = { kind: "builtin" as const, value: "./plugins/connettore-tondo.js" };
      const saved = JSON.stringify([
        { ...report, source: { kind: "builtin", value: "./plugins/metraggi.js" } },
        { ...report, source: { kind: "url", value: "plugins/metraggi.js" } },
        { ...round, source: retiredRoundSource },
        { ...round, source: { kind: "url", value: "plugins/connettore-tondo.js" } },
        otherReport,
        otherRound,
      ]);
      const preferenceKey = `${PLUGINS_KEY}.builtin.${encodeURIComponent(retiredRoundSource.value)}`;
      const preference = JSON.stringify({ ...round, source: retiredRoundSource });
      storage.set(PLUGINS_KEY, saved);
      storage.set(preferenceKey, preference);
      const host = createPluginHost({ getApp: () => app, builtins: [], allowExternal });
      await host.loadAll();
      expect(host.list().map(({ name, status }) => ({ name, status }))).toEqual(
        allowExternal
          ? [
              { name: "External report", status: "disabled" },
              { name: "External connector", status: "disabled" },
            ]
          : [],
      );
      expect(toast.error).not.toHaveBeenCalled();
      expect(storage.get(preferenceKey)).toBe(preference);
      if (!allowExternal) {
        await expect(host.install(retiredRoundSource)).rejects.toThrow(t("plugins.desktopBuiltinsOnly"));
        await host.setEnabled(round.id, false);
        expect(host.list()).toEqual([]);
        expect(storage.get(PLUGINS_KEY)).toBe(saved);
        expect(storage.get(preferenceKey)).toBe(preference);
      }
    },
  );

  it("uses declared plugin metadata in host success and failure messages", async () => {
    setLocale("ru");
    const success = fixture();
    const host = createPluginHost({ getApp: () => success.app, builtins: [localized] });
    await host.install(localized);
    expect(success.toast.show).toHaveBeenCalledWith(expect.stringContaining("Localized fixture"));
    await host.setEnabled("localized", false);

    const failure = fixture(true);
    const failingHost = createPluginHost({ getApp: () => failure.app, builtins: [localized] });
    expect((await failingHost.install(localized)).status).toBe("failed");
    expect(failure.toast.error).toHaveBeenCalledWith(expect.stringContaining("Localized fixture"));
    expect(connectorSymbol("localized.symbol")).toBeUndefined();
  });
});
