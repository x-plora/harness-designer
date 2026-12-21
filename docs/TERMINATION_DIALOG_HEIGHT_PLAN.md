# Termination dialog height

[Italiano](TERMINATION_DIALOG_HEIGHT_PLAN.it.md) · [Русский](TERMINATION_DIALOG_HEIGHT_PLAN.ru.md)

- [x] Remove the internal height limit of the right-hand `.connector-end__editor` in `src/styles/app.css` so it uses the available dialog body. Keep the wire list accessible for housings with many contacts. The dialog body scrolls when space is insufficient, and the confirm and cancel buttons remain visible.
- [x] At a window size of 860 × 720, verify that with a boot and terminal selected and two SVG views each, the heat-shrink field is visible without additional scrolling of the right-hand editor. Verify window resizing, field access and saving a heat-shrink assignment. Build the editor and run the X-Dev checks.
