# Harness Designer audit, remediation and optimisation plan

[Italiano](PROJECT_OPTIMIZATION_PLAN.it.md) · [Русский](PROJECT_OPTIMIZATION_PLAN.ru.md)

Prepared after the audit on 23 December 2026. Status: awaiting approval.

## Initial brief

- **Primary platform:** Electron for Windows and macOS.
- **Stage:** pilot operation.
- **Constraints:** dependencies may be changed, and long-term rework is allowed.
- **Main goals:** reliability and data safety, performance, security and packaging, interface usability, architecture and technical debt, content and documentation.
- **Main pain points:** complex interface, texts and translations, code maintenance.
- **Content focus:** component library.
- **Assumption:** existing drawings and revision order must keep opening; JSON format changes only with a version bump and migration.

## 1. Technical part

### T1. Transactional `Store` — high priority

**What to do:** wrap `edit()`, `live()` and `finishEdit()` in `try/catch` with rollback to the `before` snapshot; extend rollback to plugin and internal synchronisation exceptions; add a regression test where `mutate` changes the document and then throws.

**Expected effect:** partial in-memory drawing corruption, a stuck invalid state without undo and its subsequent save to disk are eliminated. A plugin or rule error no longer spoils the user's work.

### T2. Reliable recovery and autosave — high priority

**What to do:** move recovery snapshots from `localStorage` to IndexedDB in the browser and to atomic `userData/recovery/<tabId>.json` files in Electron; keep `localStorage` only as a fallback for small documents. Remove pretty-printing from frequent checkpoints and compare state by a compact hash/revision rather than a full string.

**Expected effect:** recovery stops failing silently with embedded SVG snapshots and multiple tabs (one snapshot can currently take up to 8 MB); the main thread stalls less during saving; the risk of losing unsaved work on close is reduced.

### T3. Limits on input size and structure — high priority

**What to do:** check the file size before reading in the browser, `DiskFile` and `electron/files.mjs` (one shared limit, for example 64 MB, configurable for approved revisions); cap the maximum number of nodes/tables/components in `normalizeDoc`; localise the "file too large" error.

**Expected effect:** an accidental or corrupted large file neither freezes the application nor exhausts memory and does not inflate the IPC transfer; the user gets a clear error instead of a hang.

### T4. Interactive performance, stage 1 — high priority

**What to do:** move selection and highlighting to a separate layer/classes without a full `replaceChildren()`; during a `live` gesture defer the full schematic rebuild until `endLive`/`cancelLive`; do not invalidate the schematic when dragging bends and tables that do not affect its layout; switch from invalidating everything on any `doc` change to dirty flags.

**Expected effect:** the known bottleneck is removed — 20–30 FPS while dragging on a 128-wire test harness and a full redraw on selection. Stage target: 60 FPS for selection/hover and a noticeable drag FPS increase without changing the visual result.

### T5. Incremental geometry redraw — medium priority

**What to do:** after stage T4 update only the affected SVG groups (`<g data-id>`): the moved node/segment and dependent labels instead of the whole `#world`. Keep the full redraw as the reference path and as an export equality check.

**Expected effect:** dragging on large drawings no longer hits a full DOM traversal; load on slower workshop machines is reduced. Target: 45+ FPS on the enlarged synthetic document.

### T6. Single component validator — high priority

**What to do:** move the semantic `equipment` rules (unique ids, coordinates, node references, `from !== to`) into a pure `shared/component-rules.mjs` without Node dependencies; use it in both `shared/component-library.mjs` and `src/core/component-library.ts`. Keep JSON Schema for structure only.

**Expected effect:** duplicate rules and the risk of their divergence disappear (it already caused a schema/runtime mismatch while adding BP-2-01); a rule change is made once and checked by the same tests.

### T7. Edit pipeline and history optimisation — medium priority

**What to do:** compute the final serialisation once in `Store.finishEdit()`, use revisions/hashes instead of repeated `JSON.stringify` of wires and `wiringInput`; run `syncCatalogs`/`captureDocumentComponents` only for dirty areas; consider history deltas instead of full snapshots.

**Expected effect:** each committed action has lower latency and history uses less memory on large drawings; fewer micro-stalls during fast editing.

### T8. Schematic and wire dragging — medium priority

**What to do:** replace linear `doc.nodes.find`/`doc.tables.find` in the hot loops of `core/schematic.ts` with maps built in advance; in `ui/schematic.ts` replace `cloneDoc` with a dry run or a copy of only tables/contacts/wires.

**Expected effect:** removes O(n²) from schematic rebuilds and the full JSON clone of the drawing for every new cavity while dragging a wire; the schematic and preview stay responsive on large harnesses.

### T9. Renderer and Electron security — high priority

**What to do:**

