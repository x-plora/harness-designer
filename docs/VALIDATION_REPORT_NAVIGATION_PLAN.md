# Connection check panel and issue navigation

[Italiano](VALIDATION_REPORT_NAVIGATION_PLAN.it.md) · [Русский](VALIDATION_REPORT_NAVIGATION_PLAN.ru.md)

This plan records the original implementation in the local branch. Integration into the current Electron and `.hdlib` architecture and its acceptance are recorded in the [reintegration plan](LOCAL_BRANCH_REINTEGRATION_PLAN.md).

## Agreed changes

- [x] Set the initial check panel width to 600 px and allow resizing within the screen bounds.
- [x] Show the problem location in the drawing when an error or warning is selected. Highlight the relevant table rows for contacts and the node itself for node issues.
- [x] Keep the check panel open for navigation to the next issue.

## Implementation and verification

- Extend check results in `src/core/types.ts` and `src/core/validate.ts` with references to affected rows while preserving existing issue targets. Update the panel in `src/main.ts` and `src/ui/report.ts`, and navigation and highlighting in the renderer.
- [x] Verify navigation to duplicate contacts, multiple wires on a contact, problematic nodes and other referenced elements. Check the formboard and schematic modes, panel resizing, keeping the panel open and list scrolling.
- [x] Run targeted and full tests, type checking, ESLint, the build, update the code graph and create a local commit.
