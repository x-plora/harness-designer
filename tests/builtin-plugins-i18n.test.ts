import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext, Command, PluginRecord, PluginSource } from "@/app/context";
import { normalizeDoc } from "@/core/doc";
import { parseLengthMm } from "@/core/length";
import { Store } from "@/core/store";
import { validateDoc } from "@/core/validate";
import { setLocale, t } from "@/i18n";
import { PLUGINS_KEY } from "@/plugins/api";
import { createPluginHost, pluginDisplayMetadata } from "@/plugins/host";

// Exercise the actual shipped plugin sources through the standalone loader.
vi.mock("@/plugins/bundled", async () => await import("@/plugins/bundled.standalone"));

const metraggi: PluginSource = { kind: "builtin", value: "./plugins/metraggi.js" };
const round: PluginSource = { kind: "builtin", value: "./plugins/connettore-tondo.js" };
const storage = new Map<string, string>();

function fixture(failRegistration = false) {
  const toast = { show: vi.fn(), error: vi.fn() };
  const store = new Store();
  const commands = new Map<string, Command>();
  const app = {
    t,
    version: "test",
    refreshUi: vi.fn(),
    store,
    commands: {
      register: (command: Command) => {
        if (failRegistration) throw new Error("Registration failed");
        commands.set(command.id, command);
        return () => commands.delete(command.id);
      },
    },
    renderer: { requestRedraw: vi.fn(), contentBBox: () => ({ x: 0, y: 0, w: 100, h: 100 }) },
    schematic: { requestRedraw: vi.fn(), invalidate: vi.fn() },
    toast,
  } as unknown as AppContext;
  return { app, toast, store, commands };
}

const metraggiKeys = [
  "command",
  "table.title",
  "head.covering",
  "head.branches",
  "head.mm",
  "head.m",
  "covering.none",
  "row.total",
  "row.unmeasured",
  "toast.done",
  "toast.empty",
  "issue.noLength",
];

