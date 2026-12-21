import type { AppContext } from "@/app/context";
import { equipmentActualLengthMm, equipmentForWire } from "@/core/equipment";
import { parseLengthMm } from "@/core/length";
import { automaticRouteSteps, routeWires, validateManualRoute } from "@/core/routing";
import type { HarnessDoc, PhysicalWire, RouteStep, Segment } from "@/core/types";
import { approveWireCut, getWireCut } from "@/core/wire-cut";
import {
  createButton,
  createInput,
  createSelect,
  focusWhenReady,
  getSelectValue,
  optionalNumberValue,
  textValue,
} from "./form-controls";
import type { SelectChoice } from "./form-controls";
import { isHTMLElement } from "./focus";
import { closePanel, openPanel } from "./panel";

const PANEL = "wire-routing";
const SOURCES = ["unconfirmed", "measured", "estimated"] as const;
const SETTINGS = ["startMm", "endMm", "extraMm", "roundUpMm"] as const;
type Setting = (typeof SETTINGS)[number];

let active: { app: AppContext; wireId: string; show(): void } | undefined;

export function openWireRouting(app: AppContext, wireId: string): void {
  if (!app.doc.wires?.some(({ id }) => id === wireId)) return;
  if (active?.app !== app || active.wireId !== wireId) {
    closePanel(PANEL);
    active = createRoutingPanel(app, wireId);
  }
  active.show();
}

function createRoutingPanel(app: AppContext, wireId: string): NonNullable<typeof active> {
  let mounted: ReturnType<typeof createRoutingContent> | undefined;
  const stopLoad = app.store.on("load", () => closePanel(PANEL));
  return {
    app,
    wireId,
    show: () => {
      openPanel({
        id: PANEL,
        title: () => app.t("wire.route.title"),
        width: 580,
        render: (host) => {
          mounted ??= createRoutingContent(app, wireId, host.ownerDocument);
          mounted.mount(host);
        },
        refresh: () => mounted?.refresh(),
        onOpen: () => mounted?.activate(),
        onClose: () => {
          mounted?.dispose();
          stopLoad();
          active = undefined;
        },
      });
    },
  };
}

