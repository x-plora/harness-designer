import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext, PluginRecord, PluginSource } from "@/app/context";
import { setLocale, t } from "@/i18n";
import { PLUGINS_KEY } from "@/plugins/api";
import { createPluginHost, pluginDisplayMetadata } from "@/plugins/host";
import { connectorSymbol } from "@/render/connectors";

const round: PluginSource = { kind: "builtin", value: "./plugins/connettore-tondo.js" };
const storage = new Map<string, string>();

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
  beforeEach(() => {
    storage.clear();
    // Load the shipped ES module through the same URL resolution as the renderer.
    vi.stubGlobal("document", {
      baseURI: new URL("../public/", import.meta.url).href,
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

  it("loads Russian messages and the connector symbol from the shipped plugin module", async () => {
    const { app } = fixture();
    const host = createPluginHost({ getApp: () => app, builtins: [round], allowExternal: false });
    await host.loadAll();
    expect(host.list().map(({ status }) => status)).toEqual(["enabled"]);
    expect(connectorSymbol("round")).toBeDefined();
    setLocale("ru");
    expect(t("plugin.connettore-tondo.style")).toBe("Круглый разъём (DIN)");
    expect(host.list().map((record) => pluginDisplayMetadata(record, t).name)).toEqual([
      "Круглый разъём (DIN)",
    ]);
    await host.setEnabled("connettore-tondo", false);
    expect(connectorSymbol("round")).toBeUndefined();
  });

  it("localizes disabled records without activating them and preserves external metadata", async () => {
    const { app } = fixture();
    storage.set(
      PLUGINS_KEY,
      JSON.stringify([
        {
          id: "connettore-tondo",
          name: "Connettore tondo (DIN)",
          description: "Old bilingual metadata",
          source: round,
          enabled: false,
        },
      ]),
    );
    const host = createPluginHost({ getApp: () => app, builtins: [round], allowExternal: false });
    await host.loadAll();
    expect(host.list().map(({ status }) => status)).toEqual(["disabled"]);
    const disabled = host.list()[0]!;
    setLocale("en");
    expect(pluginDisplayMetadata(disabled, t).name).toBe("Round connector (DIN)");
    setLocale("ru");
    expect(pluginDisplayMetadata(disabled, t).name).toBe("Круглый разъём (DIN)");
    expect(pluginDisplayMetadata(disabled, t).description).toBe(
      "Обозначение круглого разъёма и коды цветов DIN 47002.",
    );

    const external: PluginRecord = {
      ...disabled,
      source: { kind: "url", value: "https://example.test/plugins/connettore-tondo.js" },
    };
    expect(pluginDisplayMetadata(external, t)).toEqual({
      name: "Connettore tondo (DIN)",
      description: "Old bilingual metadata",
    });
  });

  it.each([true, false])(
    "ignores retired plugin settings while preserving the round plugin setting (web: %s)",
    async (allowExternal) => {
      const { app, toast } = fixture();
      vi.stubGlobal("document", { baseURI: "https://example.test/harness/", documentElement: { lang: "" } });
      const retired = {
        id: "metraggi",
        name: "Metraggi",
        enabled: true,
      };
      const external = {
        id: "external",
        name: "External",
        source: { kind: "url", value: "https://other.example/plugins/metraggi.js" },
        enabled: false,
      };
      storage.set(
        PLUGINS_KEY,
        JSON.stringify([
          { ...retired, source: { kind: "builtin", value: "./plugins/metraggi.js" } },
          { ...retired, source: { kind: "url", value: "plugins/metraggi.js" } },
          { id: "connettore-tondo", name: "Connettore tondo (DIN)", source: round, enabled: false },
          external,
        ]),
      );
      const host = createPluginHost({ getApp: () => app, builtins: [round], allowExternal });
      await host.loadAll();
      expect(host.list().map(({ id, status }) => ({ id, status }))).toEqual([
        { id: "connettore-tondo", status: "disabled" },
        ...(allowExternal ? [{ id: "external", status: "disabled" }] : []),
      ]);
      expect(toast.error).not.toHaveBeenCalled();
      expect(connectorSymbol("round")).toBeUndefined();
    },
  );

  it("uses the localized built-in name in host success and failure messages", async () => {
    setLocale("ru");
    const success = fixture();
    const host = createPluginHost({ getApp: () => success.app, builtins: [round] });
    await host.install(round);
    expect(success.toast.show).toHaveBeenCalledWith(expect.stringContaining("Круглый разъём (DIN)"));
    await host.setEnabled("connettore-tondo", false);

    const failure = fixture(true);
    const failingHost = createPluginHost({ getApp: () => failure.app, builtins: [round] });
    expect((await failingHost.install(round)).status).toBe("failed");
    expect(failure.toast.error).toHaveBeenCalledWith(expect.stringContaining("Круглый разъём (DIN)"));
    expect(connectorSymbol("round")).toBeUndefined();
  });
});
