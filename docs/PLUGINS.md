[Italiano](PLUGINS.it.md) · [Русский](PLUGINS.ru.md)

## What a plugin is

A plugin is an **ES module** (a `.js` file) that the application loads through a dynamic `import()` and
that extends Harness Designer without touching its code: commands, context-menu entries, validation rules,
exporters, connector symbols, colour names, sidebar sections and translations.

A plugin is **not** compiled with the application: it is plain JavaScript, served as-is. It cannot use the
`@/...` aliases, cannot import internal modules and needs no build step. Everything it needs comes from the
`api` object passed to `activate`.

Two ready-made examples live in `public/plugins/`:

| file                                 | id                 | what it adds                                                     |
| ------------------------------------ | ------------------ | ---------------------------------------------------------------- |
| `public/plugins/metraggi.js`         | `metraggi`         | "length by covering" command + validation rule on branch lengths |
| `public/plugins/connettore-tondo.js` | `connettore-tondo` | round connector symbol + DIN 47002 colour codes                  |

## The object to export

The module must export a `HarnessPlugin` object as **default**:

```ts
interface HarnessPlugin {
  /** unique, stable identifier: identifies the plugin and scopes its storage */
  id: string;
  /** name shown in the Plugins panel */
  name: string;
  version?: string;
  author?: string;
  description?: string;
  activate(api: PluginAPI): void | Promise<void>;
  deactivate?(): void;
}
```

Never change `id` after the first release: it is the key under which the plugin is remembered across
sessions and under which its storage (`api.storage`) is filed.

## Lifecycle

1. **Loading**: the host imports the module (from a URL or from inlined source) and reads the default export.
2. **`activate(api)`**: register _everything_ here. It may be `async`: the host awaits the promise.
3. **Use**: contributions stay live while the plugin is enabled.
4. **`deactivate()`** (optional) and the functions given to **`api.onDispose(fn)`**: run on disable or removal.

Every contribution registered through `api` is **revocable**: the host collects the removal functions itself
and runs them on disable, so commands, menu entries, rules and exporters disappear without a page reload.
`api.onDispose` is for what the host cannot know about: timers, `document`-level listeners,
`AbortController`s, connections.

An error thrown while loading, inside `activate` or inside a contribution is caught by the host: the plugin
is marked _failed_ in the Plugins panel and the application keeps working.

Two practical points:

- **guard after disposal**: an already open menu entry can be clicked after the plugin was disabled; keep a
  `disposed` flag set from `onDispose` and return immediately (both examples do this);
- **colour names and messages are not removed**: `api.colors.registerName` and `api.i18n.add` feed
  append-only registries: after disabling, a colour and a translation stay recognised. Neither is a visible
  contribution, so nothing keeps working behind the user's back.

## PluginAPI: full listing

```ts
interface PluginAPI {
  /** id declared by the plugin */
  readonly id: string;
  /** application version, to adapt across releases */
  readonly appVersion: string;
  /** translation in the active locale: t("key", { name: "value" }) */
  readonly t: (key: string, params?: Record<string, string | number>) => string;

  /* --- document --- */
  getDoc(): HarnessDoc;
  /** one undo step; false when the callback changed nothing */
  edit(mutate: (doc: HarnessDoc) => void, reason?: string): boolean;
  getSelection(): Selection | null;
  select(selection: Selection | null): void;

  /* --- contributions --- */
  commands: {
    register(command: {
      id: string;
      /** i18n key of the title shown in the palette (Ctrl+K) */
      titleKey: string;
      /** declarative shortcut, e.g. "Ctrl+Alt+M" */
      shortcut?: string;
      run(app: AppContext): void | Promise<void>;
    }): void;
  };
  menu: {
    /** called every time the context menu opens: return the entries to add */
    contribute(fn: (ctx: { target: Selection | null; world: Point; app: AppContext }) => MenuItem[]): void;
  };
  validation: { addRule(rule: ValidationRule): void };
  exporters: { register(exporter: Exporter): void };
  symbols: { registerConnector(symbol: ConnectorSymbol): void };
  colors: { registerName(name: string, hex: string): void };
  i18n: { add(locale: "it" | "en", messages: Record<string, string>): void };

  /* --- user interface --- */
  ui: {
    toast(message: string): void;
    confirm(options: {
      title: string;
      body: string;
      confirmLabel?: string;
      cancelLabel?: string;
      danger?: boolean;
    }): Promise<boolean>;
    prompt(options: {
      title: string;
      label: string;
      value?: string;
      placeholder?: string;
    }): Promise<string | null>;
    /** extra section in the properties panel */
    sidebarSection(
      section: (container: HTMLElement, selection: Selection | null, app: AppContext) => void,
    ): void;
  };

  /* --- events, storage, cleanup --- */
  events: { on(event: "doc" | "selection" | "load", fn: (payload: unknown) => void): () => void };
  storage: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void };
  onDispose(fn: () => void): void;
}
```

