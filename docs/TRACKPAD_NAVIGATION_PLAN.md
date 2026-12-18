# Mouse and trackpad navigation

[Italiano](TRACKPAD_NAVIGATION_PLAN.it.md) · [Русский](TRACKPAD_NAVIGATION_PLAN.ru.md)

Approved scope: the formboard and schematic in the web, standalone and Electron editors. Automatically interpret each wheel or gesture sequence. Continue using the separate viewports and their existing zoom bounds, screen-to-world conversions and deferred redraws.

- [x] Implement a common input adapter, classifier and router in `src/ui/navigation.ts`. Normalize fractional pixel, line and page deltas, prioritize explicit pinch and reliable available source information, recognize continuous and discrete wheel sequences, and keep the operation stable until the sequence ends. For ambiguous input use vertical zoom and horizontal pan. Keep independent identifiable streams separate. Use local, opt-in developer diagnostics.
- [x] Connect `src/ui/interaction.ts` and `src/ui/schematic.ts` to the same router. Keep existing mouse and touch interaction, preserve independent viewports, update previews and pointer coordinates after navigation, and preserve active edits and their history. Reset temporary navigation state on lifecycle changes. Keep inline editing aligned with the sheet in `src/main.ts` and preserve normal scrolling in the surrounding controls.
- [x] Check the actual Electron 45.8.1 input API. Its incoming input converters do not expose reliable physical device identity or wheel-specific metadata; use the browser input path and explicit supported gestures. Evaluate native adapters separately if physical testing shows they are needed. The browser's ambiguous overlapping sequences and indistinguishable devices remain a documented limitation.
- [x] Update the README, architecture documentation and relevant translated guide strings in all three languages.
- [x] Test normalization, routing, gesture stability, anchoring at scale limits, pointer and edit behavior, independent views and reset. Run editor and desktop tests, type checking, lint, formatting checks, both web builds and the native macOS package. Exercise the editor in an isolated browser and Electron profile; distinguish synthetic input from physical mouse/trackpad acceptance on macOS and Windows. Update the code graph.

## Results

The Electron 45.8.1 probe on macOS 27.3 arm64 delivered the input type and modifiers through `input-event`, without the wheel-specific properties. The initial physical trackpad run showed that some vertical scroll sequences reached the zoom fallback. The classifier now recognizes the observed fine pixel deltas with matching opposite-signed legacy deltas at a ratio near 3 before waiting for another sample. This is a behavioral signal; devices can still produce indistinguishable events.

Replaying all 1,397 recorded physical events routes 1,341 scroll events to pan and 56 pinch events to zoom. The repeat physical run on both canvases handled 234 scroll and 206 pinch events with the intended operation. The document, selection and history were preserved. Review additionally verified phase-aware stream retention and suppression of a trailing duplicate WebKit pinch event.

- Editor tests: 1,121 passed, including 40 navigation tests. Desktop tests: 37 passed with a canonical `TMPDIR`; one test also fails on the previous commit with the default macOS temporary directory symlink.
- Type checking, ESLint, formatting of changed files and `git diff --check` passed. The full formatting check reports three unchanged files (`.vscode/settings.json`, `AGENTS.md`, `docs/SVG_Prompt.md`).
- Web, standalone and macOS arm64 packages built successfully. Chromium 159 exercised 18 scenarios each in the web build at DPR 1 under `/editor/` and standalone at DPR 2, using isolated profiles. The native Electron run used a temporary profile. The code graph was updated.

### Remaining physical acceptance

A physical mouse and Windows Precision Touchpad were unavailable. On Windows and with a mouse on macOS, connect both devices, verify vertical/horizontal/diagonal two-finger pan, pinch at the pointer, wheel zoom and middle-button pan in both views. Repeat with rapid alternating gestures, inertia, an active edit, reconnecting the mouse and different display scales. Check high-resolution wheels and Magic Mouse when available. Enable local developer diagnostics with `window.harness.setNavigationDebug(true)` and turn them off with `false` after checking. Record the OS, device and classification path; indistinguishable DOM streams are subject to the documented fallback.
