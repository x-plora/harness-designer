import type { AppContext } from "@/app/context";
import { colorsOf } from "@/core/colors";
import { componentChoiceLabel, findComponentChoice } from "@/core/document-components";
import {
  activeConnectorEndProtection,
  canSetConnectorEndProtection,
  connectorEndCanAssignTerminal,
  connectorEndCanCreateTerminal,
  connectorEndCanGroup,
  connectorEndRangeWarning,
  connectorEndTerminalChoices,
  connectorEndTargets,
  connectorTerminalChoices,
  connectorBootChoices,
  connectorHeatShrinkChoices,
  connectorInsulatorChoices,
  connectorInsulatorMatchesTerminal,
  mergeConnectorEndGroups,
  removeMissingConnectorEndGroupMember,
  setConnectorEndProtection,
  splitEmptyConnectorEndGroupMember,
  splitConnectorEndGroup,
} from "@/core/connector-end-protection";
import type { ConnectorEndTarget, ConnectorEndWire } from "@/core/connector-end-protection";
import { cell, findNode, nodeForTable, renameNode, tableColumns, tableForNode } from "@/core/doc";
import { nextConnectorName } from "@/core/connector-types";
import type { TerminationGroupChange } from "@/core/production-settings";
import { connectorEndRowBindings } from "@/core/termination-table";
import type {
  ConnectorEndProtection,
  DocumentComponent,
  EndContactProtection,
  HarnessDoc,
  Table,
} from "@/core/types";
import { sizeForCell, wireUnitOf } from "@/core/wiresize";
import type { Translate } from "@/i18n";
import { connectorEndProtectionPreview } from "@/render/connector-end-protection";
import type WaSelect from "@awesome.me/webawesome/dist/components/select/select.js";
import { swatch } from "./colorpicker";
import { createUserComponent } from "./catalog";
import { componentChoiceVersionLabels, type ChoiceVersionLabel } from "./component-choice";
import { choiceArtwork } from "@/render/component-artwork";
import { openDialog } from "./dialogs";
import {
  createButton,
  createCheckbox,
  createSelect,
  focusWhenReady,
  getSelectValue,
  type SelectChoice,
} from "./form-controls";

type ProtectionType = "terminal" | "boot" | "insulator" | "heat-shrink";

type Part = { id: string; partNumber: string; name?: string };

function selectField(select: WaSelect, text: string): HTMLElement {
  const field = select.ownerDocument.createElement("div");
  field.className = "field";
  select.label = text;
  field.append(select);
  return field;
}

function selectPart(
  ownerDocument: Document,
  doc: HarnessDoc,
  type: ProtectionType,
  t: Translate,
  versionLabel: ChoiceVersionLabel,
  catalogue: readonly Part[],
  allowed: readonly Part[],
  value: string | undefined,
  saved: string | undefined,
  emptyChoice: SelectChoice = { value: "", label: t("catalog.none") },
): WaSelect {
  const allowedIds = new Set(allowed.map(({ id }) => id));
  const options = new Set(allowedIds);
  if (value) options.add(value);
  if (saved && type !== "terminal") options.add(saved);
  const choices: SelectChoice[] = [emptyChoice];
  for (const id of options) {
    const part = catalogue.find((item) => item.id === id);
    const name = part
      ? part.name || componentChoiceLabel(doc, id, type, "name") || part.partNumber || id
      : t("connectorEnd.unknown", { id });
    choices.push({
      value: id,
      label: versionLabel(id, type, name),
      partNumber: part?.partNumber,
      disabled: type === "terminal" && !allowedIds.has(id),
    });
  }
  return createSelect(choices, value ?? "", {}, ownerDocument);
}

function drawPreview(
  doc: HarnessDoc,
  t: Translate,
  container: HTMLElement,
  type: ProtectionType,
  id?: string,
): void {
  container.replaceChildren();
  if (!id || !findComponentChoice(doc, id, type)) return;
  const images = connectorEndProtectionPreview(id, doc, type);
  if (!images) return;
  if (images.length === 1) {
    const figure = container.ownerDocument.createElement("figure");
    const image = container.ownerDocument.createElement("img");
    image.src = images[0];
    image.alt = componentChoiceLabel(doc, id, type, "name") ?? id;
    figure.append(image);
    container.append(figure);
    return;
  }
  const opening = !!choiceArtwork(doc, id, type, "opening");
  for (const [src, key] of [
    [images[0], "connectorEnd.sideView"],
    [images[1], opening ? "connectorEnd.openingView" : "connectorEnd.topView"],
  ] as const) {
    const figure = container.ownerDocument.createElement("figure");
    const image = container.ownerDocument.createElement("img");
    image.src = src;
    image.alt = t(key);
    const caption = container.ownerDocument.createElement("figcaption");
    caption.textContent = t(key);
    caption.setAttribute("aria-hidden", "true");
    figure.append(image, caption);
    container.append(figure);
  }
}