### Recurring types

```ts
type EntityType = "node" | "segment" | "inline" | "table";
interface Selection {
  type: EntityType;
  id: string;
}
interface Point {
  x: number;
  y: number;
}

type MenuItem =
  | { label: string; run: () => void; danger?: boolean; disabled?: boolean; shortcut?: string }
  | { separator: true }
  | { header: string };

interface ValidationRule {
  id: string;
  run(ctx: {
    doc: HarnessDoc;
    t: Translate;
    tables: CavityTable[]; // cavity tables already recognised
    byOwner: Map<string, CavityTable>; // indexed by connector name
  }): Issue[];
}

interface Issue {
  rule: string;
  severity: "error" | "warning";
  message: string;
  target?: Selection; // makes the issue clickable in the validation report
}

interface Exporter {
  id: string;
  labelKey: string;
  run(app: AppContext): void | Promise<void>;
}

interface ConnectorSymbol {
  id: string; // ends up in node.style, hence in the .json file
  labelKey: string; // i18n key of the name shown in menus
  tip: number; // origin-to-tip distance, used to place the node label
  draw(group: SVGGElement): void;
  hidden?: boolean;
  role?: "housing" | "termination"; // listed in the housing or termination table; none = not listed
}
```

`AppContext` (see `src/app/context.ts`) is the full application context handed to commands and menu
entries: `store`, `renderer`, `schematic`, `t`, `dialogs`, `toast`, `commands`, `plugins`, `exporters`,
`doc`, `version`, plus `refreshUi()`, `refreshProps()`, `showReport()`, `openFilePicker()`, `pickCsv()`.
That is where `app.renderer.contentBBox()` comes from, for instance, when you need to know where the
drawing ends. `app.schematic` is the schematic view: `fitView()`, `zoomBy()`, `centerOnBox(name)` and
`invalidate()` for when you have changed the document without going through `store` (which you should
not be doing anyway).

### House rules

- **No hand-written on-screen text.** Every visible string goes through `t("key")`; keys are registered with
  `api.i18n.add` for **all** application locales (`it` and `en`). Naming convention: `plugin.<id>.<name>`.
- **Change the document only through `api.edit`.** Mutating it outside `edit` leaves history, autosave and
  redraw out of sync.
- **Prefix your identifiers** for commands, rules and symbols with the plugin id, to avoid clashes.
- **No native `alert`/`confirm`/`prompt`**: use `api.ui.confirm` and `api.ui.prompt`.
- **No external dependencies**: the application must stay usable offline.

## Installing

From the top bar, **Plugins** button:

- **From URL**: the address of an ES module, for example one of the plugins shipped with the application:
  `plugins/metraggi.js` or `plugins/connettore-tondo.js` (files in `public/plugins/` land in the site root).
  An external address must be reachable and served with suitable CORS headers.
- **From file**: pick a `.js` from disk: its content is read and kept as inlined source, so the plugin keeps
  working offline and across browser restarts.

