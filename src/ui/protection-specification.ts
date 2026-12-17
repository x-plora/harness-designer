import type { AppContext } from "@/app/context";
import type { ProtectionSpecificationSettings } from "@/core/types";
import { exportProtectionSpecification } from "@/io/protection-specification";
import { openDialog } from "./dialogs";

function amountField(
  label: string,
  value: number | undefined,
): { field: HTMLLabelElement; input: HTMLInputElement } {
  const field = document.createElement("label");
  field.className = "field";
  const caption = document.createElement("span");
  caption.className = "field__label";
  caption.textContent = label;
  const input = document.createElement("input");
  input.type = "number";
  input.min = "0";
  input.step = "any";
  input.value = value === undefined ? "" : String(value);
  field.append(caption, input);
  return { field, input };
}

function readAmount(input: HTMLInputElement): number | undefined {
  if (input.validity.badInput) return NaN;
  return input.value === "" ? undefined : input.valueAsNumber;
}

function sameSettings(
  a: ProtectionSpecificationSettings | undefined,
  b: ProtectionSpecificationSettings,
): boolean {
  return a?.conduitAllowanceMm === b.conduitAllowanceMm && a?.tapeMetresPerMetre === b.tapeMetresPerMetre;
}

export async function openProtectionSpecification(app: AppContext): Promise<void> {
  const { t, store } = app;
  const opened = app.doc;
  const initial = { ...opened.protectionSpecification };
  const allowance = amountField(t("protectionSpec.conduitAllowance"), initial.conduitAllowanceMm);
  const tape = amountField(t("protectionSpec.tapeConsumption"), initial.tapeMetresPerMetre);

  const issues = (): { badAllowance: boolean; badTape: boolean } => {
    const conduit = readAmount(allowance.input);
    const rate = readAmount(tape.input);
    return {
      badAllowance: conduit !== undefined && (!Number.isFinite(conduit) || conduit < 0),
      badTape: rate !== undefined && (!Number.isFinite(rate) || rate <= 0),
    };
  };

  const settings = await openDialog<ProtectionSpecificationSettings | null>({
    title: t("protectionSpec.title"),
    confirmLabel: t("protectionSpec.export"),
    cancelLabel: t("dialog.cancel"),
    scrollBody: true,
    canConfirm: () => {
      const { badAllowance, badTape } = issues();
      return !badAllowance && !badTape;
    },
    confirmValue: () => {
      const conduitAllowanceMm = readAmount(allowance.input);
      const tapeMetresPerMetre = readAmount(tape.input);
      return {
        ...(conduitAllowanceMm !== undefined && { conduitAllowanceMm }),
        ...(tapeMetresPerMetre !== undefined && { tapeMetresPerMetre }),
      };
    },
    cancelValue: () => null,
    fillBody: (body) => {
      const description = document.createElement("p");
      description.id = `${body.id}-missing`;
      description.textContent = t("protectionSpec.missing");
      const error = document.createElement("p");
      error.id = `${body.id}-error`;
      error.className = "small";
      error.setAttribute("role", "status");
      const update = (): void => {
        const { badAllowance, badTape } = issues();
        allowance.input.setAttribute("aria-invalid", String(badAllowance));
        tape.input.setAttribute("aria-invalid", String(badTape));
        error.hidden = !badAllowance && !badTape;
        error.textContent = [
          badAllowance && t("protectionSpec.invalidAllowance"),
          badTape && t("protectionSpec.invalidTape"),
        ]
          .filter(Boolean)
          .join("\n");
      };
      for (const { input } of [allowance, tape]) {
        input.setAttribute("aria-describedby", `${description.id} ${error.id}`);
        input.addEventListener("input", update);
        input.addEventListener("change", update);
      }
      body.append(description, allowance.field, tape.field, error);
      update();
      return allowance.input;
    },
  });

  if (settings === null) return;
  if (app.doc !== opened || !sameSettings(opened.protectionSpecification, initial)) {
    app.toast.error(t("protectionSpec.stale"));
    return;
  }
  if (!sameSettings(initial, settings)) {
    store.edit((doc) => {
      if (settings.conduitAllowanceMm === undefined && settings.tapeMetresPerMetre === undefined) {
        delete doc.protectionSpecification;
      } else {
        doc.protectionSpecification = { ...settings };
      }
    }, "protection-specification");
    if (app.doc !== opened || !sameSettings(app.doc.protectionSpecification, settings)) {
      app.toast.error(t("protectionSpec.stale"));
      return;
    }
  }
  exportProtectionSpecification(app);
}
