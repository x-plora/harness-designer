# User research for key scenarios

[Italiano](USER_RESEARCH.it.md) · [Русский](USER_RESEARCH.ru.md)

This document is the working template for task U1 of the [optimisation plan](PROJECT_OPTIMIZATION_PLAN.md): a short usability study of key scenarios in Harness Designer. The sessions have not been conducted yet; this file contains the procedure, observation tables and prioritisation rules, and findings are recorded only after real sessions. Do not fill it with expected or invented results.

## Goal and success criteria

- Run 3–5 short sessions of 30–45 minutes with real users to check the key scenarios: inserting components, routing and wiring, termination and heat shrink, reports, revision publication, and saving/recovery.
- Find extra steps, unclear places, errors and misleading messages in typical actions; do not train the participant and do not demonstrate the answer during the task.
- Treat a scenario as completed when the participant reaches the expected result without facilitator help and without data loss. Record every hint, retry, undo and detour even when the scenario is eventually completed.
- Treat the study as complete when 3–5 sessions are recorded, every key scenario has observations, every finding has a severity and a quote, and the top findings are linked to changes in U1, [U2 and U3](PROJECT_OPTIMIZATION_PLAN.md), the [README](../README.md) or the user guides.

## Participants

Invite 3–5 people, at least one novice and one experienced user, covering two or three roles. One session per participant. Use test copies of drawings only.

| Role                         | Experience to record       | Why include                                                               |
| ---------------------------- | -------------------------- | ------------------------------------------------------------------------- |
| Design engineer/technologist | first weeks or regular use | main author of the drawing, schematic and revisions                       |
| Harness assembler/technician | first weeks or regular use | works with the formboard, termination, heat shrink and production reports |
| Quality inspector/foreman    | first weeks or regular use | checks reports, published revisions and read-only access                  |

Record for each participant: identifier (`P1`, `P2`, …), role, experience level, interface language (`ru`, `en`, `it`) and platform (Windows or macOS).

## Scenarios

For every scenario record the time from reading the task to the declared result, errors and wrong results, hints and help used, and extra steps or backtracking. The facilitator reads the task only, does not suggest clicks, and notes the first place where the participant hesitates.

### S1. Insert a connector and electrical equipment

Task: place a connector and an electrical equipment item, including the BP-2-01 fuse block, on the formboard/drawing.

Observed steps: open the component library, search for the connector and for BP-2-01, place them on the drawing, inspect the body and front views, check pins and fuse slots, install a fuse in a slot, confirm the item in the BOM.

Record: time, errors, hints, extra steps, whether the participant understands direct wire connection and fuse slots, and whether the placed artwork and counts match expectations.

### S2. Route branches and connect wires on the schematic

Task: draw a branch between junctions, add a connector or splice, connect wires on the schematic and complete the cavity table.

Observed steps: create or select a junction, draw a branch (key `B`), place the connector, switch to the schematic, connect contacts, fill or check the cavity table, check the wire list.

Record: time, wrong connections and undos, hints, extra steps, and whether the participant finds the branch/contact/cavity controls without searching.

### S3. Termination and heat shrink

Task: assign a terminal and heat shrink to a wire end and check the result on the drawing and in the BOM.

Observed steps: open **Termination…**, choose a terminal and heat shrink, check compatibility and wire section range, apply the choice, inspect the end protection on the formboard and the item in the BOM.

Record: time, errors, hints, extra steps, and whether the participant understands the compatibility lists and the difference between a terminal and heat shrink.

### S4. Check reports

Task: generate the wire list, BOM and crimping report, open the validation report and export a CSV report.

Observed steps: open the production section, pick each report, compare values with the drawing, read the validation messages, export and find the file.

Record: time, errors, hints, extra steps, whether the participant finds the needed report, and whether the columns, totals and messages are clear.

### S5. Publish a revision and open the previous one read-only

Task: publish a revision with an author, confirm the status, then open the previous revision in read-only mode and check that writing is blocked.

Observed steps: open revision publication, enter the author, publish, check the revision list and status, open the previous revision, inspect the read-only state and next actions.

Record: time, errors, hints, extra steps, and whether the participant understands what was saved, which revision is open and why writing is blocked.

### S6. Save and reopen `.hdraw`; recover after a failure

Task: save the drawing as `.hdraw`, close and reopen it, then simulate a crash on a test copy and restore the work after restarting the application.

Observed steps: save, check the confirmation and file name, close and reopen, edit, close the application without saving, restart, find the recovery copy, compare the restored document with the unclosed state.

Record: time, errors, hints, extra steps, data loss, and whether the participant knows whether the work was saved or restored.

## Post-task questions

Ask after the scenario or at the end of the session. Use open questions without suggesting a cause or a fix; ask for examples and do not defend the design.

- Walk me through what you did, step by step.
- What was unclear to you in this task?
- What did you expect to happen at this point?
- What was annoying or slowed you down?
- Where did you look for help or documentation?
- If you repeat this task tomorrow, what would you do differently?

Record the answers as short verbatim quotes together with the participant and scenario.

## Recording findings

Fill one row per participant and scenario, and give each finding an identifier (`F-1`, `F-2`, …). Severity: **blocker** (cannot complete the scenario or risk of data loss), **major** (completed with help, wrong result or a long detour), **minor** (extra step or misunderstanding without a wrong result), **cosmetic** (wording or visual detail).

| Participant / Scenario | Time | Errors                     | Quotes                   | Severity | Finding              |
| ---------------------- | ---- | -------------------------- | ------------------------ | -------- | -------------------- |
| `P1` / `S1`            |      | `F-1` (major): placeholder | "example quote — delete" | major    | example row — delete |

## Prioritisation

Rank findings by frequency × impact × cost. Frequency is the number of participants or scenarios affected; impact is 3 for a blocker, 2 for major, 1 for minor and 0.5 for cosmetic; cost is 1 for a small change, 2 for a dialog or command rework and 3 for a new flow or model change. Score = frequency × impact ÷ cost. Sort by score descending; blockers and data-loss findings stay at the top regardless of the score. The prioritised list contains only recorded findings with a quote or observation.

## Result and next steps

The study result is a prioritised list of changes. For each finding record the scenario, the proposed change, the score and the destination:

| Finding | Scenario | Proposed change | Priority | Destination                      |
| ------- | -------- | --------------- | -------- | -------------------------------- |
| `F-1`   | `S1`     | placeholder     | high     | U1 code, U2, U3, README or guide |

Destinations: U2 for terminology and RU/EN/IT copy, U3 for save/recovery/revision status messages, the [README](../README.md), [production guide](PRODUCTION.md), [component library guide](COMPONENT_LIBRARY.md) and [component addition guide](COMPONENT_ADDITION.md). Update this document with the actually collected findings after the sessions; until then it remains a template.

## Scope limits

- This session checks only the listed scenarios and their usability. Performance (T4, T5, P3) and security (T9) are out of scope.
- Installation, packaging and release checks (P2) are out of scope.
- Use test copies; do not open or overwrite the participant's real work files. Do not change code, drawings or library data during the session.
