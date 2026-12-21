# Desktop package publication and error reporting

[Italiano](DESKTOP_PACKAGE_PUBLICATION_PLAN.it.md) · [Русский](DESKTOP_PACKAGE_PUBLICATION_PLAN.ru.md)

This plan records the original implementation in the local branch. Integration into the current Electron and `.hdlib` architecture and its acceptance are recorded in the [reintegration plan](LOCAL_BRANCH_REINTEGRATION_PLAN.md).

## Agreed changes

- [x] Retry replacing the previous Windows package when its directory is locked. If it remains locked, explain the cause and exit with code 1. Publish the package only to the primary directory.
- [x] Report the actual path to the new executable after successful packaging.
- [x] Highlight packaging errors in red in the terminal and report them through VS Code tasks.

## Implementation and verification

- Update `scripts/package-desktop.mjs` and `.vscode/tasks.json`. Retain package content verification and restoration of the previous package if replacement fails.
- [x] Check normal publication, a locked primary directory, and restoration after a replacement failure. For a locked directory, verify the previous package is preserved and the diagnostic and exit code are correct.
- [x] Run automated checks, Windows packaging and update the code graph. Create a local commit.
