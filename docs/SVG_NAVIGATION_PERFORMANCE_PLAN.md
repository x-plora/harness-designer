# SVG navigation performance

[Italiano](SVG_NAVIGATION_PERFORMANCE_PLAN.it.md) · [Русский](SVG_NAVIGATION_PERFORMANCE_PLAN.ru.md)

## Stage 1. Retaining SVG elements during navigation

Approved scope: both the formboard and the electrical schematic, including the split view. Before this stage, each navigation redraw recreated the SVG elements. Retain the existing elements and update the viewport transform, refreshing the layers that depend on the visible area. Keep document edits, selection, hit-testing, independent cameras and export working as before.

- [x] Measure the current editor on an isolated copy of the working `wire-harness.json` document. Record FPS, frame time, CPU workload and the test conditions.
- [x] Update `src/render/renderer.ts`, `src/render/schematic.ts` and `src/main.ts` to distinguish viewport changes from full redraws. Refresh the formboard wire preview when its visible area changes and keep full redraws for content and presentation changes.
- [x] Extend the navigation checks in `tests/navigation-viewport.test.ts` and update the architecture documentation in all three languages.
- [x] Resolve the compatibility findings from the review. Distinguish camera events from user-defined edit reasons in `src/core/store.ts` and explicitly refresh views after drawing-related contributions in `src/plugins/host.ts`. Cover these cases in regression checks.
- [x] Check navigation in both views and in split mode, selection, editing and export. Run the tests, type checking, lint, both web builds and update the code graph.
- [x] Repeat the measurements under the same conditions and record the results. Evaluate CSS GPU compositing as a separate subsequent stage based on those results.

### Performance results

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

### Verification

- 1,132 editor tests and 37 desktop tests passed. Type checking, ESLint, both web builds, changed-file formatting and the code graph update passed.
- Electron checks covered both views, split navigation, selection and highlighting, editing and undo, resizing, hidden views, and the wire preview. SVG export was byte-identical to the baseline.
- The isolated Chrome 159.0.8154.108 run confirmed that a plugin edit with the reason `view` updates both views, and that symbol registration/revocation and colour registration refresh the affected drawings. Both review findings were closed.
- The measurements used synthetic events. Physical trackpad gestures, Windows and the standalone interface require separate runtime checks.

## Stage 2. GPU compositing through CSS

Approved experiment: substitute CSS transforms for the two SVG camera group transforms and request compositing with `will-change: transform`. Keep the camera coordinates, SVG drawing, interaction and export. Compare the current implementation and the candidate on isolated copies, and retain the change in the project only if performance improves without regressions.

- [x] Measure the current version on the same document copy as stage 1, with identical navigation scenarios.
- [x] In a test copy, update `src/render/renderer.ts`, `src/render/schematic.ts`, `src/styles/app.css` and `tests/navigation-viewport.test.ts` to use CSS transforms and a compositing hint on the two existing scene groups.
- [x] Inspect Chromium's actual composited layers and compare FPS, frame intervals, CPU workload and available GPU metrics with the baseline.
- [x] Verify image clarity, selection, editing and export. If the candidate is retained, repeat the project checks and update the code graph and architecture documentation.
- [x] Record the outcome and the decision about retaining the candidate.

### Performance results

The reference build was commit `5d72bdb` and the candidate changed the camera transforms to CSS with `will-change: transform` on both SVG scene groups. Both builds used the document and Electron/macOS environment from stage 1, fresh isolated profiles, and the same ten scenarios with three 90-event runs per scenario. The medians below show reference → candidate. `TaskDuration` measures renderer main-thread task time and GPU CPU time measures the CPU work of Chromium's GPU process via CDP. Hardware GPU utilization and VRAM allocation were not measured.

