import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext, Command, PluginSource } from "@/app/context";
import { colorOf } from "@/core/colors";
import { PLUGINS_KEY } from "@/plugins/api";
import { createPluginHost } from "@/plugins/host";
import { connectorSymbol } from "@/render/connectors";

const pluginSources = {
  "trusted.mjs": `export default {
      id: "trusted", name: "Trusted",
      activate(api) {
        api.commands.register({ id: "trusted.command", titleKey: "trusted.command", run() {} });
        api.storage.set("active", true);
        api.onDispose(() => api.storage.remove("active"));
      }
    }`,
  "second.mjs": `export default {
      id: "second", name: "Second",
      activate(api) {
        api.commands.register({ id: "second.command", titleKey: "second.command", run() {} });
      }
    }`,
  "delayed.mjs": `export default {
      id: "delayed", name: "Delayed",
      async activate(api) {
        api.commands.register({ id: "delayed.command", titleKey: "delayed.command", run() {} });
        await api.ui.confirm({ title: "Wait", body: "Wait" });
      }
    }`,
  "external.mjs": `export default {
      id: "external", name: "External",
      activate(api) { api.storage.set("active", true); }
    }`,
  "graphics.mjs": `export default {
      id: "graphics", name: "Graphics",
      activate(api) {
        let revoke;
        api.commands.register({ id: "graphics.symbol", titleKey: "graphics.symbol", run() {
          revoke = api.symbols.registerConnector({ id: "graphics.symbol", labelKey: "graphics.symbol", tip: 10, draw() {} });
        }});
        api.commands.register({ id: "graphics.remove", titleKey: "graphics.remove", run() { revoke(); revoke(); }});
        api.commands.register({ id: "graphics.color", titleKey: "graphics.color", run() {
          api.colors.registerName("graphics-color", "#abcdef");
        }});
      }
    }`,
};

const trusted: PluginSource = { kind: "builtin", value: "./plugins/trusted.mjs" };
const second: PluginSource = { kind: "builtin", value: "./plugins/second.mjs" };
const delayed: PluginSource = { kind: "builtin", value: "./plugins/delayed.mjs" };
const external: PluginSource = { kind: "url", value: "https://example.com/external.js" };
const forged: PluginSource = { kind: "builtin", value: external.value };
const inline: PluginSource = { kind: "inline", value: "export default {}" };
const graphics: PluginSource = { kind: "builtin", value: "./plugins/graphics.mjs" };

let pluginRoot: string;

function fixture() {
  const dispose = vi.fn();
  const register = vi.fn<(command: Command) => () => void>(() => dispose);
  const confirm = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
  const redrawBoard = vi.fn();
  const redrawSchematic = vi.fn();
  const invalidateSchematic = vi.fn();
  const app = {
    version: "test",
    t: (key: string) => key,
    refreshUi: vi.fn(),
    toast: { show: vi.fn(), error: vi.fn() },
    commands: { register },
    dialogs: { confirm },
    renderer: { requestRedraw: redrawBoard },
    schematic: { requestRedraw: redrawSchematic, invalidate: invalidateSchematic },
  } as unknown as AppContext;
  return { app, register, dispose, confirm, redrawBoard, redrawSchematic, invalidateSchematic };
}

const storage = new Map<string, string>();
const writeStorage = vi.fn((key: string, value: string) => storage.set(key, value));

const keyFor = (id: string): string => `harness.plugin.${id}.active`;
const preferenceKey = (source: PluginSource): string =>
  `${PLUGINS_KEY}.builtin.${encodeURIComponent(source.value)}`;

/** A separate event target models each renderer's storage notification. */
function editor() {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  return target;
}

function notifyStorage(
  target: EventTarget,
  source: PluginSource,
  newValue = storage.get(preferenceKey(source)),
) {
  target.dispatchEvent(Object.assign(new Event("storage"), { key: preferenceKey(source), newValue }));
}

