# Clear a connector housing assignment

[Italiano](CLEAR_CONNECTOR_TYPE_PLAN.it.md) · [Русский](CLEAR_CONNECTOR_TYPE_PLAN.ru.md)

Approved by the user. The connector type assignment picker currently only offers catalogue parts.

- [x] In `src/ui/connector-types.ts`, offer the existing “None” label when assigning a connector type. Keep it selectable through the normal picker and distinguish the choice from cancellation.
- [x] In `src/core/connector-types.ts`, clear the housing assignment while preserving the node, its contact table, contact IDs, wires, terminals, boots, insulators and heat shrink. Show the terminal symbol for an assigned terminal or the untyped end symbol when no component defines it. Apply the change as one undoable edit.
- [x] Cover the selection and cancellation in `tests/component-menus.test.ts` and model behaviour, undo/redo, save/reopen and specification in `tests/connector-types.test.ts`. Verify the picker in a browser, run tests, type checking, lint and both builds, and update Graphify.
