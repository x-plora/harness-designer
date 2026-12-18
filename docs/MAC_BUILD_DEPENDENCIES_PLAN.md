# macOS packaging dependency installation

[Italiano](MAC_BUILD_DEPENDENCIES_PLAN.it.md) · [Русский](MAC_BUILD_DEPENDENCIES_PLAN.ru.md)

The current macOS packaging command fails when local dependencies are missing after a repository update. The user approved automatic dependency installation before packaging for macOS arm64.

- [x] In `package.json`, prepend `npm install --include=dev --no-audit --no-fund` to `package:mac`, then run the existing web build and desktop packaging in sequence. Stop if installation fails. Check any changes to `package-lock.json` produced by npm.
- [x] Document automatic dependency installation in the desktop section of all three README files.
- [x] Run `npm run package:mac` on Apple Silicon, verify the generated app and its launch using an isolated profile, run desktop and editor tests, and update the code graph.

The build installed 75 packages and produced the arm64 app with Electron 45.8.1. The lockfile was unchanged. The editor loaded successfully both from the executable and through macOS LaunchServices using temporary profiles. All 1081 editor tests passed. One of the 37 desktop tests also fails on the previous commit when the macOS temporary directory path begins with `/var/`; all 37 pass with its canonical `/private/var/` path. The code graph was updated.
