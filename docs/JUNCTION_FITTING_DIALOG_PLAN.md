# Junction fitting assignment dialog

[Italiano](JUNCTION_FITTING_DIALOG_PLAN.it.md) · [Русский](JUNCTION_FITTING_DIALOG_PLAN.ru.md)

This plan records the original implementation in the local branch. Integration into the current Electron and `.hdlib` architecture and its acceptance are recorded in the [reintegration plan](LOCAL_BRANCH_REINTEGRATION_PLAN.md).

- [x] Label outlets A, B and C with their nominal NW sizes on the front views of all T and Y fittings.
- [x] Draw a small diagram of the actual junction branches, with the same branch numbers as the selection options. Display the assigned outlet on its branch as the choices change.
- [x] Replace raw coordinates in the branch selection with readable names and NW sizes. Use distinct branch numbers for unnamed and identically named endpoints. Keep segment IDs as the values of the assignments.
- [x] On opening an existing fitting or choosing a new one, infer empty assignments first from NW sizes and then from the branch directions and the fitting geometry, considering rotation. Preserve manual choices and leave ambiguous outlets empty.
- [x] Verify T and Y fitting views, unnamed and identically named branches, selection and persistence of assignments, and all three interface languages. Update the knowledge graph.
