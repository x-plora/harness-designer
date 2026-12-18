import type { AppContext } from "@/app/context";
import { parseLengthMm } from "@/core/length";
import { automaticRouteSteps, routeWires, validateManualRoute } from "@/core/routing";
import type { HarnessDoc, PhysicalWire, RouteStep, Segment } from "@/core/types";
import { approveWireCut, getWireCut } from "@/core/wire-cut";
import { closePanel, openPanel } from "./panel";

const PANEL = "wire-routing";
const SOURCES = ["unconfirmed", "measured", "estimated"] as const;
const SETTINGS = ["startMm", "endMm", "extraMm", "roundUpMm"] as const;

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
  const { store, t } = app;
  const wireIn = (doc: HarnessDoc): PhysicalWire | undefined => doc.wires?.find(({ id }) => id === wireId);
  const content = document.createElement("div");
  content.className = "wire-routing";
  const measurementEdits = new Map<string, { length: string; source: string }>();
  const allowanceEdits = new Map<string, string>();
  let approvalButton: HTMLButtonElement | undefined;
  let draft: { steps: RouteStep[] | undefined } | undefined;

  function button(key: string, action?: () => void): HTMLButtonElement {
    const control = document.createElement("button");
    control.className = "btn btn--small";
    control.type = action ? "button" : "submit";
    control.textContent = t(key);
    control.dataset["routeControl"] = key;
    if (action) control.addEventListener("click", action);
    return control;
  }

  function field(key: string, control: HTMLElement, label = t(key)): HTMLLabelElement {
    const wrapper = document.createElement("label");
    wrapper.className = "field";
    const caption = document.createElement("span");
    caption.className = "field__label";
    caption.textContent = label;
    control.dataset["routeControl"] = label;
    wrapper.append(caption, control);
    return wrapper;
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
    const mode = document.createElement("select");
    mode.add(new Option(t("wire.route.auto"), "automatic"));
    mode.add(new Option(t("wire.route.manual"), "manual"));
    const manual = draft ? draft.steps : wire.manualRoute;
    mode.value = manual ? "manual" : "automatic";
    mode.addEventListener("change", () => {
      draft = { steps: mode.value === "manual" ? [...(wire.manualRoute ?? automatic ?? [])] : undefined };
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
      const adjacent = document.createElement("select");
      adjacent.add(new Option("", ""));
      for (const segment of app.doc.segments) {
        if (segment.a === at) adjacent.add(new Option(mark(segment), segment.id));
        if (segment.b === at) adjacent.add(new Option(mark(segment, "reverse"), segment.id));
      }
      const append = button("wire.route.addStep", () => {
        const segment = segments.get(adjacent.value);
        if (!segment || (segment.a !== at && segment.b !== at)) return;
        const direction = segment.a === at ? "forward" : "reverse";
        draft = { steps: [...manual, { segmentId: segment.id, direction }] };
        render(t("wire.route.addStep"));
      });
      append.disabled = true;
      adjacent.disabled = adjacent.options.length === 1;
      adjacent.addEventListener("change", () => (append.disabled = !adjacent.value));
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
      block.append(field("wire.route.addStep", adjacent), actions);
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
      const length = document.createElement("input");
      const edit = measurementEdits.get(id);
      length.value = edit?.length ?? segment.len;
      const source = document.createElement("select");
      for (const option of SOURCES) source.add(new Option(t(`wire.route.${option}`), option));
      source.value = edit?.source ?? segment.lengthSource ?? "unconfirmed";
      const onEdit = (): void => {
        measurementEdits.set(id, { length: length.value, source: source.value });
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
        field("wire.route.length", length, `${t("wire.route.length")} · ${id}`),
        field("wire.route.lengthSource", source, `${t("wire.route.lengthSource")} · ${id}`),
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
          current.len = length.value;
          const mm = parseLengthMm(length.value);
          if (
            mm !== null &&
            Number.isFinite(mm) &&
            (source.value === "measured" || source.value === "estimated")
          ) {
            current.lengthSource = source.value;
          } else {
            delete current.lengthSource;
          }
        }
      }, "wire-measurements");
      if (!changed) render();
    });
    return form;
  }

  function cutSettings(wire: PhysicalWire): HTMLFormElement {
    const form = document.createElement("form");
    const row = document.createElement("div");
    row.className = "wire-routing__fields";
    const controls = new Map<(typeof SETTINGS)[number], HTMLInputElement>();
    for (const key of SETTINGS) {
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.step = "any";
      input.required = key !== "roundUpMm";
      const value = wire.cutSettings?.[key] ?? (input.required ? 0 : undefined);
      input.value = allowanceEdits.get(key) ?? (value === undefined ? "" : String(value));
      input.addEventListener("input", () => {
        allowanceEdits.set(key, input.value);
        if (approvalButton) approvalButton.disabled = true;
      });
      controls.set(key, input);
      row.append(field(`wire.route.${key}`, input));
    }
    form.append(row, button("wire.route.saveCut"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const step = controls.get("roundUpMm")!.valueAsNumber;
      allowanceEdits.clear();
      const changed = store.edit((doc) => {
        const current = wireIn(doc);
        if (!current) return;
        current.cutSettings = {
          startMm: controls.get("startMm")!.valueAsNumber,
          endMm: controls.get("endMm")!.valueAsNumber,
          extraMm: controls.get("extraMm")!.valueAsNumber,
          ...(step > 0 ? { roundUpMm: step } : {}),
        };
      }, "wire-cut-settings");
      if (!changed) render();
    });
    return form;
  }

  function render(focus?: string): void {
    const wire = wireIn(app.doc);
    if (!wire) {
      closePanel(PANEL);
      return;
    }
    const at = document.activeElement;
    const restore =
      focus ?? (at instanceof HTMLElement && content.contains(at) ? at.dataset["routeControl"] : undefined);
    const auto = automaticRouteSteps(app.doc, wireId);
    content.replaceChildren(routePanel(wire, auto));

    const steps = draft ? (draft.steps ?? auto) : (wire.manualRoute ?? auto);
    const segmentIds = [...new Set(steps?.map(({ segmentId }) => segmentId))];
    const measured = measurements(segmentIds);
    if (measured) content.append(measured);
    content.append(cutSettings(wire));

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
      for (const control of content.querySelectorAll<HTMLElement>("[data-route-control]")) {
        if (control.dataset["routeControl"] === restore) control.focus({ preventScroll: true });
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
    }
    render();
  });
  const stopLoad = store.on("load", () => closePanel(PANEL));
  return {
    app,
    wireId,
    show: () => {
      openPanel({
        id: PANEL,
        title: () => t("wire.route.title"),
        width: 580,
        render: (host) => {
          host.append(content);
          render();
        },
        onClose: () => {
          stopDoc();
          stopLoad();
          active = undefined;
        },
      });
      if (!content.contains(document.activeElement)) content.querySelector("select")?.focus();
    },
  };
}