- remove `innerHTML` for translations (`guide.ts`, `pluginGuide.ts`) and build DOM nodes instead;
- do not let plugins overwrite built-in i18n keys; keep their translations in a separate overlay;
- expose `window.harness` only in dev/test mode;
- check whether editor tabs need `protectContents(contents, true)` and deny `about:blank`/`about:srcdoc` frame navigation if printing goes through the separate `print.mjs`;
- use `Object.create(null)` for records coming from JSON or reject `__proto__`/`prototype`/`constructor`.

**Expected effect:** a potential HTML/XSS path through translations is closed and the attack surface in the browser version shrinks; production no longer exposes debug access to the mutable store.

### T10. Dependencies and supply chain — high priority

**What to do:** run `npm audit fix`, then targeted `overrides` (`cross-spawn`, `minimatch`, `plist`, `parse5` after checking compatibility); regenerate the lockfile on Linux with the correct optional-wasm and switch from `npm install` to `npm ci` in CI and packaging; pin GitHub Actions to commit SHAs; add a dependency audit to CI. Do not use `npm audit fix --force`.

**Expected effect:** critical/high vulnerabilities in the development and build chain are removed, builds become reproducible, and the risk of dependency substitution or unexpected package upgrades is reduced.

### T11. Layer boundaries — medium priority

**What to do:** move `production-payload` to a service layer allowed to import `render`, and `serializeDoc` to a pure `core` module without `core` depending on `io/file`; forbid reverse imports with a linter rule.

**Expected effect:** the core no longer depends on the DOM; the risk of accidentally using browser APIs in the main process drops and production report testing becomes simpler.

### T12. Splitting large modules — low/long-term priority

**What to do:** gradually split `renderer.ts`, `contextmenu.ts`, `core/schematic.ts`, `doc.ts`, `core/equipment.ts` into domain modules with thin facades; add tests with every extraction.

**Expected effect:** changes become cheaper and safer (currently the main maintenance pain), parallel work has fewer conflicts, and reviews are simpler.

### F1. `.hdraw` format — high priority

**What to do:** implement the separate plan [HDRAW_FORMAT_PLAN.md](HDRAW_FORMAT_PLAN.md): a ZIP container with compact JSON and SHA-256 SVG assets, approved revisions in the same `.hdraw` (snapshots only, no reports), a binary-safe file layer and autosave, opening legacy `.json` without converting linked files, JSON export, removal of folder revisions, and Electron/UI/packaging/documentation updates. Depends on T1, T2, T3, T9, T10 and P1; runs before P2.

**Expected effect:** smaller files through compression and SVG deduplication, one portable revision history in one file, simpler backup and sharing; existing drawings and approved snapshots keep opening; the new parsing surface is protected by limits, hash checks and tests.

## 2. Content (component library)

### C1. Component addition standard and pipeline — high priority

**What to do:** fix a checklist (component datasheet, source, SVG, terminal/slot coordinates, units, colours, RU/EN/IT names, preview), a JSON template and automatic verification through the single validator T6; every new component passes `library:build` and `library:verify`.

**Expected effect:** new items are added predictably and without manual debugging; errors such as mismatched SVGs and descriptors disappear; library expansion takes less time.

### C2. Inventory and priority set for pilot operation — high priority

**What to do:** collect missing items from real harnesses (connectors, terminals, seals, fuses, housings, wires), determine the top 20/50 by frequency, and record data sources and the "confirmed/needs verification" status.

**Expected effect:** the library covers real work scenarios rather than an abstract list; users stop creating items manually and making designation mistakes.

### C3. SVG and metadata quality — medium priority

**What to do:** automate checks for duplicate SVGs, sizes/viewBox, fill colours against the datasheet and presence of all views; add preview generation and a report on new/changed components.

**Expected effect:** fewer visual defects on the sheet, schematic and specification; regressions in library updates are easier to spot.

### C4. Library versioning and expansion — medium priority

**What to do:** maintain the X-Components version and change log, and verify migration of component snapshots in existing drawings when the library is updated.

**Expected effect:** updates do not break previously saved drawings; the user understands what changed in the library.

### C5. Component descriptions and applicability — low priority

**What to do:** add short notes (wire section, housing type, equivalent, applicability) and use them in selection hints.

**Expected effect:** fewer selection errors and unnecessary questions; the right item is found faster.

## 3. Usability and design

### U1. Simplifying key scenarios — high priority

**What to do:** run a short study with 3–5 users (inserting a component, connecting wires, termination, validation, releasing a revision), record extra steps and unclear places; simplify dialogs, context actions and empty states.

**Expected effect:** typical operations take less time and novice errors decrease; the main "complex interface" pain is addressed without a total redesign.

### U2. RU/EN/IT terminology and translations — high priority

**What to do:** introduce one glossary (harness, branch, contact, cavity, termination, revision, fuse, block), clean up inconsistencies, check string lengths and tips; render guide texts safely without `innerHTML` (T9); verify keys and placeholders with tests; have native speakers proofread where possible.

