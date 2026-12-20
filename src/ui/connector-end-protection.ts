import type { AppContext } from "@/app/context";
import { colorsOf } from "@/core/colors";
import { componentChoiceLabel, findComponentChoice } from "@/core/document-components";
import {
  activeConnectorEndProtection,
  canSetConnectorEndProtection,
  connectorEndCanAssignTerminal,
  connectorEndCanCreateTerminal,
  connectorEndTerminalChoices,
  connectorEndTargets,
  connectorTerminalChoices,
  connectorBootChoices,
  connectorHeatShrinkChoices,
  connectorInsulatorChoices,
  connectorInsulatorMatchesTerminal,
  setConnectorEndProtection,
} from "@/core/connector-end-protection";
import type { ConnectorEndTarget } from "@/core/connector-end-protection";
import { cell, findNode, nodeForTable, renameNode, tableColumns, tableForNode } from "@/core/doc";
import { nextConnectorName } from "@/core/connector-types";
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
  const field = document.createElement("div");
  field.className = "field";
  select.label = text;
  field.append(select);
  return field;
}

function selectPart(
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
  const options = new Set(allowed.map(({ id }) => id));
  if (value) options.add(value);
  if (saved) options.add(saved);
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
    });
  }
  return createSelect(choices, value ?? "");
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
    const figure = document.createElement("figure");
    const image = document.createElement("img");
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
    const figure = document.createElement("figure");
    const image = document.createElement("img");
    image.src = src;
    image.alt = t(key);
    const caption = document.createElement("figcaption");
    caption.textContent = t(key);
    caption.setAttribute("aria-hidden", "true");
    figure.append(image, caption);
    container.append(figure);
  }
}

/** Resolve a clicked cavity cell to its independent physical contact. */
export function connectorEndTargetForRow(doc: HarnessDoc, table: Table, row: number): string | undefined {
  const node = nodeForTable(doc, table);
  if (!node || row < 0 || !table.rows[row]) return undefined;
  const label = cell(table.rows[row], tableColumns(table).cavity);
  return connectorEndTargets(doc, node.id).find((target) => target.label === label)?.contactId;
}

