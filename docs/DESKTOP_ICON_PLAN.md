# Desktop application icons

[Italiano](DESKTOP_ICON_PLAN.it.md) · [Русский](DESKTOP_ICON_PLAN.ru.md)

- [x] In `scripts/package-desktop.mjs`, supply the existing `icon/HarnessDesigner.ico` for Windows x64 and `icon/macOS/HarnessDesigner.icns` for macOS arm64 to Electron Packager. Include both assets in the change.
- [x] In `scripts/package-mac-zip.py`, replace the application icon referenced by `Info.plist` when packaging the macOS ZIP on Windows. Verify the replacement and preserve the existing verification of the remaining runtime and application payload.
- [x] Run `npm run package:win` and `npm run package:mac`. Verify the Windows executable icon and the icon referenced by the macOS bundle plist. Run the existing tests and update the code graph.

Windows packaging succeeded in a local test copy after Packager reported `EPERM` when renaming a temporary directory in the project workspace. The verified package was copied to `dist-desktop/` and all file hashes were checked. All eight Windows icon frames and the ICNS in the macOS ZIP match the supplied assets. All 1001 editor tests and 37 desktop tests passed. Native macOS launch was not tested.
