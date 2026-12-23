# Drag feedback and found defects

[Italiano](DRAG_FEEDBACK_FIXES_PLAN.it.md) · [Русский](DRAG_FEEDBACK_FIXES_PLAN.ru.md)

The user reports drag defects and extends the list as they turn up. Items are implemented after each is approved; the shared checks run as a batch over the touched files. No commit is made until the user asks for one.

## 1. A schematic component box does not follow the pointer

Hold and drag a component box in the schematic and it stays put, jumping to the new place only after the mouse is released. Expected: the box and its wires follow the pointer frame by frame, as when a wire is dragged.

Cause. The box drag writes the position through `store.live(..., "schematic")` (`src/ui/schematic.ts:494`). The `doc` handler in `src/main.ts:451` redraws the sheet only and returns on every live change: `if (showsBoard()) renderer.requestLiveRedraw(); return;`. The schematic is not redrawn and its model is not dropped through `schematic.invalidate()`, so in schematic-only mode (`showsBoard()` false) a frame does nothing at all, and the movement shows up only on `pointerup`, when `store.endLive("schematic")` reaches the ordinary handler branch. The regression came with `6c17014`: before it every frame called `drawViews()` for both views. Wire dragging is unaffected because it draws its own ghost (`moveWireDrag` → `requestGhostRedraw`, `src/render/schematic.ts:274`); the box lacks that live feedback.

- [x] In `src/ui/schematic.ts`, in `onPointerMove` after `store.live(...)`, add `schematic.invalidate()` and `schematic.requestRedraw()`: the schematic model depends on the box position and has to be rebuilt, and `requestRedraw` is coalesced per frame. Leave `src/main.ts` alone.
- [x] In `tests/navigation-interaction.test.ts`, next to the existing box drag test, add a test: no redraw before the movement threshold, `invalidate` and `requestRedraw` called on every live move, the document position changes before release, history grows only on `pointerup`, Escape cancels the move and restores the position.
- [x] Checks: `npx vitest run tests/navigation-interaction.test.ts tests/schematic.test.ts tests/navigation-viewport.test.ts`, `npm run typecheck`, `npm run lint`, `graphify update .`.
- [x] Update `CHANGELOG.md`, `CHANGELOG.it.md`, `CHANGELOG.ru.md`.

Out of the item's scope: incremental redraw of only the moved box and its wires; for now a frame redraws the whole schematic, as before `6c17014`.

## 2. A wire between two contacts of one relay is not created

The user drags a wire from one relay contact to another contact of the same relay (a 30 → 86 jumper on a Bosch 3334485008 socket) and is refused with "A wire cannot run from a connector to itself". Expected behaviour: a jumper inside one connector is created, both table rows get each other's addresses, one physical wire is bound, and the whole check reports no error.

Cause. The same-connector refusal is stated in four places and fires before any other condition: `checkConnect` (`src/core/rewire.ts:441`), the move target check (`src/core/rewire.ts:760`), the splice check (`src/core/rewire.ts:930`), the wire editor refusal by owner or node (`src/ui/wire-editor.ts:360`), and `ends()` (`src/core/wire-edit.ts:37`), which drops an equal owner unless the ends are unchanged. Lifting the refusal alone is not enough: `autoLinkRow` returns on the same table before writing the opposite row (`src/core/autolink.ts:214`), and the `cross-references` check looks the second row up by `tableId` and on one table finds the first row itself (`src/core/validate.ts:262`). Measured on a trial copy with only the `checkConnect` refusal lifted: `connectEnds` wrote just `30 → C1.86`, row 86 stayed empty, no physical wire was bound, and the check reported "Wrong cross-reference: C1.30 → C1.86, but C1.86 → C1.86".

Rule after the edit: only a wire into the very same contact (same connector and same cavity) is refused; different cavities of one connector are allowed for any connector, not only relays, because jumpers are fitted in other housings as well. The `toast.rewire.same-connector` text changes in all three dictionaries to mean "an end needs another contact".

- [x] In `src/core/rewire.ts` turn the three checks into "same connector and same cavity": different cavities pass through.
- [x] In `src/core/wire-edit.ts` adjust `ends()`: an equal owner is fine when the contacts differ.
- [x] In `src/ui/wire-editor.ts` drop the owner and node refusal, keep the refusal on the same contact.
- [x] In `src/core/autolink.ts` teach `autoLinkRow` to link rows of one table through the explicit opposite row (`mirror`) and not to treat the row itself as the opposite one when the cavities coincide.
- [x] In `src/core/validate.ts` in `cross-references`, when the tables coincide, look the opposite row up in `wire.sources` excluding the source row.
- [x] In `src/i18n/{en,it,ru}.ts` replace the `toast.rewire.same-connector` text.
- [x] Tests: `connectEnds`, `moveWireEnd` and the splice merge between two cavities of one housing; the refusal on the same contact; opposite addresses in both rows and one physical wire; `validateDoc` with no errors; a wire between cavities of one node in the schematic model (a loop from a box to itself); the wire editor accepting two different contacts of one relay.
- [x] Checks: `npx vitest run tests/rewire.test.ts tests/wireedit.test.ts tests/autolink.test.ts tests/validate.test.ts tests/schematic.test.ts tests/production-assembly*.ts`, `npm run typecheck`, `npm run lint`, `graphify update .`.
- [x] Update `CHANGELOG.md`, `CHANGELOG.it.md`, `CHANGELOG.ru.md`.

