# Canvas help toast

[Italiano](CANVAS_HINT_TOAST_PLAN.it.md) · [Русский](CANVAS_HINT_TOAST_PLAN.ru.md)

Approved scope: replace the canvas help pill, whose rounded corners overlap long text, with the existing Web Awesome `wa-toast-item` using its standard appearance. Keep it at the bottom left of the formboard. Show help when the editor opens and the active tool changes, and dismiss it when the user interacts with either drawing view. Continue using the existing localized help messages.

- [x] Update `index.html`, `src/styles/app.css` and, if necessary, `src/styles/webawesome.css` to use the standard toast and fit it inside the canvas without covering the zoom indicator.
- [x] Update visibility in `src/main.ts` and the existing interaction code as needed. Keep the help text in sync with the current tool and language. Ordinary UI refreshes must not bring a dismissed hint back.
- [x] Verify the toast in the browser in English, Italian and Russian, in both themes and at different window sizes. Check opening, tool changes, interaction with both drawing views and subsequent UI refreshes.
- [x] Run the applicable editor tests, type checking, lint, both web builds and update the code graph.

## Verification

All 1,132 editor tests, type checking, lint, changed-file formatting, both web builds and the graph update passed. An independent Chrome run covered all three languages and both themes at 1280 × 840 and 900 × 520 CSS pixels in split view. The toast and text fit within the formboard and the zoom indicator remained unobstructed. Clicking and scrolling in the drawing views, using the close button and changing tools worked as expected. The existing rule that hides the hint at widths up to 860 px was retained and verified at 800 px.

A separate Electron run was skipped to avoid affecting concurrent desktop performance measurements.