function createRoutingContent(app: AppContext, wireId: string, document: Document) {
  const { store, t } = app;
  const wireIn = (doc: HarnessDoc): PhysicalWire | undefined => doc.wires?.find(({ id }) => id === wireId);
  const content = document.createElement("div");
  content.className = "wire-routing";
  const measurementEdits = new Map<string, { length: string; source: string }>();
  const allowanceEdits = new Set<Setting>();
  let allowanceForm: ReturnType<typeof createCutSettings> | undefined;
  let approvalButton: ReturnType<typeof createButton> | undefined;
  let draft: { steps: RouteStep[] | undefined } | undefined;

  function button(key: string, action?: () => void): ReturnType<typeof createButton> {
    const control = createButton(t(key), { type: action ? "button" : "submit" }, document);
    control.dataset["routeControl"] = key;
    if (action) control.addEventListener("click", action);
    return control;
  }

  function field<T extends ReturnType<typeof createInput> | ReturnType<typeof createSelect>>(
    key: string,
    control: T,
    label = t(key),
    focusKey = key,
  ): T {
    control.label = label;
    control.classList.add("field");
    control.dataset["routeControl"] = focusKey;
    return control;
  }

  function description(key: string, value: string): HTMLDivElement {
    const line = document.createElement("div");
    const heading = document.createElement("strong");
    heading.textContent = t(key);
    line.append(heading, document.createTextNode(` · ${value}`));
    return line;
  }

  function lengthText(mm: number | null | undefined): string {
    if (mm == null) return t("wire.route.status.unknown");
    return `${mm} ${t("wire.cut.unit")}`;
  }

  function routePanel(wire: PhysicalWire, automatic: RouteStep[] | null): HTMLElement {
    const block = document.createElement("section");
    const manual = draft ? draft.steps : wire.manualRoute;
    const mode = createSelect(
      [
        { value: "automatic", label: t("wire.route.auto") },
        { value: "manual", label: t("wire.route.manual") },
      ],
      manual ? "manual" : "automatic",
      {},
      document,
    );
    mode.addEventListener("change", () => {
      draft = {
        steps: getSelectValue(mode) === "manual" ? [...(wire.manualRoute ?? automatic ?? [])] : undefined,
      };
      render();
    });
    block.append(field("wire.route.mode", mode));
    if (wire.sourceRoute) block.append(description("wire.route.source", wire.sourceRoute));

    const names = new Map(app.doc.nodes.map((node) => [node.id, node.name || node.id]));
    const segments = new Map(app.doc.segments.map((segment) => [segment.id, segment]));
    const name = (id: string): string => names.get(id) ?? id;
    const mark = (segment: Segment, direction: RouteStep["direction"] = "forward"): string => {
      const { a, b, id } = segment;
      return direction === "forward" ? `${name(a)} → ${name(b)} (${id})` : `${name(b)} → ${name(a)} (${id})`;
    };
    const ordered = document.createElement("ol");
    ordered.setAttribute("aria-label", t("wire.route.steps"));
    const steps = manual ?? automatic ?? [];
    for (const step of steps) {
      const item = document.createElement("li");
      const segment = segments.get(step.segmentId);
      item.textContent = segment ? mark(segment, step.direction) : step.segmentId;
      ordered.append(item);
    }
    if (steps.length) block.append(ordered);

    const validation = manual ? validateManualRoute(app.doc, wire, manual) : undefined;
    if (validation?.error) {
      const note = document.createElement("p");
      note.className = "small";
      note.setAttribute("role", "status");
      note.textContent = t(`wire.route.error.${validation.error}`);
      block.append(note);
    }
    if (manual) {
      const contact = app.doc.contacts?.find(({ id }) => id === wire.from);
      const start = contact?.nodeId;
      const last = manual.at(-1);
      const lastSegment = last ? segments.get(last.segmentId) : undefined;
      const at = last ? (last.direction === "forward" ? lastSegment?.b : lastSegment?.a) : start;
      const choices: SelectChoice[] = [{ value: "", label: "" }];
      for (const segment of app.doc.segments) {
        if (segment.a === at) choices.push({ value: segment.id, label: mark(segment) });
        if (segment.b === at) choices.push({ value: segment.id, label: mark(segment, "reverse") });
      }
      const adjacent = createSelect(choices, "", { disabled: choices.length === 1 }, document);
      const append = button("wire.route.addStep", () => {
        const segment = segments.get(getSelectValue(adjacent));
        if (!segment || (segment.a !== at && segment.b !== at)) return;
        const direction = segment.a === at ? "forward" : "reverse";
        draft = { steps: [...manual, { segmentId: segment.id, direction }] };
        render("wire.route.addStep:select");
      });
      append.disabled = true;
      adjacent.addEventListener("change", () => (append.disabled = !getSelectValue(adjacent)));
      const remove = button("wire.route.removeStep", () => {
        draft = { steps: manual.slice(0, -1) };
        render();
      });
      const clear = button("wire.route.clear", () => {
        draft = { steps: [] };
        render();
      });
      remove.disabled = clear.disabled = !manual.length;
      const actions = document.createElement("div");
      actions.className = "stack";
      actions.append(append, remove, clear);
      block.append(
        field("wire.route.addStep", adjacent, t("wire.route.addStep"), "wire.route.addStep:select"),
        actions,
      );
    }
    const save = button("wire.route.saveRoute", () => {
      const next = draft?.steps;
      draft = undefined;
      const changed = store.edit((doc) => {
        const current = wireIn(doc);
        if (!current) return;
        if (next) current.manualRoute = next.map((step) => ({ ...step }));
        else delete current.manualRoute;
      }, "wire-route");
      if (!changed) render();
    });
    save.disabled = !draft || !!validation?.error;
    block.append(save);
    return block;
  }

  function measurements(ids: readonly string[]): HTMLFormElement | undefined {
    const segments = new Map(app.doc.segments.map((segment) => [segment.id, segment]));
    const fields = ids.flatMap((id) => {
      const segment = segments.get(id);
      if (!segment) return [];
      const edit = measurementEdits.get(id);
      const length = createInput({ value: edit?.length ?? segment.len }, document);
      const source = createSelect(
        SOURCES.map((value) => ({ value, label: t(`wire.route.${value}`) })),
        edit?.source ?? segment.lengthSource ?? "unconfirmed",
        {},
        document,
      );
      const onEdit = (): void => {
        measurementEdits.set(id, { length: textValue(length), source: getSelectValue(source) });
        if (approvalButton) approvalButton.disabled = true;
      };
      length.addEventListener("input", onEdit);
      source.addEventListener("change", onEdit);
      return [{ id, length, source }];
    });
    if (!fields.length) return undefined;
    const form = document.createElement("form");
    for (const { id, length, source } of fields) {
      const row = document.createElement("div");
      row.className = "wire-routing__fields";
      row.append(
        field("wire.route.length", length, `${t("wire.route.length")} · ${id}`, `wire.route.length:${id}`),
        field(
          "wire.route.lengthSource",
          source,
          `${t("wire.route.lengthSource")} · ${id}`,
          `wire.route.lengthSource:${id}`,
        ),
      );
      form.append(row);
    }
    form.append(button("wire.route.saveMeasurements"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      for (const { id } of fields) measurementEdits.delete(id);
      const changed = store.edit((doc) => {
        const byId = new Map(doc.segments.map((segment) => [segment.id, segment]));
        for (const { id, length, source } of fields) {
          const current = byId.get(id);
          if (!current) continue;
          current.len = textValue(length);
          const mm = parseLengthMm(current.len);
          const selectedSource = getSelectValue(source);
          if (
            mm !== null &&
            Number.isFinite(mm) &&
            (selectedSource === "measured" || selectedSource === "estimated")
          ) {
            current.lengthSource = selectedSource;
          } else {
            delete current.lengthSource;
          }
        }
      }, "wire-measurements");
      if (!changed) render();
    });
    return form;
  }

  function createCutSettings() {
    const form = document.createElement("form");
    const row = document.createElement("div");
    row.className = "wire-routing__fields";
    const controls = new Map<Setting, ReturnType<typeof createInput>>();
    for (const key of SETTINGS) {
      const input = createInput(
        { type: "number", min: 0, step: "any", required: key !== "roundUpMm" },
        document,
      );
      input.addEventListener("input", () => {
        allowanceEdits.add(key);
        if (approvalButton) approvalButton.disabled = true;
      });
      controls.set(key, input);
      row.append(field(`wire.route.${key}`, input));
    }
    const save = button("wire.route.saveCut");
    form.append(row, save);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const startMm = optionalNumberValue(controls.get("startMm")!) ?? Number.NaN;
      const endMm = optionalNumberValue(controls.get("endMm")!) ?? Number.NaN;
      const extraMm = optionalNumberValue(controls.get("extraMm")!) ?? Number.NaN;
      const step = optionalNumberValue(controls.get("roundUpMm")!);
      const valid = (value: number): boolean => Number.isFinite(value) && value >= 0;
      if (![startMm, endMm, extraMm].every(valid) || (step !== undefined && !valid(step))) {
        form.reportValidity();
        return;
      }
      allowanceEdits.clear();
      const changed = store.edit((doc) => {
        const current = wireIn(doc);
        if (!current) return;
        current.cutSettings = {
          startMm,
          endMm,
          extraMm,
          ...(step !== undefined && step > 0 ? { roundUpMm: step } : {}),
        };
      }, "wire-cut-settings");
      if (!changed) render();
    });
    return { form, controls, save };
  }

  function render(focus?: string): void {
    const wire = wireIn(app.doc);
    if (!wire) {
      closePanel(PANEL);
      return;
    }
    const equipment = equipmentForWire(app.doc, wireId);
    if (equipment) {
      approvalButton = undefined;
      const result = document.createElement("section");
      result.setAttribute("role", "status");
      result.append(
        description("wire.route.routeLength", lengthText(equipmentActualLengthMm(app.doc, equipment))),
        document.createTextNode(t("wire.route.status.factory")),
      );
      content.replaceChildren(result);
      return;
    }
    const at = document.activeElement;
    const restore =
      focus ?? (isHTMLElement(at) && content.contains(at) ? at.dataset["routeControl"] : undefined);
    const auto = automaticRouteSteps(app.doc, wireId);
    const settings = (allowanceForm ??= createCutSettings());
    // Keep number inputs mounted so even an unfinished token (such as "-")
    // remains invalid when another part of the panel refreshes.
    if (!content.contains(settings.form)) content.append(settings.form);
    for (const child of [...content.children]) {
      if (child !== settings.form) child.remove();
    }
    for (const [key, input] of settings.controls) {
      input.label = t(`wire.route.${key}`);
      if (!allowanceEdits.has(key)) {
        const value = wire.cutSettings?.[key] ?? (input.required ? 0 : undefined);
        input.value = value === undefined ? "" : String(value);
      }
    }
    settings.save.textContent = t("wire.route.saveCut");
    content.insertBefore(routePanel(wire, auto), settings.form);

    const steps = draft ? (draft.steps ?? auto) : (wire.manualRoute ?? auto);
    const segmentIds = [...new Set(steps?.map(({ segmentId }) => segmentId))];
    const measured = measurements(segmentIds);
    if (measured) content.insertBefore(measured, settings.form);

    const candidate = { ...wire };
    if (draft) {
      if (draft.steps) candidate.manualRoute = draft.steps;
      else delete candidate.manualRoute;
    }
    const view = { ...app.doc, wires: [candidate] };
    const [routed] = routeWires(view);
    approvalButton = undefined;
    if (routed) {
      const cut = getWireCut(view, routed);
      const result = document.createElement("section");
      result.setAttribute("role", "status");
      result.append(
        description("wire.route.routeLength", lengthText(cut.routeLengthMm)),
        description("wire.route.cutLength", lengthText(cut.cutLengthMm)),
        description("wire.route.approvedLength", lengthText(cut.approvedLengthMm)),
      );
      const status = document.createElement("div");
      status.textContent = t(`wire.route.status.${cut.status}`);
      result.append(status);
      if (cut.missing.length) {
        const missing = document.createElement("p");
        missing.textContent = t("wire.route.missing", { segments: cut.missing.join(", ") });
        result.append(missing);
      }
      const approve = button("wire.route.approve", () => {
        store.edit((doc) => approveWireCut(doc, wireId), "wire-cut-approve");
      });
      approve.disabled =
        !cut.canApprove ||
        !!draft ||
        segmentIds.some((id) => measurementEdits.has(id)) ||
        !!allowanceEdits.size;
      approvalButton = approve;
      content.append(result, approve);
    }
    if (restore) {
      const control = Array.from(content.querySelectorAll<HTMLElement>("[data-route-control]")).find(
        (element) => element.dataset["routeControl"] === restore,
      );
      if (control && document.activeElement !== control) {
        const afterRender = document.activeElement;
        void focusWhenReady(control, { preventScroll: true }, () => document.activeElement === afterRender);
      }
    }
  }

  const stopDoc = store.on("doc", ({ reason }) => {
    if (reason === "selection" || reason === "view" || reason === "tool" || reason === "live") return;
    if (!content.isConnected) return;
    if (reason === "undo" || reason === "redo") {
      draft = undefined;
      measurementEdits.clear();
      allowanceEdits.clear();
      allowanceForm = undefined;
    }
    render();
  });
  return {
    mount: (host: HTMLElement) => {
      host.append(content);
      render();
    },
    refresh: () => render(),
    activate: () => {
      if (!content.contains(document.activeElement)) void focusWhenReady(content.querySelector("wa-select"));
    },
    dispose: stopDoc,
  };
}
