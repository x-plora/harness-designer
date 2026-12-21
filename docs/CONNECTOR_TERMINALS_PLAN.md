# Connector housing and terminal compatibility plan

[Italiano](CONNECTOR_TERMINALS_PLAN.it.md) · [Русский](CONNECTOR_TERMINALS_PLAN.ru.md)

- [x] Add a separate Bosch 3334485008 socket with a diode using both supplied SVGs, contacts 30, 85, 86, 87 and 87a, the polarity shown in the artwork and localized names. Remove the Ф57.830.065 descriptor and its three SVGs from X-Components. Allow 6.3 mm female terminals with a locking tab for both Bosch sockets; the only current matching part is 1/02505-02. Correct 1/20608 to describe a terminal without a locking tab.
- [x] Populate `libs/x-components/connectors/` and `terminals/` with verified manufacturer part numbers and compatibility, including individual cavities. Allow unrestricted selection where compatibility is unknown. List part numbers by housing, cavity and wire section, with sources. Raise the version in `library.json` to 4.
- [x] Extend the component schema and model. Apply consistent terminal compatibility in `src/core/connector-end-protection.ts` for selection, validation and derived data. Preserve existing incompatible assignments with diagnostics. Continue reading existing snapshots and the legacy `terminalSelection` rule.
- [x] Update the termination dialog, localized strings, tests and relevant documentation. Verify housing and cavity filtering, unrestricted selection for unknown compatibility, rejection of new incompatible assignments, diagnostics after housing replacement, saving and reopening.
- [x] Build and verify the library and run the X-Dev checks. Replace E31 in `C:\GIT\bt-wire-harness\wire-harness.json` with the Bosch socket with a diode, preserving wiring and terminal assignments. Verify a copy before updating the file. Provide a separate terminal part-number list.

The repository-wide formatting check reported three pre-existing issues in `.codex/CREW.md`, `.vscode/settings.json` and `docs/SVG_Prompt.md`. The formatting check for changed files passed. The part numbers are listed in the [component nomenclature](HARNESS_COMPONENT_NOMENCLATURE.md).
