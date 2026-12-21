# Local branch reintegration plan

[Italiano](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md) · [Русский](LOCAL_BRANCH_REINTEGRATION_PLAN.ru.md)

The user approved this plan. The initial `main` is `67aa172`; the backup branch `backup/local-main-2026-12-20` is `294260c`. The working tree was clean. Integration retains both histories and brings the missing features into the current Electron and `.hdlib` architecture.

- [x] Retain the common horizontal 114 × 108 projection layout from `main`; bring in the missing stable catalogue preview layout using these dimensions.
- [x] Allow creating and moving schematic wires onto occupied contacts using the separate “+” handle. Preserve physical IDs, separate rows, wire data and existing connection and splice operations.
- [x] Publish packages in the main output directory. Apply bounded retries for EBUSY and Windows EPERM, preserve the previous package on failure, report the path and cause, and return exit code 1 on failure. Report the successful package path and VS Code diagnostics.
- [x] Add the five approved heat-shrink products and the F57.830.065 relay socket with three views and selection of compatible 6.3 mm female terminals. Preserve Bosch, ISO 1724, archive verification, component snapshots, hot updates and library versions.
- [x] Standardize contact tables on creation and load: contact, colour, cross-section, wire type, termination, destination, pin, function and notes. Use stable standard column identifiers and preserve custom columns, units and legacy data. Reuse the current synchronization of assignments, wires and catalogues.
- [x] Highlight specific problem rows and nodes from the validation report. Set the initial width to 600 px, support resizing, retain the open report and its scroll position, center within the available area and switch to the formboard when necessary.
- [x] Show insulators and heat shrink in the relevant table rows, and group identical protection cards by component and application. Label T and Y fitting outlets and NW, show a branch preview, and match free outlets by NW and direction while preserving manual assignments.
- [x] Retain and reconcile the three-language plans for the original changes and restore the rule on diagnosing the original failure in `AGENTS.md`.
- [x] Verify integration with X-Dev: review, targeted and full regression tests, type checking, ESLint, formatting, renderer and library builds, packaging and Electron scenarios on an isolated copy. Check legacy JSON, saving, Undo/Redo, both views, specifications and affected exports. Update Graphify.

The final Git operation follows recording this plan: create the merge commit in `main`, confirm both histories and delete the backup branch after successful acceptance.

Areas affected: `src/core/`, `src/render/`, `src/ui/`, `src/app/context.ts`, `src/main.ts`, `src/styles/`, `src/i18n/`, `libs/x-components/`, the shared library validators in use, `scripts/package-desktop.mjs`, `.vscode/tasks.json`, `electron/desktop-publish.test.mjs`, affected tests and plans in `docs/`.

## Acceptance results

- 1,301 Vitest tests in 78 files, 88 Electron tests without failures, TypeScript, ESLint, the renderer build and formatting of all 100 changed text files passed. Two Electron tests were skipped on Windows because they require POSIX permissions or symlink creation. The full Prettier check retains three prior findings in the unchanged `.codex/CREW.md`, `.vscode/settings.json` and `docs/SVG_Prompt.md`.
- X-Dev review closed RM-01–04 and REV-UI-01–02 after targeted rechecks. The final Windows EXE also reproduced and closed HD-REINT-UI-01: moving the new wire to occupied contact C2.1C preserves all 30 original wires without changes.
- X-Components version 2 was verified in full (52 components). The Windows x64 Electron 45.8.1 package contains the verified `.hdlib`. On the test copy, locking the previous EXE produced exit code 1 and VS Code diagnostics; SHA-256 hashes of the previous EXE and archive were unchanged. Publication succeeded after releasing the lock.
- The macOS arm64 ZIP was built and verified on Windows; the library archive in the package has the same SHA-256 as the Windows version. The first `package:mac` run on this host stopped because npm passed the user's `allow-scripts` setting to the nested command. The full command passed with an isolated npm configuration for the test process. Native macOS launch was not performed.
- Graphify was updated after the code changes were complete.
- The native Windows application was tested with isolated profiles and drawing copies: migration of 21 tables (87 contacts, 30 wires), editing, Undo/Redo, saving and Reload, a report that navigates to specific rows and a node, resizing from 600 to 700 px and retaining scroll position, the F57 catalogue entry and five new heat-shrink products with Bosch and ISO 1724 retained, terminal filtering and the 382 × 145 preview area. The final package was tested for T/Y fitting manual assignment and reopening, independent movement with six wires on adjacent contacts, and legacy heat-shrink localization in EN, IT and RU. Actual SVG and PDF exports retained four labels and one grouped W23, W24 card; a CSV specification was generated.
- No separate manual run was performed for a standalone insulator, dark theme, branch matching with known NW values or full offline operation. Automated fitting model tests cover known NW values. The test Electron instances were stopped.
