# SVG navigation performance — stage 1

[Italiano](SVG_NAVIGATION_PERFORMANCE_PLAN.it.md) · [Русский](SVG_NAVIGATION_PERFORMANCE_PLAN.ru.md)

Approved scope: both the formboard and the electrical schematic, including the split view. Before this stage, each navigation redraw recreated the SVG elements. Retain the existing elements and update the viewport transform, refreshing the layers that depend on the visible area. Keep document edits, selection, hit-testing, independent cameras and export working as before.

- [x] Measure the current editor on an isolated copy of the working `wire-harness.json` document. Record FPS, frame time, CPU workload and the test conditions.
- [x] Update `src/render/renderer.ts`, `src/render/schematic.ts` and `src/main.ts` to distinguish viewport changes from full redraws. Refresh the formboard wire preview when its visible area changes and keep full redraws for content and presentation changes.
- [x] Extend the navigation checks in `tests/navigation-viewport.test.ts` and update the architecture documentation in all three languages.
- [x] Resolve the compatibility findings from the review. Distinguish camera events from user-defined edit reasons in `src/core/store.ts` and explicitly refresh views after drawing-related contributions in `src/plugins/host.ts`. Cover these cases in regression checks.
- [x] Check navigation in both views and in split mode, selection, editing and export. Run the tests, type checking, lint, both web builds and update the code graph.
- [x] Repeat the measurements under the same conditions and record the results. Evaluate CSS GPU compositing as a separate subsequent stage based on those results.

## Performance results

Electron 45.8.1 (Chromium 156.0.8078.157), macOS 27.3 arm64, Apple M5, viewport 1200 × 760 CSS pixels, DPR 2. GPU compositing and rasterization were active through Metal in both versions. The same isolated document copy contained 40 nodes, 39 branches, 23 tables and 30 wires. Both builds used the same source snapshot apart from the stage 1 changes. Other applications remained open.

Each scenario used 24 warm-up frames followed by three runs of 90 synthetic wheel events, one per animation frame, reversing direction halfway. Pan used pixel deltas `(8, 3)`, zoom used `Ctrl` + vertical delta 3. The starting scales were 0.35 on the formboard and 0.45 on the schematic. The table shows the median of the runs, before → after. FPS measures `requestAnimationFrame` cadence, p95 is the 95th percentile of the frame interval, and CDP `TaskDuration` is cumulative renderer main-thread task time for 90 events.

| Scenario                                |         FPS |     p95, ms | TaskDuration, ms |
| --------------------------------------- | ----------: | ----------: | ---------------: |
| Formboard, pan                          | 40.6 → 60.0 | 33.4 → 16.8 |   2226.1 → 301.8 |
| Formboard, zoom                         | 34.2 → 60.0 | 49.9 → 16.8 |   2602.2 → 713.4 |
| Schematic, pan                          | 60.0 → 60.0 | 17.5 → 16.9 |    738.3 → 159.4 |
| Schematic, zoom                         | 60.0 → 60.0 | 17.4 → 17.0 |    765.8 → 373.7 |
| Split, formboard pan                    | 24.5 → 60.0 | 50.7 → 16.8 |   3700.3 → 330.8 |
| Split, formboard zoom                   | 25.5 → 60.0 | 50.8 → 17.2 |   3569.9 → 730.8 |
| Split, schematic pan                    | 60.0 → 60.0 | 17.5 → 17.0 |    736.1 → 235.6 |
| Split, schematic zoom                   | 60.0 → 60.0 | 17.6 → 16.8 |    833.2 → 424.1 |
| Split, formboard pan with wire preview  | 27.6 → 60.0 | 50.0 → 17.4 |  3298.7 → 1174.7 |
| Split, formboard zoom with wire preview | 27.4 → 56.8 | 50.0 → 33.3 |  3318.5 → 1565.5 |

In a separate 24-event probe for each scenario, full replacement of SVG scene children fell to zero. Previously, formboard navigation in split mode rebuilt both scene roots 24 times each. The two view-dependent wire preview scenarios continue to refresh their own layer. CSS GPU compositing remains a separate experiment for the subsequent stage.

## Verification

- 1,132 editor tests and 37 desktop tests passed. Type checking, ESLint, both web builds, changed-file formatting and the code graph update passed.
- Electron checks covered both views, split navigation, selection and highlighting, editing and undo, resizing, hidden views, and the wire preview. SVG export was byte-identical to the baseline.
- The isolated Chrome 159.0.8154.108 run confirmed that a plugin edit with the reason `view` updates both views, and that symbol registration/revocation and colour registration refresh the affected drawings. Both review findings were closed.
- The measurements used synthetic events. Physical trackpad gestures, Windows and the standalone interface require separate runtime checks.
