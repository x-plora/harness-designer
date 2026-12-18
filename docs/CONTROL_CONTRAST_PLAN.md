# Control text contrast

[Italiano](CONTROL_CONTRAST_PLAN.it.md) · [Русский](CONTROL_CONTRAST_PLAN.ru.md)

Approved: use APCA as a perceptual contrast measure. After viewing the darker orange fill, the user explicitly requested the original `#EE6B1E` and chose white text with APCA priority. This pair gives approximately Lc −63 and WCAG contrast 3.11:1; it is below the WCAG AA threshold for normal-sized text. Keep the existing fills and choose contrasting foregrounds for the other controls, using WCAG 2.2 AA as the minimum there.

References: [APCA](https://git.apcacontrast.com/documentation/README.html) and [WCAG 2.2 contrast criterion](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum).

- [x] In `src/styles/app.css` and `src/styles/webawesome.css`, restore the bright accent fill and retain the original state colors. Use white text on filled orange actions, menus and selected picker items. Choose readable foreground colors for the other buttons, fields and placeholders, hints and status controls in both themes.
- [x] Check the actual rendered color pairs using APCA and WCAG 2.2. Report the user's orange-and-white exception and check the remaining enabled text against 4.5:1. Use the existing control structure and styles, without additional runtime dependencies.
- [x] Review in light and dark themes, run applicable tests and build web, standalone and macOS distributions, and update the code graph. Record the results and any limitations.

## Results

The web, standalone and macOS builds passed. Review, ESLint, Prettier, 1122 Vitest tests and the code graph update passed. All 37 desktop tests passed with a canonical `TMPDIR` path (the default macOS path alias causes an existing temporary-path assertion failure).

Rendered controls in both themes were checked across all three builds. All 547 sampled text pairs outside the agreed orange exception reached at least 5.73:1. The 104 samples of white text on orange include the original normal, hovered and pressed fills. White on `#EE6B1E` measures Lc −62.7 and 3.11:1. The hovered fills measure Lc −60.2 and 2.91:1 in the light theme, and Lc −57.8 and 2.74:1 in the dark theme. The sampled pressed fill measures Lc −69.9 and 3.75:1. The minimum absolute Lc among the ordinary samples was 44.0. These measurements assess color contrast; APCA font-size and weight requirements were outside the check. No failed browser assertions or JavaScript exceptions were observed.
