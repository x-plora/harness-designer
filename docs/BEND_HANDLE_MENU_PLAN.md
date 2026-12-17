# Bend handle menu

[Italiano](BEND_HANDLE_MENU_PLAN.it.md) · [Русский](BEND_HANDLE_MENU_PLAN.ru.md)

- [x] Pass the selected bend index from the sheet interaction through `src/main.ts` to the context menu. Reuse the existing **Remove this bend** command to delete exactly that point in one undo step. Keep the existing menu for clicks near a bend.
- [x] In Chrome, open a copy of the reference harness. Check the menu on two adjacent handles, remove one, undo, and verify that the handles still drag. Run the tests and both builds.