| Scenario                                |         FPS |     p95, ms | TaskDuration, ms | GPU process CPU, ms |
| --------------------------------------- | ----------: | ----------: | ---------------: | ------------------: |
| Formboard, pan                          | 60.0 → 60.0 | 17.3 → 17.2 |    283.9 → 335.3 |       254.7 → 158.2 |
| Formboard, zoom                         | 60.0 → 60.0 | 17.5 → 17.6 |    705.4 → 727.7 |       247.4 → 435.3 |
| Schematic, pan                          | 60.0 → 60.0 | 17.5 → 17.5 |    162.8 → 282.1 |       336.5 → 207.4 |
| Schematic, zoom                         | 60.0 → 60.0 | 17.4 → 16.8 |    361.9 → 396.6 |       373.5 → 383.0 |
| Split, formboard pan                    | 60.0 → 60.0 | 17.5 → 17.6 |    319.2 → 340.3 |       314.4 → 144.0 |
| Split, formboard zoom                   | 60.0 → 60.0 | 17.5 → 17.5 |    724.5 → 728.5 |       292.2 → 361.6 |
| Split, schematic pan                    | 60.0 → 60.0 | 17.5 → 16.9 |    209.4 → 192.3 |       293.1 → 156.4 |
| Split, schematic zoom                   | 60.0 → 60.0 | 17.1 → 17.3 |    407.5 → 374.2 |       302.4 → 371.0 |
| Split, formboard pan with wire preview  | 60.0 → 60.0 | 17.5 → 17.6 |  1168.3 → 1282.0 |       314.1 → 657.3 |
| Split, formboard zoom with wire preview | 55.7 → 52.9 | 33.3 → 33.3 |  1618.4 → 1698.4 |       369.2 → 747.4 |

Chromium's LayerTree confirmed that the `WillChangeTransform` hint created separate composited layers for both scene groups, increasing the layer count from 10 to 17 at ordinary scales, and to 42 at 2× zoom. The formboard layer covered the 12,000 × 12,000 unit grid. Its reported bounds reached 21,832 × 14,538 at 2× zoom. These bounds describe the layer, while physical allocation depends on tiling. GPU process resident memory in the sampled snapshots grew from approximately 89 to 106 MiB at ordinary scales and from 104 to 128 MiB at 2× zoom.

The 60-event tracing run confirmed fewer raster tasks when panning the formboard in split view (296 → 124). Zooming increased the number of tasks (292 → 801), especially with the wire preview (295 → 1,447). The FPS result for the latter scenario varied between runs (52.9 FPS in the complete candidate series and 56.3 FPS in the short repeat). In both, GPU process CPU time approximately doubled with the hint enabled. A short repeat with `will-change: auto` returned the view to the 10-layer arrangement and produced 58.1 FPS for preview zoom. That small gain was not confirmed by an independent repeat.

The experimental build passed 86 targeted tests, type checking, ESLint and changed-file formatting. Review and Electron checks confirmed equivalent screen coordinates, detail clarity, selection, editing and undo, independent cameras, resizing, hidden views, wire preview, and byte-identical SVG export. The maximum measured difference in the two camera matrices was 1.49 × 10⁻⁸ and the maximum normalized screenshot RMSE was 0.00152.

**Decision:** retain the stage 1 SVG transform implementation. The CSS hint successfully promoted layers, with benefits during panning, but the additional raster work and GPU process cost during zoom and wire preview outweighed those benefits in the tested scenarios. CSS without the hint did not establish either compositing promotion or a repeatable improvement. The candidate remained in the isolated test copy. For the main project, this stage records the experiment results in the plan.

## Stage 3. Wire preview performance

Approved scope: the wire preview on the formboard. During camera movement the existing preview calculates the routes, bends and colour marks again and replaces its SVG elements. Retain the prepared geometry while the document and selection are current. Reuse the SVG paths and update only the visible colour marks and elements that change, with the same geometry, layer order, colours and visibility rules.