export interface ConnectorEndSelection {
  contactId: string;
  memberContactId?: string;
  wireId?: string;
  side?: "from" | "to";
}

/** A source row identifies the wire even when multiple rows share a contact or terminal. */
export function connectorEndTargetForRow(
  doc: HarnessDoc,
  table: Table,
  row: number,
): ConnectorEndSelection | undefined {
  const node = nodeForTable(doc, table);
  if (!node || row < 0 || !table.rows[row]) return undefined;
  const binding = connectorEndRowBindings(doc, table).get(row);
  if (binding)
    return {
      contactId: binding.groupId,
      ...(binding.wireId && { wireId: binding.wireId, side: binding.side }),
      ...(!binding.wireId && binding.groupId !== binding.contactId && { memberContactId: binding.contactId }),
    };
  const label = cell(table.rows[row], tableColumns(table).cavity);
  const target = connectorEndTargets(doc, node.id).find((target) => target.label === label);
  return target && { contactId: target.contactId };
}

export async function openConnectorEndProtection(
  app: AppContext,
  id: string,
  opened: HarnessDoc,
  initial?: ConnectorEndSelection,
): Promise<void> {
  const { t, store } = app;
  const node = findNode(opened, id);
  const canEdit = node?.kind === "connector" && node.style !== "splice";
  if (app.doc !== opened || !node || (!canEdit && !node.endProtection)) {
    app.toast.error(t("connectorEnd.stale"));
    return;
  }
  const nodeName = node.name;

  const readTargets = (): readonly ConnectorEndTarget[] => (canEdit ? connectorEndTargets(opened, id) : []);
  const targets = readTargets();
  const unit = wireUnitOf(opened);
  const signature = (current = readTargets()): string =>
    JSON.stringify([
      findNode(opened, id),
      tableForNode(opened, id),
      current,
      wireUnitOf(opened),
      connectorEndCanAssignTerminal(opened, id),
      opened.components,
    ]);
  const before = signature(targets);
  const stillCurrent = (): boolean => app.doc === opened && signature() === before;
  const savedRows = node.endProtection?.contacts ?? [];
  const saved = new Map<string, EndContactProtection>();
  const duplicateContacts = new Set<string>();
  const clearedDuplicates = new Set<string>();
  for (const entry of savedRows) {
    if (saved.has(entry.contactId)) duplicateContacts.add(entry.contactId);
    else saved.set(entry.contactId, entry);
  }
  const contacts = new Map<string, EndContactProtection>(
    [...saved].map(([contactId, entry]) => [contactId, structuredClone(entry)]),
  );
  const unspecifiedShrink = new Set(
    [...saved].filter(([, entry]) => entry.heatShrink && !entry.heatShrink.productId).map(([id]) => id),
  );
  const historicalWires = new Map<string, string[]>();
  for (const [contactId, entry] of contacts) {
    if (entry.heatShrink?.mode === "wires") historicalWires.set(contactId, [...entry.heatShrink.wireIds]);
  }
  const draft = structuredClone(opened);
  const versionLabel = componentChoiceVersionLabels(draft, t);
  const createdComponents: DocumentComponent[] = [];
  const boots = connectorBootChoices(draft);
  const insulators = connectorInsulatorChoices(draft);
  const heatShrinkTypes = connectorHeatShrinkChoices(draft);
  let terminals = connectorTerminalChoices(draft);
  let groups = structuredClone(node.endProtection?.groups ?? []);
  const groupChanges: TerminationGroupChange[] = [];
  let bootId = node.endProtection?.bootId;

  const value = (): ConnectorEndProtection | null => {
    const retained = savedRows.flatMap((original) => {
      const { contactId } = original;
      if (duplicateContacts.has(contactId) && !clearedDuplicates.has(contactId)) return [original];
      const draft = contacts.get(contactId);
      return original === saved.get(contactId) && draft ? [draft] : [];
    });
    const newContacts = [...contacts.values()].filter(({ contactId }) => !saved.has(contactId));
    const populated = [...retained, ...newContacts].filter(
      (entry) => entry.terminalId || entry.insulatorId || entry.heatShrink,
    );
    return bootId || populated.length || groups.length
      ? { ...(bootId && { bootId }), contacts: populated, ...(groups.length && { groups }) }
      : null;
  };

  const readDraftTargets = (): readonly ConnectorEndTarget[] =>
    canEdit ? connectorEndTargets(draft, id, value()) : [];

  const duplicate = (contactId: string): boolean =>
    duplicateContacts.has(contactId) && !clearedDuplicates.has(contactId);

  const applyGrouping = (
    assignment: ConnectorEndProtection,
    sourceId: string,
    changedTargets: readonly ConnectorEndTarget[],
  ): void => {
    const inheritedLegacyShrink = unspecifiedShrink.has(sourceId);
    const memberIds = new Set(changedTargets.flatMap(({ contactIds }) => [...contactIds]));
    const rememberedWires = new Set(
      changedTargets.flatMap(({ contactId }) => historicalWires.get(contactId) ?? []),
    );
    for (const { contactId } of changedTargets) {
      historicalWires.delete(contactId);
      unspecifiedShrink.delete(contactId);
    }
    groups = assignment.groups ?? [];
    contacts.clear();
    for (const entry of assignment.contacts) {
      if (!contacts.has(entry.contactId)) contacts.set(entry.contactId, entry);
    }
    for (const target of readDraftTargets()) {
      if (!target.contactIds.some((contactId) => memberIds.has(contactId))) continue;
      const shrink = contacts.get(target.contactId)?.heatShrink;
      const wireIds = target.wires.map(({ id }) => id).filter((id) => rememberedWires.has(id));
      historicalWires.set(target.contactId, shrink?.mode === "wires" ? [...shrink.wireIds] : wireIds);
      if (shrink && !shrink.productId && inheritedLegacyShrink) unspecifiedShrink.add(target.contactId);
    }
  };

  const problem = (): string => {
    if (!stillCurrent()) return t("connectorEnd.stale");
    if (
      [...contacts.values()].some(
        ({ contactId, heatShrink }) =>
          heatShrink && !heatShrink.productId && !unspecifiedShrink.has(contactId),
      )
    ) {
      return t("connectorEnd.heatShrinkTypeRequired");
    }
    if (
      [...contacts.values()].some(
        ({ heatShrink }) => heatShrink?.mode === "wires" && !heatShrink.wireIds.length,
      )
    ) {
      return t("connectorEnd.wireSelectionRequired");
    }
    return canSetConnectorEndProtection(draft, id, value()) ? "" : t("connectorEnd.invalid");
  };
  let draftProblem = "";

  const result = await openDialog<ConnectorEndProtection | null | undefined>({
    title: t("connectorEnd.title"),
    width: 860,
    height: 720,
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => !draftProblem,
    confirmValue: value,
    cancelValue: () => undefined,
    fillBody: (body) => {
      const ownerDocument = body.ownerDocument;
      const form = ownerDocument.createElement("div");
      form.className = "connector-end";
      const boot = selectPart(
        ownerDocument,
        draft,
        "boot",
        t,
        versionLabel,
        boots,
        canEdit ? boots : [],
        bootId,
        node.endProtection?.bootId,
      );
      const bootPreview = ownerDocument.createElement("div");
      bootPreview.className = "connector-end__previews";
      const groupable = connectorEndCanGroup(draft, id);
      const groupList = ownerDocument.createElement("fieldset");
      groupList.className = "connector-end__groups";
      const groupLegend = ownerDocument.createElement("legend");
      groupLegend.textContent = t("connectorEnd.groupWires");
      groupList.append(groupLegend);
      const groupRows = ownerDocument.createElement("div");
      groupRows.className = "connector-end__group-rows";
      groupList.append(groupRows);
      const pinNote = ownerDocument.createElement("p");
      pinNote.className = "small connector-end__pin-note";
      pinNote.textContent = t("connectorEnd.pinGroup");
      pinNote.hidden = true;
      groupList.append(pinNote);

      type GroupRow = {
        contactId: string;
        emptyMemberId?: string;
        missingMemberId?: string;
        wire?: ConnectorEndWire;
        label: string;
        row: HTMLElement;
        select: HTMLButtonElement;
        check?: HTMLInputElement;
      };
      const rows: GroupRow[] = [];
      const localContacts = new Map(draft.contacts?.map(({ id, cavity }) => [id, cavity]));
      let projectedTargets = targets;
      const resolveTarget = (row: GroupRow | undefined): ConnectorEndTarget | undefined => {
        if (!row || row.missingMemberId !== undefined) return undefined;
        return projectedTargets.find((target) => {
          if (row.wire)
            return target.wires.some(({ id, side }) => id === row.wire?.id && side === row.wire.side);
          if (row.emptyMemberId !== undefined) return target.contactIds.includes(row.emptyMemberId);
          return target.contactId === row.contactId;
        });
      };
      let activeRow: GroupRow | undefined;
      let activeTarget: ConnectorEndTarget | undefined;
      const hasMissingMember = (contactId: string): boolean =>
        rows.some((row) => row.contactId === contactId && row.missingMemberId !== undefined);

      const updateGroupRows = (): void => {
        activeTarget = resolveTarget(activeRow);
        const activeId = activeTarget?.contactId;
        pinNote.hidden = groupable || !activeTarget || activeTarget.wires.length < 2;
        for (const row of rows) {
          const target = resolveTarget(row);
          const member = !!target && target.contactId === activeId;
          row.select.dataset.contactId = target?.contactId ?? row.contactId;
          row.select.setAttribute("aria-pressed", String(row === activeRow));
          row.row.classList.toggle("is-active", row === activeRow);
          if (!row.check) continue;
          row.check.checked = member;
          const canSplit =
            target?.explicit &&
            target.contactIds.length > 1 &&
            (row.emptyMemberId !== undefined ||
              target.wires.filter(({ contactId }) => contactId === row.wire?.contactId).length === 1);
          const canMerge = !!row.wire && !!activeTarget?.wires.length;
          row.check.disabled =
            !groupable ||
            !target?.contactId ||
            !activeTarget?.contactId ||
            duplicate(target.contactId) ||
            duplicate(activeTarget.contactId) ||
            hasMissingMember(target.contactId) ||
            hasMissingMember(activeTarget.contactId) ||
            (member ? !canSplit : !canMerge);
        }
      };

      const sameAssignment = (
        a: EndContactProtection | undefined,
        b: EndContactProtection | undefined,
      ): boolean =>
        a?.terminalId === b?.terminalId &&
        a?.insulatorId === b?.insulatorId &&
        a?.heatShrink?.mode === b?.heatShrink?.mode &&
        a?.heatShrink?.productId === b?.heatShrink?.productId;

      const changeMembership = async (row: GroupRow): Promise<void> => {
        const target = resolveTarget(row);
        const active = activeTarget;
        if (!row.check || !target || !active) return;
        const splitting = target.contactId === active.contactId;
        // Keep the current checkmarks while the confirmation modal is open.
        updateGroupRows();
        if (row.check.disabled) return;
        const needsConfirm =
          splitting || !sameAssignment(contacts.get(active.contactId), contacts.get(target.contactId));
        const empty = row.emptyMemberId !== undefined;
        if (
          needsConfirm &&
          !(await app.dialogs.confirm({
            title: t(
              splitting
                ? empty
                  ? "connectorEnd.splitEmptyTitle"
                  : "connectorEnd.splitTitle"
                : "connectorEnd.mergeTitle",
            ),
            body: splitting
              ? empty
                ? t("connectorEnd.splitEmptyBody", { contact: row.label })
                : t("connectorEnd.splitBody", { wire: row.label })
              : t("connectorEnd.mergeBody", { active: activeRow?.label ?? active.label, other: row.label }),
          }))
        )
          return;
        if (!stillCurrent()) {
          statusUpdate();
          form.dispatchEvent(new ownerDocument.defaultView!.Event("change", { bubbles: true }));
          return;
        }
        const before = structuredClone(readDraftTargets());
        const assignment = !splitting
          ? mergeConnectorEndGroups(draft, id, value(), active.contactId, target.contactId)
          : row.emptyMemberId !== undefined
            ? splitEmptyConnectorEndGroupMember(draft, id, value(), active.contactId, row.emptyMemberId)
            : row.wire && splitConnectorEndGroup(draft, id, value(), active.contactId, row.wire.id);
        if (!assignment) return;
        applyGrouping(assignment, active.contactId, splitting ? [active] : [active, target]);
        projectedTargets = readDraftTargets();
        groupChanges.push({ before, after: structuredClone(projectedTargets), activeId: active.contactId });
        // If the selected member was removed, keep editing the group it left.
        if (splitting && activeRow === row) {
          activeRow = rows.find((candidate) => resolveTarget(candidate)?.contactId === active.contactId);
        }
        updateGroupRows();
        drawContact();
        statusUpdate();
        form.dispatchEvent(new ownerDocument.defaultView!.Event("change", { bubbles: true }));
        void focusWhenReady(row.check.disabled ? row.select : row.check);
      };

      const addRow = (
        contactId: string,
        label: string,
        options: {
          wire?: ConnectorEndWire;
          missingMemberId?: string;
          emptyMemberId?: string;
          checkMember?: boolean;
        } = {},
      ): void => {
        const { wire, missingMemberId, emptyMemberId, checkMember } = options;
        const row = ownerDocument.createElement("div");
        row.className = "connector-end__group-row";
        const select = ownerDocument.createElement("button");
        select.type = "button";
        select.className = "connector-end__group-select";
        select.dataset.contactId = contactId;
        if (missingMemberId !== undefined) select.dataset.missingContactId = missingMemberId;
        if (emptyMemberId !== undefined) select.dataset.memberContactId = emptyMemberId;
        select.setAttribute("aria-pressed", "false");
        const name = ownerDocument.createElement("span");
        name.textContent = label;
        select.append(name);
        let check: HTMLInputElement | undefined;
        if (wire || checkMember) {
          check = ownerDocument.createElement("input");
          check.type = "checkbox";
          check.className = "connector-end__group-check";
          if (wire) {
            select.dataset.wireId = wire.id;
            select.dataset.side = wire.side;
            check.dataset.wireId = wire.id;
            check.dataset.side = wire.side;
          } else if (emptyMemberId !== undefined) check.dataset.memberContactId = emptyMemberId;
          check.setAttribute("aria-label", t("connectorEnd.groupMember", { wire: label }));
          row.append(check);
        }
        if (wire) {
          const details = ownerDocument.createElement("small");
          details.textContent = [wire.destination, wire.color, sizeForCell(wire.section, unit, undefined)]
            .filter(Boolean)
            .join(" · ");
          if (colorsOf(wire.color)) {
            const sample = swatch(wire.color, 22, 12, ownerDocument);
            sample.setAttribute("aria-hidden", "true");
            details.prepend(sample, " ");
          }
          if (details.textContent) select.append(details);
        } else if (emptyMemberId !== undefined) {
          const details = ownerDocument.createElement("small");
          details.textContent = t("connectorEnd.noWires");
          select.append(details);
        }
        const item: GroupRow = { contactId, missingMemberId, emptyMemberId, wire, label, row, select, check };
        rows.push(item);
        select.addEventListener("click", () => {
          activeRow = item;
          updateGroupRows();
          drawContact();
          statusUpdate();
        });
        check?.addEventListener("change", () => void changeMembership(item));
        row.append(select);
        groupRows.append(row);
      };

      for (const target of targets) {
        if (!target.wires.length && !target.contactIds.length)
          addRow(target.contactId, target.label || t("connectorEnd.bare"));
        for (const memberId of target.contactIds) {
          if (!target.wires.some(({ contactId }) => contactId === memberId)) {
            addRow(target.contactId, localContacts.get(memberId) || t("connectorEnd.bare"), {
              emptyMemberId: memberId,
              checkMember: target.explicit,
            });
          }
        }
        for (const wire of target.wires) {
          const cavity = localContacts.get(wire.contactId) ?? target.label;
          const label = [...new Set([cavity, wire.label].filter(Boolean))].join(" · ") || wire.id;
          addRow(target.contactId, label, { wire });
        }
      }
      // Old assignments can reference deleted contacts. Keep each stale member
      // visible as a repairable row, including a group with no surviving wires.
      const repairTargets = canEdit ? targets : connectorEndTargets(draft, id, value());
      for (const group of groups) {
        const live = repairTargets.find(({ contactId }) => contactId === group.id)?.contactIds ?? [];
        for (const memberId of group.contactIds) {
          if (!live.includes(memberId)) {
            addRow(group.id, t("connectorEnd.missingContact", { id: memberId }), {
              missingMemberId: memberId,
            });
          }
        }
      }
      for (const contactId of saved.keys()) {
        if (!rows.some((row) => row.contactId === contactId)) {
          addRow(contactId, t("connectorEnd.missingContact", { id: contactId || t("connectorEnd.bare") }));
        }
      }
      activeRow =
        rows.find(
          ({ wire }) => initial?.wireId && wire?.id === initial.wireId && wire.side === initial.side,
        ) ??
        rows.find(
          ({ emptyMemberId }) =>
            initial?.memberContactId !== undefined && emptyMemberId === initial.memberContactId,
        ) ??
        rows.find(({ contactId }) => contactId === initial?.contactId) ??
        rows[0];

      const contactFields = ownerDocument.createElement("div");
      const status = ownerDocument.createElement("p");
      status.className = "small connector-end__status";
      status.setAttribute("role", "status");
      const warning = ownerDocument.createElement("p");
      warning.className = "small connector-end__warning";
      warning.setAttribute("role", "status");
      const statusUpdate = (): void => {
        draftProblem = problem();
        status.textContent = draftProblem;
        const active =
          activeTarget && readDraftTargets().find(({ contactId }) => contactId === activeTarget?.contactId);
        const range = active && connectorEndRangeWarning(draft, active, true);
        warning.textContent = range
          ? t("connectorEnd.totalSectionWarning", {
              section: Number(range.area.toFixed(3)),
            })
          : "";
      };

      const wireList = (target: ConnectorEndTarget, entry: EndContactProtection): HTMLElement => {
        const fieldset = ownerDocument.createElement("fieldset");
        fieldset.className = "connector-end__wires";
        const legend = ownerDocument.createElement("legend");
        legend.textContent = t("connectorEnd.wires");
        fieldset.append(legend);
        const selected = new Set(entry.heatShrink?.mode === "wires" ? entry.heatShrink.wireIds : []);
        const prior = saved.get(entry.contactId)?.heatShrink;
        const wires = new Map(target.wires.map((wire) => [wire.id, wire]));
        const labels = new Map(
          target.wires.map((wire) => [
            wire.id,
            [wire.label, wire.destination, wire.color, sizeForCell(wire.section, unit, undefined)]
              .filter(Boolean)
              .join(" · "),
          ]),
        );
        const moved = new Set(
          projectedTargets
            .filter(({ contactId }) => contactId !== entry.contactId)
            .flatMap(({ wires }) => wires.map(({ id }) => id)),
        );
        const choices = new Set([
          ...wires.keys(),
          ...selected,
          ...(prior?.mode === "wires" ? prior.wireIds.filter((id) => !moved.has(id)) : []),
        ]);
        if (!choices.size) {
          const note = ownerDocument.createElement("p");
          note.className = "small";
          note.textContent = t("connectorEnd.noWires");
          fieldset.append(note);
        }
        for (const id of choices) {
          const row = ownerDocument.createElement("div");
          row.className = "connector-end__wire";
          const wire = wires.get(id);
          const label = labels.get(id);
          const shared = label && [...labels].some(([key, other]) => key !== id && other === label);
          const text = wire
            ? [label, !label || shared ? id : ""].filter(Boolean).join(" · ")
            : t("connectorEnd.missingWire", { id });
          const check = createCheckbox(text, selected.has(id), {}, ownerDocument);
          check.dataset.wireId = id;
          if (wire && colorsOf(wire.color)) {
            const sample = swatch(wire.color, 22, 12, ownerDocument);
            sample.setAttribute("aria-hidden", "true");
            check.prepend(sample, " ");
          }
          row.append(check);
          check.addEventListener("change", () => {
            if (check.checked) selected.add(id);
            else selected.delete(id);
            const wireIds = [...selected];
            const productId = entry.heatShrink?.productId;
            entry.heatShrink = { mode: "wires", wireIds, ...(productId && { productId }) };
            historicalWires.set(entry.contactId, wireIds);
            statusUpdate();
          });
          fieldset.append(row);
        }
        return fieldset;
      };

      const drawMissingMember = (item: GroupRow, memberId: string): void => {
        const remove = createButton(t("connectorEnd.removeMissingMember"), {}, ownerDocument);
        const removeMember = async (): Promise<void> => {
          const confirmed = await app.dialogs.confirm({
            title: t("connectorEnd.removeMissingTitle"),
            body: t("connectorEnd.removeMissingBody", { id: memberId }),
          });
          if (!confirmed) return;
          if (!stillCurrent()) {
            statusUpdate();
            form.dispatchEvent(new ownerDocument.defaultView!.Event("change", { bubbles: true }));
            return;
          }
          const before = structuredClone(readDraftTargets());
          const assignment = removeMissingConnectorEndGroupMember(
            draft,
            id,
            value(),
            item.contactId,
            memberId,
          );
          if (!assignment) return;
          const liveTarget = projectedTargets.find(({ contactId }) => contactId === item.contactId);
          if (!assignment.groups?.some(({ id }) => id === item.contactId)) {
            clearedDuplicates.add(item.contactId);
            historicalWires.delete(item.contactId);
            unspecifiedShrink.delete(item.contactId);
          }
          applyGrouping(assignment, item.contactId, liveTarget ? [liveTarget] : []);
          projectedTargets = readDraftTargets();
          groupChanges.push({ before, after: structuredClone(projectedTargets), activeId: item.contactId });
          rows.splice(rows.indexOf(item), 1);
          item.row.remove();
          if (!rows.length) groupList.remove();
          activeRow =
            rows.find((row) => resolveTarget(row)?.contactId === item.contactId) ??
            rows.find((row) => row.contactId === item.contactId) ??
            rows[0];
          updateGroupRows();
          drawContact();
          statusUpdate();
          form.dispatchEvent(new ownerDocument.defaultView!.Event("change", { bubbles: true }));
          void focusWhenReady(activeRow?.select ?? boot);
        };
        remove.addEventListener("click", () => void removeMember());
        contactFields.append(remove);
      };

      function drawContact(): void {
        contactFields.replaceChildren();
        if (!activeRow) return;
        if (activeRow.missingMemberId !== undefined) {
          drawMissingMember(activeRow, activeRow.missingMemberId);
          return;
        }
        const target = activeTarget;
        const contactId = target?.contactId ?? activeRow.contactId;
        const previous = saved.get(contactId);
        const conflicting = duplicate(contactId);
        if (!target || conflicting) {
          if (!previous) return;
          if (conflicting) {
            const note = ownerDocument.createElement("p");
            note.className = "small";
            note.textContent = t("connectorEnd.duplicateContact");
            contactFields.append(note);
          }
          const clear = createButton(
            t("connectorEnd.clearContact"),
            { disabled: !contacts.has(contactId) },
            ownerDocument,
          );
          clear.addEventListener("click", () => {
            contacts.delete(contactId);
            unspecifiedShrink.delete(contactId);
            historicalWires.delete(contactId);
            if (conflicting) clearedDuplicates.add(contactId);
            updateGroupRows();
            drawContact();
            void focusWhenReady(activeRow?.select ?? null);
            statusUpdate();
            contactFields.dispatchEvent(new ownerDocument.defaultView!.Event("change", { bubbles: true }));
          });
          contactFields.append(clear);
          return;
        }

        const entry = contacts.get(contactId) ?? { contactId };
        contacts.set(contactId, entry);
        const availableTerminals = connectorEndTerminalChoices(draft, id, contactId);
        const canCreateTerminal = connectorEndCanCreateTerminal(draft, id, contactId);
        const terminal = selectPart(
          ownerDocument,
          draft,
          "terminal",
          t,
          versionLabel,
          terminals,
          availableTerminals,
          entry.terminalId,
          previous?.terminalId,
        );
        const terminalWarning = ownerDocument.createElement("p");
        terminalWarning.className = "small";
        terminalWarning.setAttribute("role", "status");
        const drawTerminalWarning = (): void => {
          const terminalId = entry.terminalId;
          if (terminalId && !availableTerminals.some(({ id }) => id === terminalId)) {
            const part = terminals.find(({ id }) => id === terminalId);
            terminalWarning.textContent = t(part ? "connectorEnd.checkHousing" : "connectorEnd.checkPart", {
              name: nodeName,
              contact: target.label || t("connectorEnd.bare"),
              part: part?.partNumber || terminalId,
            });
          } else {
            terminalWarning.textContent =
              !availableTerminals.length && !canCreateTerminal ? t("connectorEnd.noCompatibleTerminal") : "";
          }
          terminalWarning.hidden = !terminalWarning.textContent;
        };
        const terminalPreview = ownerDocument.createElement("div");
        terminalPreview.className = "connector-end__previews";
        const insulatorField = ownerDocument.createElement("div");
        const shrink = createSelect(
          [
            { value: "", label: t("catalog.none") },
            { value: "terminal", label: t("connectorEnd.wholeTerminal") },
            { value: "wires", label: t("connectorEnd.selectedWires") },
          ],
          entry.heatShrink?.mode ?? "",
          {},
          ownerDocument,
        );
        const shrinkTypeField = ownerDocument.createElement("div");
        const list = ownerDocument.createElement("div");

        const drawInsulator = (): void => {
          const available = insulators.filter(
            ({ id }) =>
              entry.terminalId && connectorInsulatorMatchesTerminal(draft, id, entry.terminalId, true),
          );
          const insulating = selectPart(
            ownerDocument,
            draft,
            "insulator",
            t,
            versionLabel,
            insulators,
            available,
            entry.insulatorId,
            previous?.insulatorId,
          );
          const preview = ownerDocument.createElement("div");
          preview.className = "connector-end__previews";
          insulating.addEventListener("change", () => {
            const value = getSelectValue(insulating);
            if (value) entry.insulatorId = value;
            else delete entry.insulatorId;
            drawPreview(draft, t, preview, "insulator", entry.insulatorId);
            statusUpdate();
          });
          insulatorField.replaceChildren(selectField(insulating, t("connectorEnd.insulator")), preview);
          if (entry.terminalId && !available.length && !entry.insulatorId) {
            const note = ownerDocument.createElement("p");
            note.className = "small";
            note.textContent = t("connectorEnd.noCompatibleInsulator");
            insulatorField.append(note);
          }
          drawPreview(draft, t, preview, "insulator", entry.insulatorId);
        };

        const drawWires = (): void => {
          list.replaceChildren();
          if (entry.heatShrink?.mode === "wires") list.append(wireList(target, entry));
        };

        const drawShrinkType = (): void => {
          shrinkTypeField.replaceChildren();
          if (!entry.heatShrink) return;
          const legacy = unspecifiedShrink.has(contactId);
          const product = selectPart(
            ownerDocument,
            draft,
            "heat-shrink",
            t,
            versionLabel,
            heatShrinkTypes,
            heatShrinkTypes,
            entry.heatShrink.productId,
            entry.heatShrink.productId,
            {
              value: "",
              label: t(legacy ? "connectorEnd.heatShrinkUnspecified" : "catalog.choose"),
              disabled: !legacy,
            },
          );
          const preview = ownerDocument.createElement("div");
          preview.className = "connector-end__previews";
          product.addEventListener("change", () => {
            if (!entry.heatShrink) return;
            const productId = getSelectValue(product);
            if (productId) entry.heatShrink.productId = productId;
            else delete entry.heatShrink.productId;
            drawPreview(draft, t, preview, "heat-shrink", entry.heatShrink.productId);
            statusUpdate();
          });
          shrinkTypeField.append(selectField(product, t("connectorEnd.heatShrinkType")), preview);
          drawPreview(draft, t, preview, "heat-shrink", entry.heatShrink.productId);
        };

        terminal.addEventListener("change", () => {
          const value = getSelectValue(terminal);
          if (value) entry.terminalId = value;
          else delete entry.terminalId;
          drawTerminalWarning();
          drawPreview(draft, t, terminalPreview, "terminal", entry.terminalId);
          drawInsulator();
          statusUpdate();
        });
        shrink.addEventListener("change", () => {
          const mode = getSelectValue(shrink);
          const productId = entry.heatShrink?.productId;
          const product = productId ? { productId } : {};
          if (mode === "terminal") entry.heatShrink = { mode: "terminal", ...product };
          else if (mode === "wires")
            entry.heatShrink = { mode: "wires", wireIds: historicalWires.get(contactId) ?? [], ...product };
          else {
            delete entry.heatShrink;
            unspecifiedShrink.delete(contactId);
          }
          drawShrinkType();
          drawWires();
          statusUpdate();
        });
        contactFields.append(selectField(terminal, t("connectorEnd.terminal")), terminalWarning);
        if (canCreateTerminal) {
          const add = createButton(
            t("catalog.new"),
            { variant: "neutral", appearance: "outlined" },
            ownerDocument,
          );
          const addTerminal = async (): Promise<void> => {
            const component = await createUserComponent(app, draft, "terminations");
            if (!component || !stillCurrent()) return;
            createdComponents.push(component);
            terminals = connectorTerminalChoices(draft);
            entry.terminalId = component.id;
            drawContact();
            statusUpdate();
            void focusWhenReady(contactFields.querySelector("wa-select"));
            contactFields.dispatchEvent(new ownerDocument.defaultView!.Event("change", { bubbles: true }));
          };
          add.addEventListener("click", () => void addTerminal());
          contactFields.append(add);
        }
        contactFields.append(
          terminalPreview,
          insulatorField,
          selectField(shrink, t("connectorEnd.heatShrink")),
          shrinkTypeField,
          list,
        );
        drawTerminalWarning();
        drawPreview(draft, t, terminalPreview, "terminal", entry.terminalId);
        drawInsulator();
        drawShrinkType();
        drawWires();
      }

      boot.addEventListener("change", () => {
        bootId = getSelectValue(boot) || undefined;
        drawPreview(draft, t, bootPreview, "boot", bootId);
        statusUpdate();
      });
      const editor = ownerDocument.createElement("div");
      editor.className = "connector-end__editor";
      editor.append(selectField(boot, t("connectorEnd.boot")), bootPreview, contactFields);
      if (rows.length) form.append(groupList);
      form.append(editor, warning, status);
      body.append(form);
      drawPreview(draft, t, bootPreview, "boot", bootId);
      updateGroupRows();
      drawContact();
      statusUpdate();
      return activeRow?.select ?? boot;
    },
  });

  if (result === undefined) return;
  if (!stillCurrent()) {
    app.toast.error(t("connectorEnd.stale"));
    return;
  }
  if (
    store.edit((doc) => {
      if (createdComponents.length) (doc.components ??= []).push(...createdComponents);
      setConnectorEndProtection(doc, id, result, groupChanges);
      const target = findNode(doc, id);
      if (
        target?.kind === "connector" &&
        target.style !== "splice" &&
        !target.name.trim() &&
        activeConnectorEndProtection(doc, target).contacts.some((contact) => contact.terminal)
      ) {
        renameNode(doc, target, nextConnectorName(doc));
      }
    }, "connector-end-protection")
  )
    app.refreshProps();
}
