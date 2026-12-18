# BearTech interface accent

[Italiano](BEARTECH_ACCENT_PLAN.it.md) · [Русский](BEARTECH_ACCENT_PLAN.ru.md)

Approved: use BearTech's orange `#EE6B1E` for the interface control accent, as defined in the local BearTech site palette.

- [x] Update `src/styles/app.css` and `src/styles/webawesome.css` to use the orange accent for controls, focus, active and hover states, shadows and the toolbar mark. Use contrasting foregrounds in both themes.
- [x] Apply the same accent to the native desktop tab strip in `electron/tabs.css` and update the interface icon chip name in `src/ui/icons.ts`.
- [x] Check the interface in light and dark themes, run the applicable tests and build web, standalone and macOS distributions, and update the code graph.

## Results

Verified in Chromium 159 in the web and standalone builds (13 scenarios each, no JavaScript exceptions) and native Electron 45.8.1 on Apple Silicon (10 scenarios, no exceptions). The main orange foreground contrast is 6.08:1; the light and dark tab focus colors are `#B54708` and `#EE6B1E`. All 1122 editor tests and 37 desktop tests with a canonical `TMPDIR` passed. The previously observed default macOS `TMPDIR` issue affects one desktop test. Type checking, ESLint, formatting of changed files, all three builds and the graph update passed.