- [x] Measure the current version on the isolated document used for the previous stages.
- [x] Update `src/render/wires.ts` and `src/render/renderer.ts` to retain the selected preview geometry and reuse SVG elements during camera changes. Refresh the preview when its source or presentation changes. Keep the existing visibility and mark-size rules and exclude the preview from export as before.
- [x] Extend the navigation and wire preview regression checks to cover reuse, visibility boundaries, zoom, changes to the document and selection, and full redraws.
- [x] Repeat the measurements under the same conditions. Compare the rendered preview geometry, editing and export with the reference. Verify the project and update the code graph and architecture documentation.
- [x] Record the results of the third stage.

### Performance results

Reference commit `ecae179` and the candidate were measured on the same isolated document copy and Electron/macOS environment used in the previous stages. The experiments used fresh profiles and the same ten scenarios with three 90-event runs per scenario. The medians below show reference → candidate.

| Scenario                                |         FPS |     p95, ms | TaskDuration, ms |
| --------------------------------------- | ----------: | ----------: | ---------------: |
| Formboard, pan                          | 60.0 → 60.0 | 17.2 → 16.8 |    308.6 → 289.4 |
| Formboard, zoom                         | 60.0 → 60.0 | 17.4 → 16.8 |    726.4 → 696.7 |
| Schematic, pan                          | 60.0 → 60.0 | 16.8 → 16.8 |    165.0 → 139.6 |
| Schematic, zoom                         | 60.0 → 60.0 | 16.8 → 16.8 |    374.5 → 350.5 |
| Split, formboard pan                    | 60.0 → 60.0 | 16.8 → 16.9 |    324.0 → 290.6 |
| Split, formboard zoom                   | 60.0 → 60.0 | 17.4 → 16.8 |    707.4 → 711.3 |
| Split, schematic pan                    | 60.0 → 60.0 | 17.5 → 16.8 |    175.5 → 168.0 |
| Split, schematic zoom                   | 60.0 → 60.0 | 17.2 → 16.8 |    386.7 → 369.4 |
| Split, formboard pan with wire preview  | 60.0 → 60.0 | 17.5 → 17.3 |  1273.0 → 1152.4 |
| Split, formboard zoom with wire preview | 58.1 → 60.0 | 17.7 → 17.2 |  1504.7 → 1276.6 |

The formboard wire-preview pan scenario reduced main-thread task time by 9.5% and JavaScript time from 297.7 to 214.7 ms. The preview zoom scenario reduced main-thread task time by 15.2%, JavaScript time from 298.9 to 217.7 ms, and layout time from 853.9 to 721.5 ms. GPU process CPU time was similar in both versions. A separate 60-event trace did not establish a rasterization speedup.

The 90-event mutation probe for preview panning recorded 2,944 added and 2,944 removed paths before the change and 2 of each afterwards. For zoom, the corresponding counts dropped from 2,307 to 5. All 33 initial paths remained the same DOM objects at the end of both candidate scenarios. Previously none remained. The paths representing colour marks still change their `d` attributes when the visible marks change.

A paired full-redraw check at scale 0.15 used three runs of ten redraws or selection pairs. Median synchronous redraw time was 14.0 → 14.2 ms for the real 30-wire document, 5.2 → 5.6 ms for a synthetic 60-multicolour-wire document with 120 visible preview paths, and 5.4 → 5.8 ms when those paths were entirely outside the viewport. The median visible-update latency remained about 33.3 ms for full redraws and selection latency remained similar or improved. The cache adds a small cost to preparing a full draw at low zoom.

### Verification and decision

Retained the candidate in the project. The 256 geometry comparison states, including one to four colours, joints and bends, LOD thresholds, culling boundaries, themes and selection changes, matched the reference in path order and attributes. Electron checks of navigation, selection, editing and undo, resizing, hidden-view return, preview and inline editing passed. SVG export was byte-identical to the reference. The preview screenshots matched at low scale and showed negligible differences at other scales. An isolated Chrome 159 run confirmed that registering a plugin colour updates the active preview and survives navigation.

