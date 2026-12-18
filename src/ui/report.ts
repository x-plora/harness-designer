import type { AppContext } from "@/app/context";
import { setColorExempt } from "@/core/exempt";
import { validateDoc } from "@/core/validate";
import type { Issue } from "@/core/types";
import { openColorPicker, swatch } from "./colorpicker";
import { createButton, createCheckbox, focusWhenReady } from "./form-controls";

function smallButton(label: string, onClick: () => void): ReturnType<typeof createButton> {
  const b = createButton(label, { appearance: "outlined", variant: "neutral" });
  b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    onClick();
  });
  return b;
}

/** Puts a colour on the list or takes it off, and checks the drawing again. */
function exempt(app: AppContext, color: string, on: boolean): void {
  app.store.edit((doc) => setColorExempt(doc, color, on), "exempt-colors");
  app.showReport(validateDoc(app.store.doc, app.t));
}

/** Keep the rule's settings available even when it reports nothing. */
function renderWireEndsOptions(app: AppContext, host: HTMLElement): void {
  const { t } = app;
  const box = document.createElement("div");
  box.className = "exempt";
  host.appendChild(box);

  const checkbox = createCheckbox(t("validate.wireEndsWarning"), app.store.doc.wireEndsWarning === true);
  checkbox.className = "exempt__toggle";
  checkbox.addEventListener("change", () => {
    const hadFocus = document.activeElement === checkbox;
    app.store.edit((doc) => {
      if (checkbox.checked) doc.wireEndsWarning = true;
      else delete doc.wireEndsWarning;
    }, "wire-ends-warning");
    app.showReport(validateDoc(app.store.doc, t));
    if (hadFocus) void focusWhenReady(host.querySelector<HTMLElement>(".exempt__toggle"));
  });
  box.appendChild(checkbox);

  if (!checkbox.checked) return;

  const title = document.createElement("div");
  title.className = "field__label";
  title.textContent = t("validate.exempt.title");
  const intro = document.createElement("p");
  intro.className = "small muted";
  intro.textContent = t("validate.exempt.intro");
  box.append(title, intro);

  const list = document.createElement("div");
  list.className = "stack";
  const colors = app.store.doc.exemptColors ?? [];
  if (!colors.length) {
    const none = document.createElement("span");
    none.className = "small muted";
    none.textContent = t("validate.exempt.none");
    list.append(none);
  }
  for (const color of colors) {
    const chip = createButton(`${color} ×`, { appearance: "outlined", variant: "neutral" });
    chip.className = "exempt__chip";
    const label = t("validate.exempt.remove", { color });
    chip.title = label;
    chip.setAttribute("aria-label", label);
    // WA's button focus lives in its shadow root, so label the actual button.
    void chip.updateComplete.then(() => {
      if (chip.isConnected) chip.button.setAttribute("aria-label", label);
    });
    const sample = swatch(color, 22, 11);
    sample.slot = "start";
    sample.setAttribute("aria-hidden", "true");
    chip.append(sample);
    chip.addEventListener("click", () => exempt(app, color, false));
    list.append(chip);
  }
  const add = smallButton(t("validate.exempt.add"), () =>
    openColorPicker({ anchor: add, value: "", onPick: (color) => color && exempt(app, color, true) }),
  );
  list.append(add);
  box.append(list);
}

/**
 * Check report in its floating panel. Every entry is clickable and brings the
 * offending element to the centre of the view.
 */
export function renderReport(app: AppContext, host: HTMLElement, precomputed?: Issue[]): void {
  const { t } = app;
  const issues = precomputed ?? validateDoc(app.store.doc, t);
  host.replaceChildren();

  // the title is already in the panel header, so only the outcome goes here
  if (!issues.length) {
    const ok = document.createElement("div");
    ok.className = "ok";
    ok.textContent = t("validate.ok");
    host.appendChild(ok);
    renderWireEndsOptions(app, host);
    return;
  }

  for (const issue of issues) {
    const row = document.createElement("div");
    row.className = "issue" + (issue.severity === "warning" ? " issue--warning" : "");
    // the message is the control that goes to the element, and the buttons sit
    // beside it and not inside, or a screen reader reads them as one
    const message = (issue.severity === "warning" ? "▲ " : "⚠ ") + issue.message;
    const target = issue.target;
    if (target) {
      const text = createButton(message, { appearance: "plain", variant: "neutral" });
      text.className = "issue__message";
      row.append(text);
      const go = (): void => {
        app.store.select(target);
        const box = app.renderer.entityBBox(target);
        if (box) app.renderer.centerOn(box);
        // selecting used to send the sidebar back to the properties; here the
        // list has to stay put so the next problem is one click away
        app.showReport(issues);
      };
      // the whole box takes the click, the buttons in it stop their own
      row.addEventListener("click", go);
    } else {
      const text = document.createElement("div");
      text.textContent = message;
      row.append(text);
    }
    const color = issue.rule === "wire-ends" ? issue.color : undefined;
    if (color) {
      const actions = document.createElement("div");
      actions.className = "stack";
      actions.append(smallButton(t("validate.exempt.this", { color }), () => exempt(app, color, true)));
      row.append(actions);
    }
    host.appendChild(row);
  }

  const footer = document.createElement("div");
  footer.className = "small";
  footer.textContent =
    issues.length === 1 ? t("validate.countOne") : t("validate.count", { n: issues.length });
  host.appendChild(footer);
  renderWireEndsOptions(app, host);
}
