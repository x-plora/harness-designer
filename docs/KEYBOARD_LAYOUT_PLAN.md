# Layout-independent keyboard shortcuts

[Italiano](KEYBOARD_LAYOUT_PLAN.it.md) · [Русский](KEYBOARD_LAYOUT_PLAN.ru.md)

Approved by the user. Letter shortcuts currently depend on the character returned by `KeyboardEvent.key`, so changing the input layout can prevent commands from running. Match letter shortcuts using the physical key (`KeyboardEvent.code`) in the shared editor.

- [x] Update shortcut matching in `src/ui/commands.ts` and the Find and Replace panel in `src/ui/find.ts` to use the same physical key rule.
- [x] Preserve the existing modifier handling, function keys, zoom shortcuts (`+` and `−`) and protection for focused text fields and IME composition.
- [x] Add regression tests for different keyboard layouts and run the relevant checks for the web and Electron versions. Rebuild the knowledge graph.
