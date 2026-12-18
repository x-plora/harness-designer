# Termination of unconfirmed contacts

[Italiano](UNCONFIRMED_CONTACT_TERMINATION_PLAN.it.md) · [Русский](UNCONFIRMED_CONTACT_TERMINATION_PLAN.ru.md)

Approved by the user. Contacts such as W05 and W07 can have existing terminal assignments, but the termination dialog and protection specification exclude them because their labels are marked as unconfirmed.

- [x] In `src/core/connector-end-protection.ts`, include every existing contact belonging to the connector when resolving termination targets. Preserve contact IDs, assignments and the unconfirmed flag. Continue reporting an assignment to an absent contact as unavailable.
- [x] Add regression coverage in `tests/connector-end-protection.test.ts` for opening a legacy drawing, retrieving and editing existing terminations by contact ID, reopening a saved drawing and including the assigned terminals in the specification.
- [x] Verify the affected scenarios with X-Dev, including the termination dialog and the specification. Run the tests, type checking, lint and builds. Update Graphify.
