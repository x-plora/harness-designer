# Electron-only builds

[Italiano](ELECTRON_ONLY_BUILD_PLAN.it.md) · [Русский](ELECTRON_ONLY_BUILD_PLAN.ru.md)

Approved on 2026-12-19. Replace the website and single-file distributions with local Windows x64 and macOS arm64 Electron packages. Keep Vite as the renderer bundler and preserve the drawing format and desktop behavior.

- [x] Remove the standalone Vite configuration and the web and standalone distribution scripts. Use `build:renderer` for the internal `dist/` payload of `desktop`, `package:win` and `package:mac`. Remove the obsolete VS Code tasks and generated standalone output (`package.json`, `vite*.config.ts`, `tsconfig.json`, `.vscode/tasks.json`).
- [x] Remove website deployment and release workflows, PWA assets, registration and version stamping. Retain the bundled plugin, local UI assets, license notices and documentation. Adapt the affected plugin tests and preserve the desktop loading behavior (`public/`, `index.html`, `src/main.ts`, `src/plugins/`, `src/i18n/`, `tests/`).
- [x] Update CI, the verification instructions and current public documentation in all three languages, including the built-in plugin guide and desktop storage and plugin hints. Record the change of distribution policy in the implementation and next tasks plans. Preserve historical results.
- [x] Run type checking, lint, formatting checks, editor and Electron tests, build both desktop packages and verify launch and offline assets on macOS with an isolated profile. Update Graphify.

## Verification

- TypeScript, ESLint, 1204 Vitest tests and 37 Electron tests passed. Prettier reported three pre-existing issues in `.vscode/settings.json`, `AGENTS.md` and `docs/SVG_Prompt.md`; changed files passed.
- The Windows x64 and macOS arm64 packages were built and their payloads verified. Both contain the renderer, local Web Awesome resources, bundled plugin, documentation and licence notices. The PWA and single-file artifacts are absent. The native Windows launch was not tested on macOS.
- The packaged macOS application (Electron 45.8.1) loaded with an isolated profile and external requests blocked. The editor, local assets, plugin activation and deactivation, and built-in help in all three languages worked. Graphify was updated.
