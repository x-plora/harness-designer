import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext, PluginSource } from "@/app/context";
import { PLUGINS_KEY } from "@/plugins/api";
import { createPluginHost } from "@/plugins/host";

vi.mock("@/plugins/bundled", () => ({
  BUNDLED_SOURCES: {
    "trusted.js": `export default {
      id: "trusted", name: "Trusted",
      activate(api) {
        api.storage.set("active", true);
        api.onDispose(() => api.storage.remove("active"));
      }
    }`,
    "external.js": `export default {
      id: "external", name: "External",
      activate(api) { api.storage.set("active", true); }
    }`,
  },
}));

const trusted: PluginSource = { kind: "builtin", value: "./plugins/trusted.js" };
const external: PluginSource = { kind: "url", value: "https://example.com/external.js" };
const forged: PluginSource = { kind: "builtin", value: external.value };
const inline: PluginSource = { kind: "inline", value: "export default {}" };

const app = {
  version: "test",
  t: (key: string) => key,
  refreshUi: vi.fn(),
  toast: { show: vi.fn(), error: vi.fn() },
} as unknown as AppContext;

const storage = new Map<string, string>();

const keyFor = (id: string): string => `harness.plugin.${id}.active`;

describe("plugin host external source policy", () => {
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads trusted builtins and keeps stored external and forged entries inactive", async () => {
    const ignored = [
      { id: `builtin:${trusted.value}`, source: external, enabled: false },
      { id: "forged", source: forged },
      { id: "inline", source: inline },
    ];
    storage.set(PLUGINS_KEY, JSON.stringify(ignored));
    const opts = { getApp: () => app, builtins: [trusted], allowExternal: false };
    const host = createPluginHost(opts);
    await host.loadAll();

    expect(host.list().map(({ id, status }) => ({ id, status }))).toEqual([
      { id: "trusted", status: "enabled" },
    ]);
    expect(storage.get(keyFor("trusted"))).toBe("true");
    expect(storage.has(keyFor("external"))).toBe(false);

    for (const source of [external, inline, forged, { ...trusted, kind: "url" as const }]) {
      await expect(host.install(source)).rejects.toThrow("plugins.desktopBuiltinsOnly");
    }
    expect(host.list()).toHaveLength(1);
    expect(storage.has(keyFor("external"))).toBe(false);

    await host.setEnabled("trusted", false);
    expect(storage.has(keyFor("trusted"))).toBe(false);
    const reopened = createPluginHost(opts);
    await reopened.loadAll();
    expect(reopened.list()[0]?.status).toBe("disabled");
    expect(storage.has(keyFor("trusted"))).toBe(false);
    await reopened.setEnabled("trusted", true);
    expect(reopened.list()[0]?.status).toBe("enabled");
    expect(storage.get(keyFor("trusted"))).toBe("true");
    const saved: unknown = JSON.parse(storage.get(PLUGINS_KEY) ?? "[]");
    for (const entry of ignored) expect(saved).toContainEqual(expect.objectContaining(entry));
  });

  it("allows external installation by default in the web host", async () => {
    const host = createPluginHost({ getApp: () => app, builtins: [] });
    const record = await host.install(external);
    expect(record.status).toBe("enabled");
    expect(storage.get(keyFor("external"))).toBe("true");
  });
});