describe("built-in plugin localization", () => {
  beforeEach(() => {
    storage.clear();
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

  it("loads Russian messages from both standalone plugin sources", async () => {
    const { app } = fixture();
    const host = createPluginHost({ getApp: () => app, builtins: [metraggi, round], allowExternal: false });
    await host.loadAll();
    expect(host.list().map(({ status }) => status)).toEqual(["enabled", "enabled"]);
    setLocale("ru");
    for (const key of metraggiKeys) expect(t(`plugin.metraggi.${key}`)).toMatch(/[А-Яа-яЁё]/u);
    expect(t("plugin.connettore-tondo.style")).toBe("Круглый разъём (DIN)");
    expect(t("plugin.metraggi.toast.done", { branches: 3, meters: "6.50" })).toContain("3");
    expect(t("plugin.metraggi.toast.done", { branches: 3, meters: "6.50" })).toContain("6.50");
    expect(t("plugin.metraggi.issue.noLength", { branch: "A → B" })).toContain("A → B");
    expect(host.list().map((record) => pluginDisplayMetadata(record, t).name)).toEqual([
      "Длины ветвей",
      "Круглый разъём (DIN)",
    ]);
    for (const record of host.list()) await host.setEnabled(record.id, false);
  });

  it("localizes disabled records without activating them and preserves external metadata", async () => {
    const { app } = fixture();
    storage.set(
      PLUGINS_KEY,
      JSON.stringify([
        {
          id: "metraggi",
          name: "Metraggi",
          description: "Old bilingual metadata",
          source: metraggi,
          enabled: false,
        },
        { id: "connettore-tondo", name: "Connettore tondo (DIN)", source: round, enabled: false },
      ]),
    );
    const host = createPluginHost({ getApp: () => app, builtins: [metraggi, round], allowExternal: false });
    await host.loadAll();
    expect(host.list().map(({ status }) => status)).toEqual(["disabled", "disabled"]);
    const disabled = host.list()[0]!;
    setLocale("en");
    expect(pluginDisplayMetadata(disabled, t).name).toBe("Branch lengths");
    setLocale("ru");
    expect(pluginDisplayMetadata(disabled, t).name).toBe("Длины ветвей");
    expect(pluginDisplayMetadata(disabled, t).description).toMatch(/ветвей/u);

    const external: PluginRecord = {
      ...disabled,
      source: { kind: "url", value: "https://example.test/plugins/metraggi.js" },
    };
    expect(pluginDisplayMetadata(external, t)).toEqual({
      name: "Metraggi",
      description: "Old bilingual metadata",
    });
  });

  it("uses the localized built-in name in host success and failure messages", async () => {
    setLocale("ru");
    const success = fixture();
    const host = createPluginHost({ getApp: () => success.app, builtins: [metraggi] });
    await host.install(metraggi);
    expect(success.toast.show).toHaveBeenCalledWith(expect.stringContaining("Длины ветвей"));
    await host.setEnabled("metraggi", false);

    const failure = fixture(true);
    const failingHost = createPluginHost({ getApp: () => failure.app, builtins: [metraggi] });
    expect((await failingHost.install(metraggi)).status).toBe("failed");
    expect(failure.toast.error).toHaveBeenCalledWith(expect.stringContaining("Длины ветвей"));
  });

  it("reports Russian and existing length units consistently with the core parser", async () => {
    const { app, store, commands } = fixture();
    const fullRussianUnits = ["миллиметр", "сантиметр", "дециметр", "метр", "километр"].flatMap((stem) =>
      ["", "а", "ы", "ов"].map((ending) => `${stem}${ending}`),
    );
    const examples = [
      { len: "600 мм", label: "Гофра 1" },
      { len: "4,2 СМ.", label: "Рукав 2" },
      { len: "2 дм", label: "Оболочка 3" },
      { len: "1,2 м", label: "Чехол 4" },
      { len: "0,005 км", label: "Изолента 5" },
      { len: "1 миллиметр", label: "Лента 6" },
      { len: "3 сантиметра", label: "Трубка 7" },
      { len: "5 дециметров", label: "Оплётка 8" },
      { len: "2 метра", label: "Термоусадка 9" },
      { len: "1 километр", label: "Спираль 10" },
      { len: "600 миллиметров", label: "Гофра 11" },
      { len: "4 сантиметры", label: "Гофра 12" },
      { len: "1,4 дециметра", label: "Гофра 13" },
      { len: "5 метров", label: "Гофра 14" },
      { len: "0,02 километров", label: "Гофра 15" },
      { len: "600 mm", label: "COR 16" },
      { len: "12 ft", label: "TAPE 17" },
      { len: "1,2 metri", label: "GUAINA 18" },
      { len: "20 мм", label: "Предохранитель" },
      { len: "не измерена", label: "Гофра 20" },
      { len: "12 мм плюс запас", label: "Гофра 21" },
      { len: "-5 см", label: "Гофра 22" },
      ...fullRussianUnits.map((unit) => ({ len: `1,5 ${unit}`, label: `Гофра ${unit}` })),
    ];
    for (const unit of fullRussianUnits) expect(parseLengthMm(`1,5 ${unit}`)).not.toBeNull();
    store.load(
      normalizeDoc({
        nodes: Array.from({ length: examples.length + 1 }, (_, index) => ({
          id: `n${index}`,
          x: index * 100,
          y: 0,
          kind: "junction",
        })),
        segments: examples.map(({ len }, index) => ({
          id: `s${index}`,
          a: `n${index}`,
          b: `n${index + 1}`,
          len,
        })),
        inlines: examples.map(({ label }, index) => ({
          id: `i${index}`,
          seg: `s${index}`,
          text: label,
          t: 0.5,
        })),
      }),
    );
    const host = createPluginHost({ getApp: () => app, builtins: [metraggi] });
    await host.loadAll();
    setLocale("ru");

    const expectedInvalid = store.doc.segments
      .filter(({ len }) => parseLengthMm(len) === null)
      .map(({ id }) => id);
    const issues = validateDoc(store.doc, t).filter(({ rule }) => rule === "metraggi.missing-length");
    expect(issues.map(({ target }) => target?.id)).toEqual(expectedInvalid);
    await commands.get("metraggi.report")?.run(app);
    const report = store.doc.tables.find(({ id }) => id.startsWith("t-metraggi-"));
    expect(report).toBeDefined();
    let total = 0;
    for (const { len, label } of examples) {
      const mm = parseLengthMm(len);
      if (mm === null) continue;
      total += mm;
      const covering = label === "Предохранитель" ? t("plugin.metraggi.covering.none") : label;
      expect(report?.rows.find((row) => row[0] === covering)).toEqual([
        covering,
        "1",
        String(Math.round(mm)),
        (mm / 1000).toFixed(2),
      ]);
    }
    expect(report?.rows.find((row) => row[0] === t("plugin.metraggi.row.unmeasured"))?.[1]).toBe(
      String(expectedInvalid.length),
    );
    expect(report?.rows.find((row) => row[0] === t("plugin.metraggi.row.total"))?.[2]).toBe(
      String(Math.round(total)),
    );
    await host.setEnabled("metraggi", false);
  });
});
