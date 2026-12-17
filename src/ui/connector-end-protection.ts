import type { AppContext } from "@/app/context";
import { colorsOf } from "@/core/colors";
import {
  canSetConnectorEndProtection,
  connectorEndCanAssignTerminal,
  connectorEndTargets,
  END_BOOT_CATALOGUE,
  END_INSULATOR_CATALOGUE,
  END_TERMINAL_CATALOGUE,
  setConnectorEndProtection,
} from "@/core/connector-end-protection";
import type { ConnectorEndTarget } from "@/core/connector-end-protection";
import { findNode, tableForNode } from "@/core/doc";
import type { ConnectorEndProtection, EndContactProtection, HarnessDoc } from "@/core/types";
import { sizeForCell, wireUnitOf } from "@/core/wiresize";
import type { Translate } from "@/i18n";
import { connectorEndProtectionPreview } from "@/render/connector-end-protection";
import { swatch } from "./colorpicker";
import { openDialog } from "./dialogs";

type Part = { id: string; partNumber: string };

function selectField(select: HTMLSelectElement, text: string): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "field";
  const caption = document.createElement("span");
  caption.className = "field__label";
  caption.textContent = text;
  label.append(caption, select);
  select.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.stopPropagation();
  });
  return label;
}

function selectPart(
  t: Translate,
  catalogue: readonly Part[],
  allowed: readonly Part[],
  value: string | undefined,
  saved: string | undefined,
): HTMLSelectElement {
  const select = document.createElement("select");
  select.add(new Option(t("catalog.none"), ""));
  const options = new Set(allowed.map(({ id }) => id));
  if (value) options.add(value);
  if (saved) options.add(saved);
  for (const id of options) {
    const part = catalogue.find((item) => item.id === id);
    const name = part?.partNumber || (part ? id : t("connectorEnd.unknown", { id }));
    select.add(new Option(name, id));
  }
  select.value = value ?? "";
  return select;
}