The complete checks against the current source, including the independent UI change in commit `6212868`, passed: 1,134 editor tests, 37 desktop tests, TypeScript, ESLint, both web builds, changed-file formatting and the code graph update. Physical trackpad gestures, Windows and the standalone interface require separate runtime checks.

## Stage 4. Interactive editing performance

Approved scope: measure editing on the working harness and an enlarged test harness, and separate the redraws needed by temporary interactive graphics from document geometry redraws. The formboard currently rebuilds the scene for hover, cross-view highlights and branch previews. The schematic does the same for the wire being dragged. Update the existing overlay layer on the formboard and the wire-drag preview on the schematic independently. Keep full redraws for document geometry, selection and presentation changes that affect the drawing.

- [x] Measure dragging connectors, bends, tables and schematic boxes, as well as hover, selection and previews, on isolated working and enlarged test documents.
- [x] Update both renderers, `src/ui/interaction.ts`, `src/ui/schematic.ts`, `src/main.ts` and the internal drawing interface in `src/app/context.ts`. Combine camera and interactive-layer requests within an animation frame and give required full redraws priority.
- [x] Extend the navigation and interaction regression checks. Verify preview drawing, hit-testing, suspended and cancelled gestures, selection and cross-view highlight, camera changes, document edits and export.
- [x] Repeat the measurements under the same conditions. Compare FPS, editing latency and scene redraws. Verify the project and update the code graph and architecture documentation.
- [x] Record the results and evaluate whether partial geometry redraws are justified.

### Performance results

Reference commit `14c7bef` and the candidate were measured in Electron 45.8.1 on Apple M5, macOS 27.3 arm64, viewport 1200 × 760 CSS pixels, DPR 2, using two test documents. The working copy contained 40 nodes, 39 branches, 23 tables and 30 wires. The enlarged synthetic document contained 64 nodes (40 terminal connectors), 56 branches, 40 tables and 128 wires. All its tables were attached to connector nodes and all wire routes were reachable. The initial stress document was also tested, then its topology was corrected and the enlarged-document comparison repeated.

Each scenario used two runs of 30 frames and a separate 12-event mutation probe. Pointer actions used synthetic moves driven by animation frames after setup and verified trusted pointer capture for drags. Focus and selection were switched through the application's normal methods. Separate trusted pointer scenarios checked the resulting actions. FPS measures animation-frame cadence, p95 is the frame interval percentile and `TaskDuration` is cumulative renderer main-thread task time. The root rebuild column gives the number of complete formboard/schematic scene replacements in the mutation probe. The values show reference → candidate.

#### Working harness

| Scenario                        |         FPS |     p95, ms | TaskDuration, ms | Root rebuilds |
| ------------------------------- | ----------: | ----------: | ---------------: | ------------: |
| Hover                           | 50.7 → 60.0 | 33.4 → 17.0 |    607.2 → 118.3 |    12/0 → 0/0 |
| Branch preview                  | 48.6 → 60.0 | 33.4 → 16.8 |    624.8 → 106.7 |    12/0 → 0/0 |
| Wire preview from a free cavity | 60.1 → 59.9 | 17.2 → 17.2 |     274.3 → 92.7 |    0/12 → 0/0 |
| Moving wire end preview         | 60.0 → 60.0 | 17.1 → 16.8 |     272.1 → 99.5 |    0/12 → 0/0 |
| Cross-view highlight            | 37.1 → 60.0 | 33.6 → 17.6 |    814.2 → 308.2 |  12/12 → 0/12 |
| Drag connector                  | 29.8 → 30.5 | 50.0 → 50.0 |  1029.0 → 1018.4 | 12/12 → 12/12 |
| Drag branch bend                | 30.0 → 29.8 | 50.0 → 50.0 |  1027.2 → 1031.0 | 12/12 → 12/12 |
| Drag table                      | 29.5 → 28.8 | 50.5 → 58.4 |  1046.6 → 1070.9 | 12/12 → 12/12 |
| Drag schematic box              | 30.0 → 30.5 | 41.7 → 50.0 |  1034.6 → 1011.6 | 12/12 → 12/12 |
| Selection                       | 31.3 → 31.6 | 50.0 → 50.0 |    988.4 → 968.8 | 12/12 → 12/12 |

