# Separate Electron windows

[Italiano](DESKTOP_WINDOWS_PLAN.it.md) · [Русский](DESKTOP_WINDOWS_PLAN.ru.md)

## Approved behavior

All modal dialogs and floating editor panels move to native Electron windows. Complex modal forms and non-modal panels use `BrowserWindow`. Simple text confirmations and notifications use `dialog.showMessageBox()`. Dropdown lists, tooltips and context menus belong to their respective window. Windows have system title bars, can move between monitors, and complex forms are resizable. Switching documents hides the previous document's panels and restores the selected document's panels.

## Architecture and stages

- [x] Implement the window infrastructure in `electron/main.mjs`, `electron/preload.cjs`, new `electron/popup-windows.mjs` and the `src/app/desktop.ts` contract. The main window manages child windows and associates them with their owning tab. Only local application windows are allowed under the existing security restrictions.
- [x] Verify the technology with `popup.html`, `src/popup.ts`, shared window loading and local build (`vite.config.ts`, `scripts/package-desktop.mjs`). The harness validation panel and modal command palette were verified on Windows with Web Awesome, event handlers and access to document state through a trusted same-origin child window. Moving the panel to a second monitor was verified.
- [x] Move modal forms through the shared `openDialog()` entry point in `src/ui/dialogs.ts`. Preserve Promise results, validation, Apply, OK, Cancel and nested dialog sequences. The close button and Escape cancel. Simple text choices use native `showMessageBox()`, while input forms and comparison tables use a separate window with the existing content.
- [x] Move non-modal panels through the shared `openPanel()` entry point in `src/ui/panel.ts`. Updates after document edits and window sizes and positions during the session are preserved. Reopening an existing panel activates it. The pilot confirmed hiding and restoring the same panel when switching tabs.
- [x] Integrate windows with `src/main.ts`, `src/app/desktop-session.ts` and relevant `src/ui/` and `src/styles/` files. Preserve the single document Store, closing order, autosave, command availability, focus, plugins, languages and themes. Respect each window's document context. Browser mode continues to use the existing components.
- [x] Run automated checks and applicable interactive verification. Results and limitations are recorded below.

## Verification results

- The isolated copy based on `076fc3f` passed 1446 Vitest tests (93 files), 124 desktop tests (two skipped) and the renderer build. The working tree, including a parallel task, passed 1454 Vitest tests, desktop tests, typecheck, ESLint, the X-Components v3 build and verification (343 components). Formatting passed for all task files. The full `format:check` reported three existing warnings in `.codex/CREW.md`, `.vscode/settings.json` and `docs/SVG_Prompt.md`. Graphify was updated.
- Windows with Electron 45.8.1 and a separate profile verified native confirmation and cancellation, renaming with Undo and cancellation via Escape and the close button, the command palette, protection specifications, production settings with nested material creation and Apply/Undo, wire editing, keyboard shortcuts from a panel, parent window locking, hiding and restoring the same panel when switching tabs, two monitors, three languages and theme. Actual JSON saving, linked document autosave and session recovery after restart succeeded. Closing and reopening a panel produced no console errors.
- Other specialized forms, import, routing, plugins, visual tooltips and notifications, browser mode and macOS were not exercised separately through interactive tests. Applicable unit tests and review passed. On macOS complex forms use separate `BrowserWindow` instances with logical modality, verified by unit tests. A full desktop package was not built.