Out of the item's scope: routing such a wire across the sheet (its length is zero because the branch path is empty) and drawing the jumper on the sheet on its own.

## 3. Check: two wires into one relay terminal

Checked on a trial copy, no edit needed. A second wire into an occupied relay cavity passes: `canConnectEnds` succeeds both before and after the first wire, `connectEnds` allocates a separate row with the same cavity (in a five-cavity table it landed as row 6), the cavity keeps one contact, there are two physical wires with their own `sources` each. The schematic shows both wires on one cavity and merges the rows (`cavitySpan` 2), and the whole check only reports the `duplicate-cavities` warning "C1: cavity 30 carries 2 wires to different destinations, check this is intended", as designed. No errors.

A visible quirk: the new row is appended to the end of the table instead of next to the first row of the same cavity, so on the sheet equal cavities stand apart (`reusableSharedContactRow`, `src/core/cavity-table.ts:260`, reuses only a free row of the same cavity, otherwise `rowForWire` appends at the end, `src/core/rewire.ts:142-148`).

- [x] Lock the behaviour with a test: two wires into one relay cavity stay allowed, one cavity, two wires, both visible in the schematic model, no check errors.
- [x] Agree separately: put the new row right after the last row of the same cavity so they stand together on the sheet. That changes row order and is outside the item.

## 4. A field stays in the table after a second wire is disconnected from a relay contact

A second wire has been connected to a second relay contact and is then disconnected, yet the field left by it stays in the relay connection table: the row keeps pointing at the previous contact. Expected behaviour: clearing or replacing the address clears or rewrites the row of the same relay cavity, the extra duplicate row goes away as after a wire deletion, and the whole check reports no new errors.

Cause. A cell edit on the sheet starts the opposite linking only when the row already holds an address: `commitCell` calls `runAutoLink` after any edit (`src/ui/sheet-edit.ts:231`), and `runAutoLink` returns on `!rowHasDestination`, so a cleared address never reaches the opposite row. When the address is replaced, `autoLinkRow` does not move the link: the opposite row (in the relay) still points at the old contact, so the linking considers the link already present and writes nothing, and the opposite row cannot be looked up by cavity because the first row of that cavity belongs to the other wire. Measured on a trial copy: after clearing, `C3.1` stays in the relay row; after replacing the address the check reports "Wrong cross-reference: C1.30 → C3.1, but C3.1 → C4.1". Wire deletion (`removePhysicalWire` by id) and dragging the end onto another connector work correctly, so only the table path is broken. Endpoint-based `disconnectWire` without an id also clears one side only and has no caller in the interface today.

- [x] In `src/ui/sheet-edit.ts` in `commitCell`, for an address cell remember the previous address and, on a replacement or a clear, first release the old opposite row chosen through `wire.sources`, then link the new address, and remove the freed extra row through `clearReleasedWireProjection`.
- [x] In `src/ui/sheet-edit.ts` and `src/core/autolink.ts` let `runAutoLink` work with an empty address too, so a clear reaches the opposite row.
- [x] In `src/core/autolink.ts` in `mirrorCandidate`, without a bound row take a free row of the wanted cavity instead of the first one found, and keep `foreign` only for rows really taken.
- [x] In `src/core/rewire.ts` in `disconnectWire` without an id, clear every row of the cavity pointing at the other end instead of the first one found.
- [x] Tests: clearing the address in the second row of a shared cavity and replacing it with another contact; expect the relay row cleared or rewritten, the extra row removed, no check errors; wire deletion and end dragging stay free of regressions.
- [x] Checks: `npx vitest run tests/autolink.test.ts tests/rewire.test.ts tests/validate.test.ts tests/store.test.ts tests/production-assembly*.ts`, `npm run typecheck`, `npm run lint`, `graphify update .`.
- [x] Update `CHANGELOG.md`, `CHANGELOG.it.md`, `CHANGELOG.ru.md`.

Out of the item's scope: editing an address cell on a free cavity and moving a wire through the table as a whole.

## 5. Awaiting description

The section grows with the next defects the user names, following the same scheme: observed and expected behaviour, the cause with code references, the files and order of edits, and the checks.

## Verification

The full `npx vitest run` suite passed with 1792 tests, including new scenarios for every item; `npm run lint`, `npm run typecheck`, `npx prettier --check` over the changed files and both Vite builds passed. Review confirmed and closed 9 findings: the index shift when the mirror row is inserted, the stale index in `commitCell`, the PIN column edit, the import rule, the `no-table` refusal in the editor, and coverage gaps. `graphify update .` was run. Not done: a manual Electron run; the jumper import is covered through the preview only, without applying it.