export async function openConnectorEndProtection(
  app: AppContext,
  id: string,
  opened: HarnessDoc,
  initialContactId?: string,
): Promise<void> {
  const { t, store } = app;
  const node = findNode(opened, id);
  const canEdit = node?.kind === "connector" && node.style !== "splice";
  if (app.doc !== opened || !node || (!canEdit && !node.endProtection)) {
    app.toast.error(t("connectorEnd.stale"));
    return;
  }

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
  const byId = new Map(targets.map((target) => [target.contactId, target]));
  const contactIds = new Set([...byId.keys(), ...contacts.keys()]);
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
    return bootId || populated.length ? { ...(bootId && { bootId }), contacts: populated } : null;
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
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => !draftProblem,
    confirmValue: value,
    cancelValue: () => undefined,
    fillBody: (body) => {
      const form = document.createElement("div");
      form.className = "connector-end";
      const boot = selectPart(
        draft,
        "boot",
        t,
        versionLabel,
        boots,
        canEdit ? boots : [],
        bootId,
        node.endProtection?.bootId,
      );
      const bootPreview = document.createElement("div");
      bootPreview.className = "connector-end__previews";
      const contactSelect = createSelect(
        [...contactIds].map((contactId) => {
          const target = byId.get(contactId);
          const label = target
            ? target.label || t("connectorEnd.bare")
            : t("connectorEnd.missingContact", { id: contactId || t("connectorEnd.bare") });
          return { value: contactId, label };
        }),
        initialContactId !== undefined && contactIds.has(initialContactId) ? initialContactId : undefined,
      );
      const contactFields = document.createElement("div");
      const status = document.createElement("p");
      status.className = "small connector-end__status";
      status.setAttribute("role", "status");
      const statusUpdate = (): void => {
        draftProblem = problem();
        status.textContent = draftProblem;
      };

      const wireList = (target: ConnectorEndTarget, entry: EndContactProtection): HTMLElement => {
        const fieldset = document.createElement("fieldset");
        fieldset.className = "connector-end__wires";
        const legend = document.createElement("legend");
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
        const choices = new Set([...wires.keys(), ...(prior?.mode === "wires" ? prior.wireIds : [])]);
        if (!choices.size) {
          const note = document.createElement("p");
          note.className = "small";
          note.textContent = t("connectorEnd.noWires");
          fieldset.append(note);
        }
        for (const id of choices) {
          const row = document.createElement("div");
          row.className = "connector-end__wire";
          const wire = wires.get(id);
          const label = labels.get(id);
          const shared = label && [...labels].some(([key, other]) => key !== id && other === label);
          const text = wire
            ? [label, !label || shared ? id : ""].filter(Boolean).join(" · ")
            : t("connectorEnd.missingWire", { id });
          const check = createCheckbox(text, selected.has(id));
          check.dataset.wireId = id;
          if (wire && colorsOf(wire.color)) {
            const sample = swatch(wire.color, 22, 12);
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

      function drawContact(): void {
        contactFields.replaceChildren();
        const contactId = getSelectValue(contactSelect);
        const target = byId.get(contactId);
        const previous = saved.get(contactId);
        const duplicate = duplicateContacts.has(contactId) && !clearedDuplicates.has(contactId);
        if (!target || duplicate) {
          if (!previous) return;
          if (duplicate) {
            const note = document.createElement("p");
            note.className = "small";
            note.textContent = t("connectorEnd.duplicateContact");
            contactFields.append(note);
          }
          const clear = createButton(t("connectorEnd.clearContact"), { disabled: !contacts.has(contactId) });
          clear.addEventListener("click", () => {
            contacts.delete(contactId);
            unspecifiedShrink.delete(contactId);
            historicalWires.delete(contactId);
            if (duplicate) clearedDuplicates.add(contactId);
            drawContact();
            void focusWhenReady(contactSelect);
            statusUpdate();
            contactFields.dispatchEvent(new Event("change", { bubbles: true }));
          });
          contactFields.append(clear);
          return;
        }

        const entry = contacts.get(contactId) ?? { contactId };
        contacts.set(contactId, entry);
        const terminal = selectPart(
          draft,
          "terminal",
          t,
          versionLabel,
          terminals,
          canEdit ? connectorEndTerminalChoices(draft, id) : [],
          entry.terminalId,
          previous?.terminalId,
        );
        const terminalPreview = document.createElement("div");
        terminalPreview.className = "connector-end__previews";
        const insulatorField = document.createElement("div");
        const shrink = createSelect(
          [
            { value: "", label: t("catalog.none") },
            { value: "terminal", label: t("connectorEnd.wholeTerminal") },
            { value: "wires", label: t("connectorEnd.selectedWires") },
          ],
          entry.heatShrink?.mode ?? "",
        );
        const shrinkTypeField = document.createElement("div");
        const list = document.createElement("div");

        const drawInsulator = (): void => {
          const available = insulators.filter(
            ({ id }) =>
              entry.terminalId && connectorInsulatorMatchesTerminal(draft, id, entry.terminalId, true),
          );
          const insulating = selectPart(
            draft,
            "insulator",
            t,
            versionLabel,
            insulators,
            available,
            entry.insulatorId,
            previous?.insulatorId,
          );
          const preview = document.createElement("div");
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
            const note = document.createElement("p");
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
          const preview = document.createElement("div");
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
        contactFields.append(selectField(terminal, t("connectorEnd.terminal")));
        if (canEdit && connectorEndCanCreateTerminal(draft, id)) {
          const add = createButton(t("catalog.new"), { variant: "neutral", appearance: "outlined" });
          const addTerminal = async (): Promise<void> => {
            const component = await createUserComponent(app, draft, "terminations");
            if (!component || !stillCurrent()) return;
            createdComponents.push(component);
            terminals = connectorTerminalChoices(draft);
            entry.terminalId = component.id;
            drawContact();
            statusUpdate();
            void focusWhenReady(contactFields.querySelector("wa-select"));
            contactFields.dispatchEvent(new Event("change", { bubbles: true }));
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
      contactSelect.addEventListener("change", () => {
        drawContact();
        statusUpdate();
      });
      form.append(selectField(boot, t("connectorEnd.boot")), bootPreview);
      if (contactIds.size) form.append(selectField(contactSelect, t("connectorEnd.contact")), contactFields);
      form.append(status);
      body.append(form);
      drawPreview(draft, t, bootPreview, "boot", bootId);
      if (contactIds.size) drawContact();
      statusUpdate();
      return boot;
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
      setConnectorEndProtection(doc, id, result);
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
