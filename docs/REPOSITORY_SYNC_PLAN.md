# Repository synchronization plan

[Italiano](REPOSITORY_SYNC_PLAN.it.md) · [Русский](REPOSITORY_SYNC_PLAN.ru.md)

Approved by the user on 2026-12-21. Local `main` was at `adaca44`, two commits ahead of and twenty commits behind `origin/main` (`fe7d9dd`). The working tree was clean. The merge preserves both histories.

- [x] Fetch `origin` and identify conflicts without losing local commits.
- [x] Start the merge. Preserve the local default library verification task in `.vscode/tasks.json`.
- [x] Resolve `src/core/document-components.ts` and `tests/library-snapshots.test.ts`, retaining the local recovery of heat-shrink artwork and the remote housing and terminal refresh behavior.
- [x] Resolve `src/render/connector-end-protection.ts` and `tests/connector-end-protection-render.test.ts`, retaining the local heat-shrink grouping and remote shared terminations, quantities and table layout.
- [x] Run the X-Dev review and tests, type checking, lint, renderer build and library verification. Update Graphify.

Results before committing the merge. X-Dev review found no integration errors. All 1501 Vitest tests and 127 desktop tests passed, as did TypeScript, ESLint, renderer build, library build and verification (368 components), Prettier for changed files, and `git diff --check`. The full Prettier check reported three existing issues in `.codex/CREW.md`, `.vscode/settings.json` and `docs/SVG_Prompt.md`, identical to `origin/main`. Graphify was updated. Manual GUI and native Windows launch were outside this verification.

Final Git operations. Commit the resolved merge and the three language versions of this plan, push `main` to `origin`, and verify synchronization.
