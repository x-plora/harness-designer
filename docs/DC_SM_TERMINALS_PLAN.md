# DC SM terminal catalogue update

[Italiano](DC_SM_TERMINALS_PLAN.it.md) · [Русский](DC_SM_TERMINALS_PLAN.ru.md)

The approved update adds two JST SM terminals to X-Components and uses the existing housing compatibility rules. Both terminals support wire cross-sections of 0.08–0.33 mm² according to the [JST catalogue](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=2). The user confirmed the assignment to the two DC SM housings.

- [x] Add JSON component descriptions for `SYM-001T-P0.6(N)` (pin) and `SHF-001T-0.8BS` (socket) under `libs/x-components/terminals/`, with names in all three languages and references to the four supplied SVG views.
- [x] Update `dc-sm-4p-latch.json` to select the pin terminal and `dc-sm-4p-panel.json` to select the socket terminal for all four cavities using `compatibleTerminalIds`.
- [x] Increase the version in `libs/x-components/library.json` from 5 to 6.
- [x] Update `tests/component-library.test.ts` and `tests/connector-end-protection.test.ts` to use an unrestricted housing in the existing free-selection tests and check the new DC SM restrictions for all cavities.
- [x] Build and verify `dist-library/x-components.hdlib`, check terminal selection and run regression tests.

After verification, commit the approved changes locally and push to the remote repository.
