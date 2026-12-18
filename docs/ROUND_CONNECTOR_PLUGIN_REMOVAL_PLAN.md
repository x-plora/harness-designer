# Retire the round connector plugin

[Italiano](ROUND_CONNECTOR_PLUGIN_REMOVAL_PLAN.it.md) · [Русский](ROUND_CONNECTOR_PLUGIN_REMOVAL_PLAN.ru.md)

Approved on 2026-12-19. The only shipped plugin registers a round DIN housing symbol and colour codes already present in the core palette. Make the symbol part of the editor and retain the extension API.

- [x] Move the existing `round` symbol into `src/render/connectors.ts` with the same identifier, geometry, housing role and tip. Use the existing SVG helper. Localize its standard label in all three dictionaries. Existing JSON references to `round` continue to work, independently of previous plugin preferences. The DIN codes remain available through the existing colour palette.
- [x] Remove `public/plugins/connettore-tondo.js`, its registration in `src/main.ts` and plugin-specific metadata in `src/plugins/host.ts` and the dictionaries. Adapt the affected plugin tests, preserving generic PluginAPI coverage and handling of retired built-ins.
- [x] Remove user access to the empty plugin panel from the toolbar, command palette and native Tools menu (`src/ui/topbar.ts`, `src/ui/commands.ts`, `src/ui/desktop-menu.ts`). Retain the extension API and its supporting implementation.
- [x] Update current documentation in English, Italian and Russian. Keep historical records. Verify symbol rendering and old JSON reopening, DIN colours, the absence of the plugin and its UI commands, type checking, lint, formatting, Vitest and Electron tests, both packages and native macOS launch. Update Graphify.

## Verification

- TypeScript, ESLint, 1207 Vitest tests and 37 Electron tests passed on an isolated copy containing only this change. Formatting passed for the changed files; the three existing Prettier issues outside the task remain.
- Both desktop packages were verified and placed in `dist-desktop/`. Neither contains `connettore-tondo.js`. On macOS arm64, a version-2 synthetic drawing with a legacy DIN housing and `round` symbol was opened and reopened. Both renders preserved the symbol geometry and all eight DIN colour codes, including with a saved disabled plugin preference. The test supplied the file path through the native picker adapter. The file bytes were preserved, the plugin commands were absent and external network requests were blocked. Native Windows launch was not tested. Graphify was updated.