**Expected effect:** less misunderstanding and fewer support requests; the interface and documentation sound consistent in all three languages.

### U3. Feedback and statuses — medium priority

**What to do:** make saving/recovery/revision states explicit (what is saved, what was recovered, why saving is paused, what to do on error); make conflict notifications include a concrete next action.

**Expected effect:** the user trusts data safety and understands what happened; fewer repeated actions and less lost work.

### U4. Accessibility and workshop conditions — medium priority

**What to do:** check keyboard navigation, focus, contrast, target sizes and operation on laptops/tablets; remove tiny labels in critical places.

**Expected effect:** the tool becomes suitable for long sessions and different screens; less fatigue and fewer accidental clicks.

### U5. Learning and visual polish — low priority

**What to do:** short onboarding/examples, consistent iconography and hints for the first steps; if needed, a demonstration harness showing the capabilities.

**Expected effect:** faster onboarding for new users, fewer training questions, a better first impression during pilot operation.

## 4. Processes

### P1. Green and useful CI — high priority

**What to do:** format the four problematic files or add the vendor material to `.prettierignore`; include `typecheck`, `lint`, `format:check`, tests, `test:desktop`, `library:verify` and the build in mandatory checks; add a legacy drawing migration check and a dependency audit.

**Expected effect:** CI stops being red by default; errors are caught before review, and releases are not blocked by formatting.

### P2. Release process for Windows and macOS — high priority

**What to do:** enforce `npm ci`, signing/notarisation, an `asar` build with Electron fuses, excluding source maps from the package, smoke tests of the installed application on both OSes (including the new `.hdraw`), and a release and rollback checklist. Runs after F1.

**Expected effect:** a predictable reproducible build for both platforms, lower risk of package substitution/breakage, readiness for wider use.

### P3. Automated benchmarks and thresholds — medium priority

**What to do:** add a measurement script on a synthetic harness (128 wires): `Store.edit`, `buildSchematic`, full/incremental drawing, dragging; keep reference values and check for regressions in CI or on a schedule.

**Expected effect:** performance becomes a managed metric instead of a one-off manual measurement; regressions are noticed immediately.

### P4. Architectural boundary control — medium priority

**What to do:** introduce a dependency rule (forbid `core → render/io/ui`), file size/complexity limits, ADRs for key decisions, and a mandatory regression test for every fixed bug.

**Expected effect:** the codebase stops degrading as quickly; changes are easier, reviews are shorter.

### P5. Component and bug workflow — medium priority

**What to do:** templates for a component request and a reproducible bug, the "plan → change → verification → plan/documentation update" stages (already adopted in the project), and recording results in `docs/` in three languages.

**Expected effect:** fewer lost requirements and repeated iterations; knowledge stays in the project instead of chat.

### P6. Regular dependency maintenance — low priority

**What to do:** monthly dependency audit and updates (Dependabot/Renovate with manual confirmation of major versions), monitor Electron/Node support lifetimes.

**Expected effect:** vulnerabilities do not accumulate, and updates do not turn into emergencies.

## Roadmap

| Stage                      | Duration   | Scope                           | Success criteria                                                                                                                                                                                                                     |
| -------------------------- | ---------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **0. Stabilisation**       | 1–2 weeks  | T1, T2, T3, T6, T9, T10, P1     | No data loss on failures or storage exhaustion; CI green; no critical/high audit findings; the single validator works in both places                                                                                                 |
| **1a. `.hdraw` format**    | 3–5 weeks  | F1, P2                          | `.hdraw` saves and opens, revisions are added to the same file, legacy `.json` works, autosave/Reload/Undo and read-only revisions are covered by tests; the reproducible Windows/macOS build and smoke tests include the new format |
| **1b. Comfortable pilot**  | 3–6 weeks  | T4, T7, U1, U2, U3, C1, C2      | Dragging and selection are noticeably faster; the glossary is approved and key scenarios are simplified; the priority component list is collected                                                                                    |
| **2. Scaling**             | 1–2 months | T5, T8, T11, U4, C3, C4, P3, P4 | Incremental drawing and dry-run wire checks; less O(n²); benchmarks and architectural rules are in the process; the library grows through the pipeline                                                                               |
| **3. Long-term evolution** | later      | T12, C5, U5, P5, P6             | Large modules are split, processes are regular, the library and hints evolve without growing technical debt                                                                                                                          |

**Dependency order:** T1 → T2/T3 (data), T2/T3, T9, T10, P1 → F1 → P2 (`.hdraw` after stabilisation and dependency pinning, release packaging after the format), T6 → C1 (components), T4 → T5 (performance), U1/U2 → U3/U5 (understand scenarios and terminology first, polish later).
