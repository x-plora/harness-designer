import type { AppContext } from "@/app/context";
import type { ProtectionSpecificationSettings } from "@/core/types";
import { exportProtectionSpecification } from "@/io/protection-specification";
import { openDialog } from "./dialogs";
import { createInput, optionalNumberValue } from "./form-controls";

function amountField(ownerDocument: Document, label: string, value: number | undefined) {
  const input = createInput(
    {
      label,
      type: "number",
      min: 0,
      step: "any",
      value: value === undefined ? "" : String(value),
    },
    ownerDocument,
  );
  input.className = "field";
  return input;
}

function sameSettings(
  a: ProtectionSpecificationSettings | undefined,
  b: ProtectionSpecificationSettings,
): boolean {
  return a?.conduitAllowanceMm === b.conduitAllowanceMm && a?.tapeMetresPerMetre === b.tapeMetresPerMetre;
}

export async function openProtectionSpecification(app: AppContext): Promise<void> {
  const { t, store } = app;
  if (store.readOnly) {
    exportProtectionSpecification(app);
    return;
  }
  const opened = app.doc;
  const initial = { ...opened.protectionSpecification };
  let allowance: ReturnType<typeof amountField>;
  let tape: ReturnType<typeof amountField>;

  const issues = (): { badAllowance: boolean; badTape: boolean } => {
    const conduit = optionalNumberValue(allowance);
    const rate = optionalNumberValue(tape);
    return {
      badAllowance: conduit !== undefined && (!Number.isFinite(conduit) || conduit < 0),
      badTape: rate !== undefined && (!Number.isFinite(rate) || rate <= 0),
    };
  };

  const settings = await openDialog<ProtectionSpecificationSettings | null>({
    title: t("protectionSpec.title"),
    confirmLabel: t("protectionSpec.export"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => {
      const { badAllowance, badTape } = issues();
      return !badAllowance && !badTape;
    },
    confirmValue: () => {
      const conduitAllowanceMm = optionalNumberValue(allowance);
      const tapeMetresPerMetre = optionalNumberValue(tape);
      return {
        ...(conduitAllowanceMm !== undefined && { conduitAllowanceMm }),
        ...(tapeMetresPerMetre !== undefined && { tapeMetresPerMetre }),
      };
    },
    cancelValue: () => null,
    fillBody: (body) => {
      const doc = body.ownerDocument;
      allowance = amountField(doc, t("protectionSpec.conduitAllowance"), initial.conduitAllowanceMm);
      tape = amountField(doc, t("protectionSpec.tapeConsumption"), initial.tapeMetresPerMetre);
      const description = doc.createElement("p");
      description.id = `${body.id}-missing`;
      description.textContent = t("protectionSpec.missing");
      const error = doc.createElement("p");
      error.id = `${body.id}-error`;
      error.className = "small";
      error.setAttribute("role", "status");
      const update = (): void => {
        const { badAllowance, badTape } = issues();
        for (const [input, invalid] of [
          [allowance, badAllowance],
          [tape, badTape],
        ] as const) {
          input.setAttribute("aria-invalid", String(invalid));
          input.input?.setAttribute("aria-invalid", String(invalid));
        }
        error.hidden = !badAllowance && !badTape;
        error.textContent = [
          badAllowance && t("protectionSpec.invalidAllowance"),
          badTape && t("protectionSpec.invalidTape"),
        ]
          .filter(Boolean)
          .join("\n");
      };
      for (const input of [allowance, tape]) {
        input.setAttribute("aria-describedby", `${description.id} ${error.id}`);
        input.addEventListener("input", update);
        input.addEventListener("change", update);
        void input.updateComplete.then(() => {
          if (!input.isConnected) return;
          // IDREF attributes on the host do not reach the input's shadow root.
          if ("ariaDescribedByElements" in input.input)
            input.input.ariaDescribedByElements = [description, error];
          update();
        });
      }
      body.append(description, allowance, tape, error);
      update();
      return allowance;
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