#### Enlarged harness

| Scenario                        |         FPS |     p95, ms | TaskDuration, ms | Root rebuilds |
| ------------------------------- | ----------: | ----------: | ---------------: | ------------: |
| Hover                           | 38.7 → 60.0 | 33.6 → 16.9 |    786.4 → 139.8 |    12/0 → 0/0 |
| Branch preview                  | 37.5 → 60.0 | 41.6 → 16.8 |    822.8 → 118.3 |    12/0 → 0/0 |
| Wire preview from a free cavity | 60.0 → 60.0 | 16.7 → 16.8 |    449.8 → 117.3 |    0/12 → 0/0 |
| Moving wire end preview         | 60.0 → 60.0 | 16.8 → 16.8 |    439.7 → 125.4 |    0/12 → 0/0 |
| Cross-view highlight            | 26.1 → 57.2 | 50.0 → 25.1 |   1179.4 → 515.1 |  12/12 → 0/12 |
| Drag connector                  | 21.1 → 21.2 | 66.7 → 66.7 |  1468.7 → 1450.8 | 12/12 → 12/12 |
| Drag branch bend                | 21.3 → 17.1 | 66.7 → 75.0 |  1455.0 → 1813.6 | 12/12 → 12/12 |
| Drag table                      | 21.2 → 16.7 | 66.7 → 83.9 |  1441.4 → 1863.0 | 12/12 → 12/12 |
| Drag schematic box              | 20.5 → 20.3 | 66.7 → 66.7 |  1498.7 → 1527.6 | 12/12 → 12/12 |
| Selection                       | 21.6 → 20.6 | 66.7 → 66.8 |  1425.5 → 1516.0 | 12/12 → 12/12 |

The first full comparison of the corrected enlarged document showed slower bend and table dragging with the candidate. A repeat on a fresh isolated candidate profile, without code changes, gave 20.9 FPS and 1,469 ms of main-thread task time for bend dragging, and 21.2 FPS and 1,457 ms for table dragging. Both had p95 66.7 ms, close to the reference. The system workload varied between test runs. The first pair remains in the table and the slowdown was not reproduced in the repeat.

The candidate reduced the main-thread work in the interactive-layer scenarios. Hover and branch preview reached 60 FPS for both documents and stopped rebuilding the formboard. The wire-drag preview stopped rebuilding the schematic. Cross-view highlights now rebuild the schematic, where the focused wire changes the appearance of other wires and boxes, while reusing the formboard scene.

### Verification and decision

Retained the candidate in the project. Twelve trusted Electron interaction scenarios passed, including hover after pan and pointer leave, branch commit/undo, valid and invalid wire targets, wire drop and cancellation, camera updates, hidden-view return, and dragging connectors, bends, tables and schematic boxes followed by undo. Seven comparison states matched exactly in leaf SVG attributes and paint order. The neutral and selected SVG exports were byte-identical to the reference. The full checks against the current source, including the independent catalogue change in commit `1a8d934`, passed: 1,139 editor tests, 37 desktop tests, TypeScript, ESLint, both web builds, changed-file formatting and the code graph update. Physical trackpad gestures, Windows and the standalone interface require separate runtime checks.

The measured geometry drags still rebuild both scenes on each update and achieve about 29–31 FPS on the working harness and 20–21 FPS on the enlarged harness in repeatable runs. Selection also requires a full redraw. Partial redraw of the affected geometry is the remaining performance opportunity.