describe("plugin host external source policy", () => {
  beforeAll(async () => {
    pluginRoot = await mkdtemp(join(tmpdir(), "harness-plugins-"));
    const directory = join(pluginRoot, "plugins");
    await mkdir(directory);
    await Promise.all(
      Object.entries(pluginSources).map(([name, source]) => writeFile(join(directory, name), source)),
    );
  });

  afterAll(async () => {
    if (pluginRoot) await rm(pluginRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    storage.clear();
    writeStorage.mockClear();
    vi.stubGlobal("document", { baseURI: pathToFileURL(join(pluginRoot, "index.html")).href });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: writeStorage,
      removeItem: (key: string) => storage.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads trusted builtins and keeps stored external and forged entries inactive", async () => {
    const { app } = fixture();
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

  it("allows URL plugin installation when external plugins are permitted", async () => {
    const { app } = fixture();
    const host = createPluginHost({ getApp: () => app, builtins: [] });
    const record = await host.install({ kind: "url", value: "./plugins/external.mjs" });
    expect(record.status).toBe("enabled");
    expect(storage.get(keyFor("external"))).toBe("true");
  });

  it("redraws the board when a plugin registers or revokes a connector symbol", async () => {
    const { app, register, redrawBoard } = fixture();
    const host = createPluginHost({ getApp: () => app, builtins: [] });
    expect((await host.install(graphics)).status).toBe("enabled");
    const run = (id: string) => register.mock.calls.find(([cmd]) => cmd.id === id)![0].run(app);

    await run("graphics.symbol");
    expect(connectorSymbol("graphics.symbol")).toBeDefined();
    expect(redrawBoard).toHaveBeenCalledTimes(1);

    await run("graphics.remove");
    expect(connectorSymbol("graphics.symbol")).toBeUndefined();
    expect(redrawBoard).toHaveBeenCalledTimes(2);

    await run("graphics.symbol");
    await host.setEnabled("graphics", false);
    expect(connectorSymbol("graphics.symbol")).toBeUndefined();
    expect(redrawBoard).toHaveBeenCalledTimes(4);
  });

  it("redraws both views and invalidates the schematic when a plugin registers a colour", async () => {
    const { app, register, redrawBoard, redrawSchematic, invalidateSchematic } = fixture();
    const host = createPluginHost({ getApp: () => app, builtins: [] });
    expect((await host.install(graphics)).status).toBe("enabled");

    await register.mock.calls.find(([cmd]) => cmd.id === "graphics.color")![0].run(app);
    expect(colorOf("graphics-color")).toBe("#abcdef");
    expect(redrawBoard).toHaveBeenCalledTimes(1);
    expect(invalidateSchematic).toHaveBeenCalledTimes(1);
    expect(redrawSchematic).toHaveBeenCalledTimes(1);
    expect(invalidateSchematic.mock.invocationCallOrder[0]).toBeLessThan(
      redrawSchematic.mock.invocationCallOrder[0]!,
    );

    await host.setEnabled("graphics", false);
    expect(colorOf("graphics-color")).toBe("#abcdef");
  });

  it("reuses legacy builtin preferences without writing during startup", async () => {
    const { app, register } = fixture();
    const previous = JSON.stringify([{ id: "trusted", name: "Trusted", source: trusted, enabled: false }]);
    storage.set(PLUGINS_KEY, previous);
    const host = createPluginHost({ getApp: () => app, builtins: [trusted], allowExternal: false });
    await host.loadAll();
    await host.loadAll();
    expect(host.list()[0]).toMatchObject({ id: "trusted", name: "Trusted", status: "disabled" });
    expect(register).not.toHaveBeenCalled();
    expect(writeStorage).not.toHaveBeenCalled();
    expect(storage.get(PLUGINS_KEY)).toBe(previous);
  });

  it("reconciles independent writes in different tabs without rewriting preferences", async () => {
    const first = fixture();
    const other = fixture();
    const aEvents = editor();
    const a = createPluginHost({
      getApp: () => first.app,
      builtins: [trusted, second],
      allowExternal: false,
    });
    await a.loadAll();
    const bEvents = editor();
    const b = createPluginHost({
      getApp: () => other.app,
      builtins: [trusted, second],
      allowExternal: false,
    });
    await b.loadAll();
    expect(first.register).toHaveBeenCalledTimes(2);
    expect(other.register).toHaveBeenCalledTimes(2);
    expect(storage.has(PLUGINS_KEY)).toBe(false);

    // Both changes are saved before the renderer receives the other's notification.
    await Promise.all([a.setEnabled("trusted", false), b.setEnabled("second", false)]);
    const trustedDisabled = storage.get(preferenceKey(trusted));
    const secondDisabled = storage.get(preferenceKey(second));
    expect(trustedDisabled).toBeDefined();
    expect(secondDisabled).toBeDefined();
    writeStorage.mockClear();
    notifyStorage(aEvents, second);
    notifyStorage(bEvents, trusted);
    notifyStorage(bEvents, trusted);
    await vi.waitFor(() => {
      expect(a.list().map(({ status }) => status)).toEqual(["disabled", "disabled"]);
      expect(b.list().map(({ status }) => status)).toEqual(["disabled", "disabled"]);
    });
    expect(first.dispose).toHaveBeenCalledTimes(2);
    expect(other.dispose).toHaveBeenCalledTimes(2);
    expect(writeStorage).not.toHaveBeenCalled();
    expect(first.redrawBoard).toHaveBeenCalled();
    expect(other.redrawSchematic).toHaveBeenCalled();

    // Reopening retains both choices, including the names of disabled plugins.
    const reopened = createPluginHost({
      getApp: () => fixture().app,
      builtins: [trusted, second],
      allowExternal: false,
    });
    await reopened.loadAll();
    expect(reopened.list().map(({ status, name }) => [status, name])).toEqual([
      ["disabled", "Trusted"],
      ["disabled", "Second"],
    ]);
    expect(storage.get(preferenceKey(trusted))).toBe(trustedDisabled);
    expect(storage.get(preferenceKey(second))).toBe(secondDisabled);

    await a.setEnabled("trusted", true);
    notifyStorage(bEvents, trusted, trustedDisabled); // old event, current value is enabled
    notifyStorage(bEvents, trusted);
    await vi.waitFor(() => expect(b.list().find(({ id }) => id === "trusted")?.status).toBe("enabled"));
    expect(first.register).toHaveBeenCalledTimes(3);
    expect(other.register).toHaveBeenCalledTimes(3);
    await a.install(trusted);
    expect(first.register).toHaveBeenCalledTimes(3);

    bEvents.dispatchEvent(new Event("pagehide"));
    await a.setEnabled("trusted", false);
    notifyStorage(bEvents, trusted);
    expect(b.list().find(({ id }) => id === "trusted")?.status).toBe("enabled");
    expect(other.dispose).toHaveBeenCalledTimes(2);
  });

  it("serializes an in-flight activation with a newer local or remote disable", async () => {
    const { app, register, dispose, confirm } = fixture();
    let finish!: (value: boolean) => void;
    confirm.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const target = editor();
    const host = createPluginHost({ getApp: () => app, builtins: [delayed], allowExternal: false });
    const startup = host.loadAll();
    await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(1));

    const disable = host.setEnabled("delayed", false);
    const saved = storage.get(preferenceKey(delayed));
    expect(saved).toBeDefined();
    const enable = host.setEnabled("delayed", true);
    // Another renderer disables the same plugin while activation is pending.
    storage.set(preferenceKey(delayed), saved!);
    writeStorage.mockClear();
    notifyStorage(target, delayed);
    notifyStorage(target, delayed);
    expect(register).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    finish(true);
    await Promise.all([startup, disable, enable]);
    await vi.waitFor(() => expect(host.list()[0]?.status).toBe("disabled"));
    expect(register).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(writeStorage).not.toHaveBeenCalled();
    expect(storage.get(preferenceKey(delayed))).toBe(saved);
  });
});