The plugin list, its status (enabled, disabled, failed) and the `api.storage` data live in the browser's
`localStorage`: they stay on this machine and do not travel inside the drawing's `.json` file.

### A word about permissions

Plugins run **in the page's own context**, unsandboxed: they can reach the document, the DOM,
`localStorage` and the network exactly like the application. This is a deliberate trade-off (a plugin must
be able to draw on the sheet and read the document), but it means **installing a plugin is running someone
else's code on your computer**.

Only install plugins whose origin you know, read the source before installing (these files are small and
readable), and prefer installing from file, which freezes a version you have checked instead of
re-downloading whatever sits at that address on every start. The host isolates plugin **errors**, not
plugin **permissions**.

## Minimal template

```js
export default {
  id: "my-plugin",
  name: "My plugin",
  version: "1.0.0",
  author: "Your Name",
  description: "What it adds, in one line.",

  activate(api) {
    let disposed = false;
    api.onDispose(() => {
      disposed = true;
    });

    api.i18n.add("it", { "plugin.my-plugin.hello": "Ciao dal plugin" });
    api.i18n.add("en", { "plugin.my-plugin.hello": "Hello from the plugin" });

    api.commands.register({
      id: "my-plugin.hello",
      titleKey: "plugin.my-plugin.hello",
      run() {
        if (disposed) return;
        api.ui.toast(api.t("plugin.my-plugin.hello"));
      },
    });
  },
};
```

The command shows up straight away in the palette (`Ctrl+K`) with its translated title.

## The two examples

### `public/plugins/metraggi.js`

Shows: **a command that writes on the sheet**, **a validation rule**, **translations**, **plugin storage**.

- `parseLengthMm(value)` converts hand-written lengths to millimetres (`"600 mm"`, `"1,2 m"`, `"30 cm"`,
  `"12 ft"`, `"18\""`) and returns `null` for anything else (`"tbd"` is not a typo waiting to be fixed).
  A bare number is read as millimetres, the drawing's dimensioning unit.
- **Covering** is not a field of the data model: it is written as an inline label on the branch
  (`COR ø13`, `GUAINA`, `NASTRO`). The plugin recognises labels naming a protection through a regular
  expression and ignores the others (a `FUS 15A` is not a covering); branches with no protection label fall
  into the "no covering" group.
- The command sums millimetres per group, sorts longest first, appends the unmeasured-branches row and the
  total, then writes the table through `api.edit`. There is a **single** table: its id is remembered with
  `api.storage`, so running the command again rewrites it instead of piling up copies. The first time, it is
  placed to the right of the drawing using `app.renderer.contentBBox()`.
- Rule `metraggi.missing-length` walks the branches and warns about those whose length cannot be read,
  pointing `target` at the branch so the issue is clickable in the validation report.

### `public/plugins/connettore-tondo.js`

Shows: **a connector symbol**, **its place in the housing table**, **colour names**.

- `api.symbols.registerConnector` adds the `round` style. The SVG group handed to `draw(g)` is already
  rotated so that the wire comes in **from the right**, with the origin on the node: the symbol therefore
  grows towards negative _x_. `tip` declares the origin-to-tip distance and lets the application place the
  node label without overlaps.
- The style id (`"round"`) is stored in `node.style` and hence in the `.json` file: without the plugin
  installed that connector falls back to a default symbol, but the data is not lost.
- `role: "housing"` lists the symbol with the entries of the housing table (`"termination"` puts it in the
  termination table; without a `role` it is in neither). A connector whose housing is that entry is drawn
  with the symbol.
- `api.colors.registerName` registers the DIN 47002 codes (`sw` black, `rt` red, `ge` yellow, `gn` green,
  `bl` blue, `br` brown, `ws` white, `gr` grey) with the same tints as the built-in names, so a cell reading
  `ge/sw` yields the same two-band swatch as `yellow/black`.