function drawPreview(t: Translate, container: HTMLElement, id?: string): void {
  container.replaceChildren();
  const images = id && connectorEndProtectionPreview(id);
  if (!images) return;
  const opening = id === "5903-3724242-01" || END_INSULATOR_CATALOGUE.some((part) => part.id === id);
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

export async function openConnectorEndProtection(
  app: AppContext,
  id: string,
  opened: HarnessDoc,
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
  const historicalWires = new Map<string, string[]>();
  for (const [contactId, entry] of contacts) {
    if (entry.heatShrink?.mode === "wires") historicalWires.set(contactId, [...entry.heatShrink.wireIds]);
  }
  const terminalAllowed = canEdit && connectorEndCanAssignTerminal(opened, id);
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
        ({ heatShrink }) => heatShrink?.mode === "wires" && !heatShrink.wireIds.length,
      )
    ) {
      return t("connectorEnd.wireSelectionRequired");
    }
    return canSetConnectorEndProtection(opened, id, value()) ? "" : t("connectorEnd.invalid");
  };
  let draftProblem = "";

  const result = await openDialog<ConnectorEndProtection | null | undefined>({
    title: t("connectorEnd.title"),
    scrollBody: true,
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => !draftProblem,
    confirmValue: value,
    cancelValue: () => undefined,
    fillBody: (body) => {
      const form = document.createElement("div");
      form.className = "connector-end";
      const boot = selectPart(
        t,
        END_BOOT_CATALOGUE,
        canEdit ? END_BOOT_CATALOGUE : [],
        bootId,
        node.endProtection?.bootId,
      );
      const bootPreview = document.createElement("div");
      bootPreview.className = "connector-end__previews";
      const contactSelect = document.createElement("select");
      for (const contactId of contactIds) {
        const target = byId.get(contactId);
        const label = target
          ? target.label || t("connectorEnd.bare")
          : t("connectorEnd.missingContact", { id: contactId || t("connectorEnd.bare") });
        contactSelect.add(new Option(label, contactId));
      }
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
          const row = document.createElement("label");
          row.className = "connector-end__wire";
          const check = document.createElement("input");
          check.type = "checkbox";
          check.dataset.wireId = id;
          check.checked = selected.has(id);
          const wire = wires.get(id);
          const text = document.createElement("span");
          const label = labels.get(id);
          const shared = label && [...labels].some(([key, other]) => key !== id && other === label);
          text.textContent = wire
            ? [label, !label || shared ? id : ""].filter(Boolean).join(" · ")
            : t("connectorEnd.missingWire", { id });
          row.append(check);
          if (wire && colorsOf(wire.color)) {
            const sample = swatch(wire.color, 22, 12);
            sample.setAttribute("aria-hidden", "true");
            row.append(sample);
          }
          row.append(text);
          check.addEventListener("change", () => {
            if (check.checked) selected.add(id);
            else selected.delete(id);
            const wireIds = [...selected];
            entry.heatShrink = { mode: "wires", wireIds };
            historicalWires.set(entry.contactId, wireIds);
            statusUpdate();
          });
          fieldset.append(row);
        }
        return fieldset;
      };

      function drawContact(): void {
        contactFields.replaceChildren();
        const contactId = contactSelect.value;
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
          const clear = document.createElement("button");
          clear.type = "button";
          clear.className = "btn btn--small";
          clear.textContent = t("connectorEnd.clearContact");
          clear.disabled = !contacts.has(contactId);
          clear.addEventListener("click", () => {
            contacts.delete(contactId);
            historicalWires.delete(contactId);
            if (duplicate) clearedDuplicates.add(contactId);
            drawContact();
            contactSelect.focus();
            statusUpdate();
            contactFields.dispatchEvent(new Event("change", { bubbles: true }));
          });
          contactFields.append(clear);
          return;
        }

        const entry = contacts.get(contactId) ?? { contactId };
        contacts.set(contactId, entry);
        const terminal = selectPart(
          t,
          END_TERMINAL_CATALOGUE,
          terminalAllowed ? END_TERMINAL_CATALOGUE : [],
          entry.terminalId,
          previous?.terminalId,
        );
        const terminalPreview = document.createElement("div");
        terminalPreview.className = "connector-end__previews";
        const insulatorField = document.createElement("div");
        const shrink = document.createElement("select");
        shrink.add(new Option(t("catalog.none"), ""));
        shrink.add(new Option(t("connectorEnd.wholeTerminal"), "terminal"));
        shrink.add(new Option(t("connectorEnd.selectedWires"), "wires"));
        shrink.value = entry.heatShrink?.mode ?? "";
        const list = document.createElement("div");

        const drawInsulator = (): void => {
          const available = END_INSULATOR_CATALOGUE.filter(
            ({ terminalId }) => terminalId === entry.terminalId,
          );
          const insulating = selectPart(
            t,
            END_INSULATOR_CATALOGUE,
            available,
            entry.insulatorId,
            previous?.insulatorId,
          );
          const preview = document.createElement("div");
          preview.className = "connector-end__previews";
          insulating.addEventListener("change", () => {
            if (insulating.value) entry.insulatorId = insulating.value;
            else delete entry.insulatorId;
            drawPreview(t, preview, entry.insulatorId);
            statusUpdate();
          });
          insulatorField.replaceChildren(selectField(insulating, t("connectorEnd.insulator")), preview);
          if (entry.terminalId && !available.length && !entry.insulatorId) {
            const note = document.createElement("p");
            note.className = "small";
            note.textContent = t("connectorEnd.noCompatibleInsulator");
            insulatorField.append(note);
          }
          drawPreview(t, preview, entry.insulatorId);
        };

        const drawWires = (): void => {
          list.replaceChildren();
          if (entry.heatShrink?.mode === "wires") list.append(wireList(target, entry));
        };

        terminal.addEventListener("change", () => {
          if (terminal.value) entry.terminalId = terminal.value;
          else delete entry.terminalId;
          drawPreview(t, terminalPreview, entry.terminalId);
          drawInsulator();
          statusUpdate();
        });
        shrink.addEventListener("change", () => {
          if (shrink.value === "terminal") entry.heatShrink = { mode: "terminal" };
          else if (shrink.value === "wires")
            entry.heatShrink = { mode: "wires", wireIds: historicalWires.get(contactId) ?? [] };
          else delete entry.heatShrink;
          drawWires();
          statusUpdate();
        });
        contactFields.append(selectField(terminal, t("connectorEnd.terminal")));
        if (!terminalAllowed) {
          const note = document.createElement("p");
          note.className = "small";
          note.textContent = t("connectorEnd.housedTerminal");
          contactFields.append(note);
        }
        contactFields.append(
          terminalPreview,
          insulatorField,
          selectField(shrink, t("connectorEnd.heatShrink")),
          list,
        );
        drawPreview(t, terminalPreview, entry.terminalId);
        drawInsulator();
        drawWires();
      }

      boot.addEventListener("change", () => {
        bootId = boot.value || undefined;
        drawPreview(t, bootPreview, bootId);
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
      drawPreview(t, bootPreview, bootId);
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
  if (store.edit((doc) => void setConnectorEndProtection(doc, id, result), "connector-end-protection"))
    app.refreshProps();
}
