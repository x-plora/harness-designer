# Contributing

[Italiano](CONTRIBUTING.it.md) · [Русский](CONTRIBUTING.ru.md)

Thanks for taking a look. This file covers how to run the project and the
handful of conventions that keep it coherent.

## Getting started

Use Node 22.12 or newer. The editor uses TypeScript and Web Awesome Free 3.16 (MIT), bundled
locally by Vite. Desktop packages also include Electron.

```bash
npm install
npm run desktop
npm test           # Vitest
npm run typecheck  # tsc, no emit
npm run lint       # ESLint
npm run format     # Prettier
npm run build:renderer # typecheck + internal renderer in dist/
```

The `desktop`, `package:win` and `package:mac` commands build the component library automatically. Use `npm run library:build` to build or update it independently of the renderer. See the [component library documentation](docs/COMPONENT_LIBRARY.md) for verification and installation, and the [desktop build instructions](docs/DEPLOY.md) for packaging.

## Conventions

These are not style preferences: each one exists because the alternative caused
a real problem.

**Every change to the document goes through `store.edit(...)`**, or through the
`store.beginLive()` / `store.live(...)` / `store.endLive()` trio for drags and
continuous typing. That is what makes a change one undo step and gets it saved.
`store.edit` records nothing when the document does not actually change, so undo
never takes an empty step.

**Redrawing is deferred.** `renderer.requestRedraw()` coalesces full redraws onto
one frame. Changes to `doc` rebuild the drawing. During navigation the renderers
reuse the existing SVG elements and refresh the view-dependent content.

**User-facing strings use i18n.** Use `t("key")`. Add new keys to `i18n/it.ts`,
`i18n/en.ts` and `i18n/ru.ts`. The test `tests/i18n.test.ts` reports missing keys.

**Bundle interface components and resources locally.** Keep Web Awesome components and system icons
in the build so the editor works offline.
Use the shared helpers in `ui/form-controls.ts`, `ui/focus.ts` and `ui/dialogs.ts` for standard controls
and dialogs. Searchable lists and tables use the editor’s own HTML and SVG.

**`normalizeDoc` is the barrier.** Everything entering the application (opened
file, autosave, plugins) passes through it, so no other module has to defend
itself against dangling references.

**Comments explain why, not what.** The code says what it does. A comment earns
its place by recording a constraint, a browser quirk or a decision that is not
obvious from the lines below it.

**Hit-testing** goes through `data-ent` (`node|segment|inline|table`) and
`data-id` on the SVG elements; table cells also carry `data-row` / `data-col`.

**Tooltips use `data-tip`.** The shared Web Awesome tooltip supports controls in shadow roots and
inside modal dialogs. Text in trailing brackets is rendered as a key cap, as in `"Undo (Ctrl+Z)"`.

**Scrollbars are hidden everywhere** while scrolling still works. If content can
be clipped, wrap it rather than relying on a bar nobody can see.

**Colours live in `styles/app.css`** under `:root[data-theme=…]`; modules use the
variable names, never a literal. The drawing has its own palette in
`render/palette.ts`, and `palette()` must be read on every stroke rather than
cached in a module constant. `withPaper(...)` forces white paper for export and
print: a harness drawing is printed on a white sheet, and that constraint stays.

## Documentation

Maintain all project documentation in English, Italian and Russian. Keep the three versions in the same directory and use a shared base name. For example, use `README.md` for English, `README.it.md` for Italian and `README.ru.md` for Russian. Link to the other two versions at the top of each document.

When you add a document or change its content, update all three versions in the same change. Check that the instructions, examples and links agree across languages.

## Before opening a pull request

```bash
npm run typecheck && npm run lint && npm test && npm run test:desktop && npm run build:renderer && npm run library:build && npm run library:verify
```

Keep commits focused: one logical change each, with a message that says why.
