import type { AppContext } from "@/app/context";
import {
  documentComponentLabel,
  isLibraryComponent,
  type LibraryComponentType,
} from "@/core/component-library";
import {
  captureComponentChoice,
  documentComponentChoices,
  findComponentChoice,
} from "@/core/document-components";
import { uid } from "@/core/ids";
import {
  assemblyTargets,
  buildAssemblyReport,
  confirmAssembly,
  type AssemblyAccessoryRole,
} from "@/core/production-assembly";
import {
  assignWireMaterial,
  createProductionComponent,
  extraMaterialUnit,
  heatShrinkTargets,
  wireMaterialMatches,
  type ProductionComponentInput,
} from "@/core/production-bom";
import { approvalBasis, buildCrimpReport, confirmCrimp, crimpTargets } from "@/core/production-crimp";
import { buildMarkingReport } from "@/core/production-marking";
import { labelSettings, normalizeProductionSettings, productionSettings } from "@/core/production-settings";
import { LABEL_FIELDS } from "@/core/production-types";
import type {
  AssemblyPart,
  CavityAssemblySetting,
  ConnectorAssemblySetting,
  CrimpSetting,
  VacantCavity,
} from "@/core/production-types";
import type { DocumentComponent, HarnessDoc, PhysicalWire, WireUnit } from "@/core/types";
import { updatePhysicalWire } from "@/core/wire-edit";
import { equipmentForWire } from "@/core/equipment";
import { contactLabel } from "@/core/wiring";
import { parseSize, unitLabel, wireUnitOf } from "@/core/wiresize";
import { componentChoiceVersionLabels } from "./component-choice";
import { openDialog } from "./dialogs";
import { isHTMLInputElement } from "./focus";
import {
  createButton,
  createCheckbox,
  createInput,
  createSelect,
  createTextarea,
  getSelectValue,
  optionalNumberValue,
  replaceSelectOptions,
  setSelectValue,
  textValue,
  focusWhenReady,
  type SelectChoice,
} from "./form-controls";

const SECTIONS = [
  "wireMaterials",
  "extraMaterials",
  "protection",
  "heatShrink",
  "crimp",
  "assembly",
  "marking",
] as const;
type Section = (typeof SECTIONS)[number];
const COMPONENT_TYPES: LibraryComponentType[] = [
  "accessory",
  "wire",
  "connector",
  "terminal",
  "conduit",
  "fitting",
  "insulator",
  "boot",
  "tape",
  "fuse",
  "heat-shrink",
];
const ACCESSORY_ROLES = ["seal", "plug", "secondary-lock", "other"] as const;
type AccessoryRole = (typeof ACCESSORY_ROLES)[number];
type NumberField = ReturnType<typeof createInput>;

function sectionOf(id: string | undefined): Section {
  return SECTIONS.find((section) => section === id) ?? "wireMaterials";
}

function element<K extends keyof HTMLElementTagNameMap>(
  ownerDocument: Document,
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = ownerDocument.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function grid(ownerDocument: Document, ...children: HTMLElement[]): HTMLDivElement {
  const result = element(ownerDocument, "div", "production-settings__grid");
  result.append(...children);
  return result;
}

function actions(ownerDocument: Document, ...children: HTMLElement[]): HTMLDivElement {
  const result = element(ownerDocument, "div", "production-settings__actions");
  result.append(...children);
  return result;
}

function onValue(control: HTMLElement, callback: () => void): void {
  control.addEventListener("input", callback);
  control.addEventListener("change", callback);
}

function put<T extends object, K extends keyof T>(object: T, key: K, value: T[K] | undefined): boolean {
  if (Object.is(object[key], value)) return false;
  if (value === undefined) delete object[key];
  else Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
  return true;
}

function entry<T>(map: Record<string, T> | undefined, id: string): T | undefined {
  return map && Object.hasOwn(map, id) ? map[id] : undefined;
}

interface NumericOptions {
  required?: boolean;
  min?: number;
  exclusive?: boolean;
  integer?: boolean;
}

function validNumber(value: number | undefined, options: NumericOptions): boolean {
  if (value === undefined) return !options.required;
  return (
    Number.isFinite(value) &&
    (options.min === undefined || (options.exclusive ? value > options.min : value >= options.min)) &&
    (!options.integer || Number.isSafeInteger(value))
  );
}

function numberInput(
  ownerDocument: Document,
  label: string,
  value: number | undefined,
  options: NumericOptions = {},
): NumberField {
  return createInput(
    {
      label,
      value: value === undefined ? "" : String(value),
      type: "number",
      min: options.min,
      required: options.required,
      step: options.integer ? 1 : "any",
    },
    ownerDocument,
  );
}

function partText(component: DocumentComponent): string {
  const name =
    documentComponentLabel([component], component.id, component.type as LibraryComponentType, "name") ??
    component.id;
  return [name, component.partNumber, component.manufacturer]
    .filter((value) => typeof value === "string" && value)
    .join(" · ");
}

/** Snapshot exactly what the chooser displayed, rejecting a library update while the dialog is open. */
function capturePart(doc: HarnessDoc, displayed: DocumentComponent): boolean {
  const type = displayed.type as LibraryComponentType;
  const current = findComponentChoice(doc, displayed.id, type);
  if (!current || approvalBasis(current) !== approvalBasis(displayed)) return false;
  captureComponentChoice(doc, displayed.id, type);
  return doc.components?.some(({ id, type }) => id === displayed.id && type === displayed.type) === true;
}

function choicesFor(doc: HarnessDoc, type: LibraryComponentType): DocumentComponent[] {
  return documentComponentChoices(doc, type).filter(isLibraryComponent);
}

interface WireGroup {
  id: string;
  label: string;
  wires: PhysicalWire[];
  materialId?: string;
}

function wireGroups(doc: HarnessDoc): WireGroup[] {
  const groups = new Map<string, WireGroup>();
  const materials = doc.production?.wireMaterials;
  for (const wire of doc.wires ?? []) {
    if (equipmentForWire(doc, wire.id)) continue;
    const materialId = entry(materials, wire.id);
    const id = JSON.stringify([wire.type ?? "", wire.color, wire.section, materialId ?? ""]);
    let group = groups.get(id);
    if (!group) {
      const part = doc.components?.find((part) => part.id === materialId && part.type === "wire");
      const section = parseSize(wire.section, wireUnitOf(doc));
      const label = [
        wire.type,
        wire.color,
        section ? `${section.figure} ${unitLabel(section.unit ?? wireUnitOf(doc))}` : wire.section,
        part && typeof part.partNumber === "string" ? part.partNumber : materialId,
      ]
        .filter(Boolean)
        .join(" · ");
      groups.set(id, (group = { id, label, materialId, wires: [] }));
    }
    group.wires.push(wire);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** The modal edits a private Store snapshot. Only the Apply action touches the active document. */
class SettingsEditor {
  private section: Section;
  private readonly content: HTMLDivElement;
  private readonly error: HTMLParagraphElement;
  private readonly navigation: ReturnType<typeof createSelect>;
  private readonly currentTargets = new Map<Section, string>();
  private readonly invalid = new Set<NumberField>();

  constructor(
    private readonly app: AppContext,
    private readonly draft: HarnessDoc,
    private readonly ownerDocument: Document,
    initialSection?: string,
  ) {
    this.section = sectionOf(initialSection);
    this.content = element(ownerDocument, "div", "production-settings__content");
    this.error = element(ownerDocument, "p", "production-settings__error");
    this.navigation = createSelect(
      SECTIONS.map((section) => ({ value: section, label: this.s(`section.${section}`) })),
      this.section,
      { label: this.s("section") },
      ownerDocument,
    );
    this.error.setAttribute("role", "status");
    this.error.hidden = true;
    this.navigation.addEventListener("change", () => {
      if (!this.valid()) {
        setSelectValue(this.navigation, this.section);
        this.message(this.s("invalidNumber"));
        return;
      }
      this.section = sectionOf(getSelectValue(this.navigation));
      this.render();
    });
  }

  private s(key: string): string {
    return this.app.t(`production.settings.${key}`);
  }

  mount(body: HTMLElement): HTMLElement {
    body.classList.add("production-settings");
    body.append(this.navigation, this.error, this.content);
    // Enter in an editor field must not accidentally apply the entire multi-section form.
    body.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.composedPath().some(isHTMLInputElement)) {
        event.stopPropagation();
      }
    });
    this.render();
    return this.navigation;
  }

  valid(): boolean {
    return this.invalid.size === 0;
  }

  private message(text = ""): void {
    this.error.hidden = !text;
    this.error.textContent = text;
  }

  private render(): void {
    this.invalid.clear();
    this.message();
    this.content.replaceChildren();
    switch (this.section) {
      case "wireMaterials":
        this.wires();
        break;
      case "extraMaterials":
        this.extras();
        break;
      case "protection":
        this.protection();
        break;
      case "heatShrink":
        this.heatShrink();
        break;
      case "crimp":
        this.crimp();
        break;
      case "assembly":
        this.assembly();
        break;
      case "marking":
        this.marking();
        break;
    }
    this.content.dispatchEvent(new Event("change", { bubbles: true }));
  }

  private text(
    label: string,
    value: string | undefined,
    update: (value: string | undefined) => void,
    multiline = false,
  ): HTMLElement {
    const control = multiline
      ? createTextarea({ label, value: value ?? "", rows: 4 }, this.ownerDocument)
      : createInput({ label, value: value ?? "" }, this.ownerDocument);
    onValue(control, () => update(textValue(control).trim() || undefined));
    return control;
  }

  private number(
    label: string,
    value: number | undefined,
    update: (value: number | undefined) => void,
    options: NumericOptions = {},
  ): NumberField {
    const control = numberInput(this.ownerDocument, label, value, options);
    const changed = (): void => {
      const number = optionalNumberValue(control);
      const valid = validNumber(number, options);
      control.setAttribute("aria-invalid", String(!valid));
      if (valid) {
        this.invalid.delete(control);
        update(number);
      } else {
        this.invalid.add(control);
      }
      this.message(this.valid() ? "" : this.s("invalidNumber"));
    };
    onValue(control, changed);
    return control;
  }

  private selector(
    choices: SelectChoice[],
    value: string,
    label: string,
    changed: (value: string) => void,
  ): ReturnType<typeof createSelect> {
    const control = createSelect(choices, value, { label }, this.ownerDocument);
    control.addEventListener("change", () => changed(getSelectValue(control)));
    return control;
  }

  private filterSelect(
    control: ReturnType<typeof createSelect>,
    choices: readonly SelectChoice[],
    label: string,
  ): HTMLElement {
    const filter = createInput({ label, type: "search", withClear: true }, control.ownerDocument);
    onValue(filter, () => {
      const selected = getSelectValue(control);
      const query = textValue(filter).trim().toLocaleLowerCase();
      replaceSelectOptions(
        control,
        choices.filter(
          (choice) =>
            choice.value === selected ||
            !query ||
            `${choice.label} ${choice.partNumber ?? ""}`.toLocaleLowerCase().includes(query),
        ),
        selected,
      );
    });
    return filter;
  }

  private targetPicker<T>(
    targets: readonly T[],
    key: (target: T) => string,
    label: (target: T) => string,
    pickerLabel: string,
    detail: (target: T, container: HTMLElement) => void,
  ): void {
    if (!targets.length) {
      this.content.append(element(this.ownerDocument, "p", "small", this.s("empty")));
      return;
    }
    const choices = targets.map((target) => ({ value: key(target), label: label(target) }));
    let target = targets.find((item) => key(item) === this.currentTargets.get(this.section)) ?? targets[0]!;
    const container = element(this.ownerDocument, "div", "production-settings__detail");
    const show = (): void => {
      this.currentTargets.set(this.section, key(target));
      this.invalid.clear();
      this.message();
      container.replaceChildren();
      detail(target, container);
    };
    const picker = this.selector(choices, key(target), pickerLabel, (value) => {
      if (!this.valid()) {
        setSelectValue(picker, key(target));
        this.message(this.s("invalidNumber"));
        return;
      }
      const selected = targets.find((item) => key(item) === value);
      if (!selected || selected === target) return;
      target = selected;
      show();
    });
    this.content.append(
      grid(this.ownerDocument, this.filterSelect(picker, choices, this.s("filter")), picker),
      container,
    );
    show();
  }

  private componentChoices(parts: readonly DocumentComponent[]): SelectChoice[] {
    const versionLabel = componentChoiceVersionLabels(this.draft, this.app.t);
    return parts
      .map((part) => ({
        value: part.id,
        label: versionLabel(part.id, part.type as LibraryComponentType, partText(part)),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  private stale(
    ids: readonly string[],
    remove: (id: string) => void,
    parent: HTMLElement = this.content,
  ): void {
    if (!ids.length) return;
    const block = element(this.ownerDocument, "div", "production-settings__stale");
    block.append(element(this.ownerDocument, "h3", "", this.s("staleEntries")));
    for (const id of ids) {
      const button = createButton(this.s("removeStale"), {}, this.ownerDocument);
      button.addEventListener("click", () => {
        if (!this.valid()) return;
        remove(id);
        this.render();
        void focusWhenReady(this.navigation);
      });
      block.append(actions(this.ownerDocument, element(this.ownerDocument, "span", "", id), button));
    }
    parent.append(block);
  }

  private wireText(wire: PhysicalWire): string {
    const contact = (id: string): string => {
      const found = this.draft.contacts?.find((item) => item.id === id);
      return found ? contactLabel(found) : id;
    };
    return [wire.label, wire.id, `${contact(wire.from)} → ${contact(wire.to)}`].filter(Boolean).join(" · ");
  }

  private wires(): void {
    const groups = wireGroups(this.draft);
    this.targetPicker(
      groups,
      (group) => group.id,
      (group) =>
        `${group.label || this.s("unassigned")} (${group.wires.length})${group.materialId ? "" : ` · ${this.s("unassigned")}`}`,
      this.s("selectGroup"),
      (group, parent) => {
        const parts = choicesFor(this.draft, "wire");
        const materialChoices = (): { choices: SelectChoice[]; suggested: string } => {
          const matches = group.materialId
            ? []
            : parts.filter((part) => wireMaterialMatches(this.draft, group.wires[0]!, part));
          const matchingIds = new Set(matches.map(({ id }) => id));
          const choices = [{ value: "", label: this.s("unassigned") }, ...this.componentChoices(parts)];
          if (group.materialId && !parts.some(({ id }) => id === group.materialId)) {
            choices.unshift({
              value: group.materialId,
              label: `${this.s("missingPart")} · ${group.materialId}`,
            });
          }
          choices.sort((a, b) => Number(matchingIds.has(b.value)) - Number(matchingIds.has(a.value)));
          return { choices, suggested: matches.length === 1 ? matches[0]!.id : "" };
        };
        const { choices, suggested } = materialChoices();
        const material = createSelect(
          choices,
          group.materialId ?? suggested,
          {
            label: this.s("materialSelection"),
          },
          this.ownerDocument,
        );
        const updatePending = (): void => {
          material.classList.toggle(
            "production-settings__material-pending",
            getSelectValue(material) !== (group.materialId ?? ""),
          );
        };
        onValue(material, updatePending);
        updatePending();
        const assign = createButton(this.s("assignMaterial"), { variant: "brand" }, this.ownerDocument);
        const create = createButton(this.s("createWire"), {}, this.ownerDocument);
        const wireList = element(this.ownerDocument, "div", "production-settings__checklist");
        const checks = group.wires.map((wire) => {
          const check = createCheckbox(this.wireText(wire), true, {}, this.ownerDocument);
          wireList.append(check);
          return { wire, check };
        });
        const selected = (): string[] =>
          checks.filter(({ check }) => check.checked).map(({ wire }) => wire.id);
        const update = (): void => {
          assign.disabled = !selected().length;
        };
        for (const { check } of checks) check.addEventListener("change", update);
        const selectAll = createButton(this.s("selectAll"), {}, this.ownerDocument);
        const clear = createButton(this.s("clearSelection"), {}, this.ownerDocument);
        selectAll.addEventListener("click", () => {
          checks.forEach(({ check }) => {
            check.checked = true;
          });
          update();
        });
        clear.addEventListener("click", () => {
          checks.forEach(({ check }) => {
            check.checked = false;
          });
          update();
        });
        assign.addEventListener("click", () => {
          const wireIds = selected();
          if (!wireIds.length) return;
          const selectedPart = getSelectValue(material);
          let wireType: string | undefined;
          if (selectedPart) {
            const part = parts.find(({ id }) => id === selectedPart);
            const current = findComponentChoice(this.draft, selectedPart, "wire");
            if (
              !isLibraryComponent(part) ||
              part.type !== "wire" ||
              !current ||
              approvalBasis(current) !== approvalBasis(part)
            ) {
              this.message(this.s("assignmentFailed"));
              return;
            }
            wireType = part.properties.wireType.trim();
          }
          const changed = assignWireMaterial(this.draft, wireIds, selectedPart || null);
          // A repeated assignment (or clearing an empty assignment) can legitimately be a no-op.
          if (
            !changed &&
            !wireIds.every(
              (id) =>
                entry(this.draft.production?.wireMaterials, id) === (selectedPart || undefined) &&
                (!selectedPart || this.draft.wires?.find((wire) => wire.id === id)?.type === wireType),
            )
          ) {
            this.message(this.s("assignmentFailed"));
            return;
          }
          const nextGroup = wireGroups(this.draft).find((candidate) =>
            candidate.wires.some(({ id }) => id === wireIds[0]),
          );
          if (nextGroup) this.currentTargets.set(this.section, nextGroup.id);
          this.render();
          void focusWhenReady(this.navigation);
        });
        create.addEventListener("click", () => {
          void this.createPart("wire", group.wires[0]).then((id) => {
            if (!id) return;
            const currentParts = choicesFor(this.draft, "wire");
            parts.splice(0, parts.length, ...currentParts);
            choices.splice(0, choices.length, ...materialChoices().choices);
            replaceSelectOptions(material, choices, id);
            updatePending();
          });
        });
        parent.append(
          actions(this.ownerDocument, selectAll, clear),
          wireList,
          grid(this.ownerDocument, this.filterSelect(material, choices, this.s("filterParts")), material),
          actions(this.ownerDocument, create, assign),
        );
      },
    );
    const known = new Set(
      (this.draft.wires ?? []).filter(({ id }) => !equipmentForWire(this.draft, id)).map(({ id }) => id),
    );
    this.stale(
      Object.keys(this.draft.production?.wireMaterials ?? {}).filter((id) => !known.has(id)),
      (id) => {
        delete this.draft.production?.wireMaterials?.[id];
      },
    );
  }

  private async createPart(type: "wire" | "accessory", wire?: PhysicalWire): Promise<string | undefined> {
    let input: (() => ProductionComponentInput) | undefined;
    const valid = (): boolean => {
      const result = input?.();
      if (
        !result ||
        !result.name ||
        !result.partNumber ||
        !result.manufacturer ||
        !validNumber(result.orderMultiple, {
          min: 0,
          exclusive: true,
          integer: result.type === "accessory" && result.unit === "piece",
        })
      )
        return false;
      if (result.type === "accessory") return result.properties.role === "other" || result.unit === "piece";
      const properties = result.properties;
      return (
        !!properties.wireType &&
        !!properties.color &&
        validNumber(
          properties.section,
          properties.sectionUnit === "awg"
            ? { min: -3, integer: true, required: true }
            : { min: 0, exclusive: true, required: true },
        ) &&
        (properties.sectionUnit !== "awg" || properties.section <= 40)
      );
    };
    const result = await openDialog<ProductionComponentInput | null>({
      title: this.s(type === "wire" ? "createWire" : "createAccessory"),
      confirmLabel: this.s("create"),
      cancelLabel: this.app.t("dialog.cancel"),
      width: 660,
      height: 500,
      canConfirm: valid,
      confirmValue: () => input?.() ?? null,
      cancelValue: () => null,
      fillBody: (body) => {
        const ownerDocument = body.ownerDocument;
        const name = createInput({ label: this.s("name"), required: true }, ownerDocument);
        const partNumber = createInput({ label: this.s("partNumber"), required: true }, ownerDocument);
        const manufacturer = createInput({ label: this.s("manufacturer"), required: true }, ownerDocument);
        const multiple = numberInput(ownerDocument, this.s("orderMultiple"), undefined, {
          min: 0,
          exclusive: true,
        });
        const parsed = wire && parseSize(wire.section, wireUnitOf(this.draft));
        const sectionUnit = parsed?.unit ?? wireUnitOf(this.draft);
        const figure = parsed?.figure;
        const size =
          figure && figure.endsWith("/0") ? 1 - Number(figure[0]) : figure ? Number(figure) : undefined;
        const wireType = createInput(
          { label: this.s("wireType"), value: wire?.type ?? "", required: true },
          ownerDocument,
        );
        const color = createInput(
          {
            label: this.app.t("wire.editor.color"),
            value: wire?.color ?? "",
            required: true,
          },
          ownerDocument,
        );
        const section = numberInput(ownerDocument, this.app.t("wire.editor.section"), size, {
          required: true,
        });
        const unit = createSelect(
          [
            { value: "mm2", label: unitLabel("mm2") },
            { value: "awg", label: unitLabel("awg") },
          ],
          sectionUnit,
          { label: this.s("sectionUnit") },
          ownerDocument,
        );
        const role = createSelect(
          ACCESSORY_ROLES.map((value) => ({ value, label: this.s(`role.${value}`) })),
          "other",
          { label: this.s("role") },
          ownerDocument,
        );
        const accessoryUnit = createSelect(
          ["piece", "m"].map((value) => ({ value, label: this.s(`unit.${value}`) })),
          "piece",
          { label: this.s("unit") },
          ownerDocument,
        );
        input = (): ProductionComponentInput => {
          const common = {
            name: textValue(name).trim(),
            partNumber: textValue(partNumber).trim(),
            manufacturer: textValue(manufacturer).trim(),
            orderMultiple: optionalNumberValue(multiple),
          };
          if (type === "wire") {
            return {
              ...common,
              type,
              properties: {
                wireType: textValue(wireType).trim(),
                color: textValue(color).trim(),
                section: optionalNumberValue(section) ?? NaN,
                sectionUnit: getSelectValue(unit) as WireUnit,
              },
            };
          }
          return {
            ...common,
            type,
            unit: getSelectValue(accessoryUnit) as "piece" | "m",
            properties: { role: getSelectValue(role) as AccessoryRole },
          };
        };
        body.classList.add("production-settings__part-dialog");
        body.append(
          name,
          grid(ownerDocument, partNumber, manufacturer),
          multiple,
          type === "wire"
            ? grid(ownerDocument, wireType, color, section, unit)
            : grid(ownerDocument, role, accessoryUnit),
        );
        return name;
      },
    });
    if (!result) return undefined;
    const id = createProductionComponent(this.draft, result);
    if (!id) this.message(this.s("invalidPart"));
    return id;
  }

  private extras(): void {
    const create = createButton(this.s("createAccessory"), {}, this.ownerDocument);
    const add = createButton(this.s("addMaterial"), { variant: "brand" }, this.ownerDocument);
    create.addEventListener("click", () => {
      if (this.valid())
        void this.createPart("accessory").then((id) => {
          if (id) this.render();
        });
    });
    add.addEventListener("click", () => {
      if (this.valid()) void this.addExtra();
    });
    this.content.append(actions(this.ownerDocument, create, add));
    const materials = this.draft.production?.extraMaterials ?? [];
    this.targetPicker(
      materials,
      ({ id }) => id,
      (material) => {
        const part = this.draft.components?.find(
          ({ id, type }) => id === material.componentId && type === material.componentType,
        );
        return `${part ? partText(part) : material.componentId} · ${material.quantity}`;
      },
      this.s("extraMaterial"),
      (material, parent) => {
        const part = this.draft.components?.find(
          ({ id, type }) => id === material.componentId && type === material.componentType,
        );
        const unit = extraMaterialUnit(part);
        const remove = createButton(
          this.s("removeMaterial"),
          { variant: "danger", appearance: "plain" },
          this.ownerDocument,
        );
        remove.addEventListener("click", () => {
          productionSettings(this.draft).extraMaterials = materials.filter(({ id }) => id !== material.id);
          this.render();
          void focusWhenReady(this.navigation);
        });
        parent.append(
          element(
            this.ownerDocument,
            "p",
            "small",
            part ? partText(part) : `${this.s("missingPart")} · ${material.componentId}`,
          ),
          this.number(
            this.quantityLabel(unit),
            material.quantity,
            (value) => {
              if (value !== undefined) material.quantity = value;
            },
            { min: 0, exclusive: true, integer: unit === "piece", required: true },
          ),
          this.text(
            this.s("notes"),
            material.notes,
            (value) => {
              put(material, "notes", value);
            },
            true,
          ),
          actions(this.ownerDocument, remove),
        );
      },
    );
  }

  private quantityLabel(unit: ReturnType<typeof extraMaterialUnit>): string {
    return unit ? `${this.s("quantity")} (${this.s(`unit.${unit}`)})` : this.s("quantity");
  }

  private async addExtra(): Promise<void> {
    const parts = COMPONENT_TYPES.flatMap((type) => choicesFor(this.draft, type));
    const key = (part: DocumentComponent): string => JSON.stringify([part.type, part.id]);
    const list = parts
      .map((part) => ({ value: key(part), label: partText(part) }))
      .sort((a, b) => a.label.localeCompare(b.label));
    list.unshift({ value: "", label: this.s("unassigned") });
    type ExtraValue = { part: DocumentComponent | undefined; amount: number | undefined; notes: string };
    let readValue: (() => ExtraValue) | undefined;
    const add = await openDialog<ExtraValue | null>({
      title: this.s("addMaterial"),
      confirmLabel: this.s("addMaterial"),
      cancelLabel: this.app.t("dialog.cancel"),
      width: 560,
      height: 480,
      canConfirm: () => {
        const value = readValue?.();
        if (!value) return false;
        const unit = extraMaterialUnit(value.part);
        return (
          !!unit &&
          validNumber(value.amount, {
            min: 0,
            exclusive: true,
            required: true,
            integer: unit === "piece",
          })
        );
      },
      confirmValue: () => readValue?.() ?? null,
      cancelValue: () => null,
      fillBody: (body) => {
        const ownerDocument = body.ownerDocument;
        const select = createSelect(list, "", { label: this.s("partSelection") }, ownerDocument);
        const quantity = numberInput(ownerDocument, this.s("quantity"), undefined, {
          min: 0,
          required: true,
          exclusive: true,
        });
        const notes = createTextarea({ label: this.s("notes"), rows: 3 }, ownerDocument);
        const currentPart = (): DocumentComponent | undefined =>
          parts.find((part) => key(part) === getSelectValue(select));
        select.addEventListener("change", () => {
          const unit = extraMaterialUnit(currentPart());
          quantity.label = this.quantityLabel(unit);
          quantity.step = unit === "piece" ? 1 : "any";
        });
        readValue = () => ({
          part: currentPart(),
          amount: optionalNumberValue(quantity),
          notes: textValue(notes).trim(),
        });
        body.classList.add("production-settings__part-dialog");
        body.append(this.filterSelect(select, list, this.s("filterParts")), select, quantity, notes);
        return select;
      },
    });
    if (!add) return;
    const { part, amount, notes } = add;
    if (!part || amount === undefined || !capturePart(this.draft, part)) {
      this.message(this.s("assignmentFailed"));
      return;
    }
    const id = uid("production-material-");
    (productionSettings(this.draft).extraMaterials ??= []).push({
      id,
      componentId: part.id,
      componentType: part.type,
      quantity: amount,
      ...(notes ? { notes } : {}),
    });
    this.currentTargets.set(this.section, id);
    this.render();
    void focusWhenReady(this.navigation);
  }

  private protection(): void {
    const settings = this.draft.protectionSpecification;
    this.content.append(
      this.number(
        this.app.t("protectionSpec.conduitAllowance"),
        settings?.conduitAllowanceMm,
        (value) => put((this.draft.protectionSpecification ??= {}), "conduitAllowanceMm", value),
        { min: 0 },
      ),
      this.number(
        this.app.t("protectionSpec.tapeConsumption"),
        settings?.tapeMetresPerMetre,
        (value) => put((this.draft.protectionSpecification ??= {}), "tapeMetresPerMetre", value),
        { min: 0, exclusive: true },
      ),
    );
  }

  private heatShrink(): void {
    const targets = heatShrinkTargets(this.draft).filter(
      ({ requiresLength, applicable }) => requiresLength && applicable,
    );
    const lengths = () => (productionSettings(this.draft).heatShrinkLengths ??= {});
    this.targetPicker(
      targets,
      (target) => target.key,
      (target) => target.label,
      this.s("selectHeatShrink"),
      (target, parent) => {
        const setting = entry(this.draft.production?.heatShrinkLengths, target.key);
        const change = () => {
          const map = lengths();
          if (!entry(map, target.key)) put(map, target.key, {});
          return map[target.key]!;
        };
        const part = this.draft.components?.find(
          ({ id, type }) => id === target.productId && type === "heat-shrink",
        );
        parent.append(
          element(
            this.ownerDocument,
            "p",
            "small",
            part ? partText(part) : (target.productId ?? this.s("unassigned")),
          ),
        );
        if (target.mode === "terminal") {
          parent.append(
            this.number(
              this.s("terminalLength"),
              setting?.terminalMm,
              (value) => put(change(), "terminalMm", value),
              { min: 0, exclusive: true },
            ),
          );
        } else {
          if (setting?.terminalMm !== undefined) {
            this.stale(
              [this.s("terminalLength")],
              () => {
                delete change().terminalMm;
              },
              parent,
            );
          }
          for (const id of target.wireIds) {
            const wire = this.draft.wires?.find((wire) => wire.id === id);
            const caption = wire ? this.wireText(wire) : id;
            parent.append(
              this.number(
                `${this.s("wireLength")} · ${caption}`,
                entry(setting?.wires, id),
                (value) => put((change().wires ??= {}), id, value),
                { min: 0, exclusive: true },
              ),
            );
          }
        }
        const stale = Object.keys(setting?.wires ?? {}).filter((id) => !target.wireIds.includes(id));
        this.stale(
          stale,
          (id) => {
            delete change().wires?.[id];
          },
          parent,
        );
      },
    );
    const known = new Set(targets.map(({ key }) => key));
    this.stale(
      Object.keys(this.draft.production?.heatShrinkLengths ?? {}).filter((id) => !known.has(id)),
      (id) => {
        delete lengths()[id];
      },
    );
  }

  private approval(
    parent: HTMLElement,
    confirmed: boolean,
    hint: string,
    label: string,
    confirm: () => boolean,
    reset: () => void,
    issues: () => string[],
  ): () => void {
    const status = element(this.ownerDocument, "p", "production-settings__status");
    status.setAttribute("role", "status");
    const confirmButton = createButton(label, { variant: "brand" }, this.ownerDocument);
    const resetButton = createButton(
      this.s("resetConfirmation"),
      { appearance: "plain" },
      this.ownerDocument,
    );
    const failures = element(this.ownerDocument, "ul", "production-settings__issues");
    const update = (state: boolean): void => {
      status.textContent = this.s(state ? "confirmed" : "unconfirmed");
      status.dataset.confirmed = String(state);
      confirmButton.disabled = state;
      resetButton.disabled = !state;
    };
    update(confirmed);
    confirmButton.addEventListener("click", () => {
      if (!this.valid()) return;
      failures.replaceChildren();
      if (confirm()) {
        update(true);
      } else {
        update(false);
        const messages = issues();
        failures.append(
          ...(messages.length ? messages : [this.s("confirmFailed")]).map((message) =>
            element(this.ownerDocument, "li", "", message),
          ),
        );
      }
    });
    resetButton.addEventListener("click", () => {
      reset();
      update(false);
    });
    parent.append(
      element(this.ownerDocument, "p", "small", hint),
      status,
      failures,
      actions(this.ownerDocument, resetButton, confirmButton),
    );
    return () => {
      failures.replaceChildren();
      update(false);
    };
  }

  private crimp(): void {
    const targets = crimpTargets(this.draft);
    const settings = () => (productionSettings(this.draft).crimps ??= {});
    this.targetPicker(
      targets,
      (target) => target.contactId,
      (target) => `${target.label} · ${target.contactId}`,
      this.s("selectContact"),
      (target, parent) => {
        const initial = entry(this.draft.production?.crimps, target.contactId);
        const ensure = (): CrimpSetting => {
          const map = settings();
          if (!entry(map, target.contactId)) put(map, target.contactId, {});
          return map[target.contactId]!;
        };
        let invalidate = (): void => {};
        const edit = <K extends keyof CrimpSetting>(key: K, value: CrimpSetting[K] | undefined): void => {
          if (put(ensure(), key, value)) {
            delete ensure().approvalBasis;
            invalidate();
          }
        };
        parent.append(
          element(
            this.ownerDocument,
            "p",
            "small",
            `${this.app.t("production.column.terminal")} · ${target.terminalPartNumber || target.terminalId || this.s("unassigned")}`,
          ),
        );
        const method = this.selector(
          [
            { value: "", label: this.s("unassigned") },
            ...(["crimp", "other"] as const).map((value) => ({
              value,
              label: this.app.t(`production.method.${value}`),
            })),
          ],
          initial?.method ?? "",
          this.s("method"),
          (value) => edit("method", (value || undefined) as CrimpSetting["method"]),
        );
        parent.append(
          grid(
            this.ownerDocument,
            method,
            this.text(this.s("source"), initial?.source, (value) => edit("source", value)),
          ),
          this.text(this.s("description"), initial?.description, (value) => edit("description", value), true),
        );
        const parameters = grid(
          this.ownerDocument,
          this.text(this.s("tool"), initial?.tool, (value) => edit("tool", value)),
          this.text(this.s("die"), initial?.die, (value) => edit("die", value)),
          this.number(this.s("heightMm"), initial?.heightMm, (value) => edit("heightMm", value), {
            min: 0,
            exclusive: true,
          }),
          this.number(this.s("widthMm"), initial?.widthMm, (value) => edit("widthMm", value), {
            min: 0,
            exclusive: true,
          }),
          this.number(this.s("maxWires"), initial?.maxWires, (value) => edit("maxWires", value), {
            min: 0,
            exclusive: true,
            integer: true,
          }),
        );
        parent.append(
          element(this.ownerDocument, "h3", "", this.s("crimpParameters")),
          parameters,
          element(this.ownerDocument, "h3", "", this.s("wireEnds")),
        );
        for (const wire of target.wires) {
          const card = element(this.ownerDocument, "div", "production-settings__row");
          card.append(
            element(
              this.ownerDocument,
              "div",
              "",
              [wire.label, wire.id, wire.destination, wire.color, wire.section].filter(Boolean).join(" · "),
            ),
            this.number(
              this.s("stripMm"),
              entry(initial?.stripMm, wire.id),
              (value) => {
                const setting = ensure();
                if (put((setting.stripMm ??= {}), wire.id, value)) {
                  delete setting.approvalBasis;
                  invalidate();
                }
              },
              { min: 0 },
            ),
          );
          parent.append(card);
        }
        const knownWires = new Set(target.wires.map(({ id }) => id));
        this.stale(
          Object.keys(initial?.stripMm ?? {}).filter((id) => !knownWires.has(id)),
          (id) => {
            const setting = ensure();
            delete setting.stripMm?.[id];
            delete setting.approvalBasis;
          },
          parent,
        );
        invalidate = this.approval(
          parent,
          crimpTargets(this.draft).find(({ contactId }) => contactId === target.contactId)?.confirmed ===
            true,
          this.s("confirmHint"),
          this.s("confirmCrimp"),
          () => confirmCrimp(this.draft, target.contactId),
          () => {
            delete ensure().approvalBasis;
          },
          () =>
            buildCrimpReport(this.draft, this.app.t)
              .issues.filter(
                (issue) =>
                  issue.ref === target.label && (!target.nodeId || issue.target?.id === target.nodeId),
              )
              .map(({ message }) => message),
        );
      },
    );
    const known = new Set(targets.map(({ contactId }) => contactId));
    this.stale(
      Object.keys(this.draft.production?.crimps ?? {}).filter((id) => !known.has(id)),
      (id) => {
        delete settings()[id];
      },
    );
  }

  private assemblyPart(
    role: AssemblyAccessoryRole,
    current: AssemblyPart | VacantCavity | undefined,
    label: string,
    callback: (value: AssemblyPart | VacantCavity | undefined) => void,
  ): HTMLElement {
    const parts = choicesFor(this.draft, "accessory").filter(
      (part) =>
        isLibraryComponent(part) &&
        part.type === "accessory" &&
        part.unit === "piece" &&
        part.properties.role === role,
    );
    const modes = role === "plug" ? ["open"] : ["none", "included"];
    const choices = [
      { value: "", label: this.s("unassigned") },
      ...modes.map((value) => ({
        value,
        label: this.s(`${role === "plug" ? "vacantMode" : "partMode"}.${value}`),
      })),
      ...this.componentChoices(parts).map((choice) => ({ ...choice, value: `part:${choice.value}` })),
    ];
    const partId = current && "componentId" in current ? current.componentId : undefined;
    const initial = partId ? `part:${partId}` : (current?.mode ?? "");
    if (partId && !parts.some(({ id }) => id === partId)) {
      choices.push({ value: initial, label: `${this.s("missingPart")} · ${partId}` });
    }
    let selected = initial;
    const control = this.selector(choices, initial, label, (value) => {
      if (value === selected) return;
      if (value.startsWith("part:")) {
        const part = parts.find(({ id }) => `part:${id}` === value);
        if (!part || !capturePart(this.draft, part)) {
          this.message(this.s("assignmentFailed"));
          setSelectValue(control, selected);
          return;
        }
        callback({ mode: role === "plug" ? "plug" : "part", componentId: part.id });
      } else {
        callback(value ? { mode: value as "none" | "included" | "open" } : undefined);
      }
      selected = value;
    });
    return control;
  }

  private assembly(): void {
    const targets = assemblyTargets(this.draft);
    const settings = () => (productionSettings(this.draft).assemblies ??= {});
    const create = createButton(this.s("createAccessory"), {}, this.ownerDocument);
    create.addEventListener("click", () => {
      if (this.valid())
        void this.createPart("accessory").then((id) => {
          if (id) this.render();
        });
    });
    this.content.append(actions(this.ownerDocument, create));
    this.targetPicker(
      targets,
      (target) => target.nodeId,
      (target) => [target.label, target.partNumber, target.nodeId].filter(Boolean).join(" · "),
      this.s("selectConnector"),
      (target, parent) => {
        const initial = entry(this.draft.production?.assemblies, target.nodeId);
        const ensure = (): ConnectorAssemblySetting => {
          const map = settings();
          if (!entry(map, target.nodeId)) put(map, target.nodeId, {});
          return map[target.nodeId]!;
        };
        let invalidate = (): void => {};
        const changed = (): void => {
          delete ensure().approvalBasis;
          invalidate();
        };
        const updateText = (key: "source" | "instructions", value: string | undefined): void => {
          if (put(ensure(), key, value)) changed();
        };
        parent.append(
          this.text(this.s("source"), initial?.source, (value) => updateText("source", value)),
          this.text(
            this.s("instructions"),
            initial?.instructions,
            (value) => updateText("instructions", value),
            true,
          ),
          this.assemblyPart("secondary-lock", initial?.secondaryLock, this.s("secondaryLock"), (value) => {
            put(ensure(), "secondaryLock", value as AssemblyPart | undefined);
            changed();
          }),
        );
        for (const cavity of target.cavities) {
          const initialCavity = entry(initial?.cavities, cavity.pin);
          const card = element(this.ownerDocument, "div", "production-settings__row");
          const information = element(this.ownerDocument, "div");
          information.append(
            element(
              this.ownerDocument,
              "strong",
              "",
              `${cavity.pin} · ${this.s(`occupancy.${cavity.occupied ? "occupied" : "vacant"}`)}`,
            ),
          );
          for (const wire of cavity.wires)
            information.append(
              element(
                this.ownerDocument,
                "div",
                "small",
                [wire.label, wire.id, wire.color, wire.section, wire.destination].filter(Boolean).join(" · "),
              ),
            );
          const update = (value: AssemblyPart | VacantCavity | undefined): void => {
            const map = (ensure().cavities ??= {});
            const current: CavityAssemblySetting = cavity.occupied
              ? { seal: value as AssemblyPart | undefined }
              : { vacant: value as VacantCavity | undefined };
            put(map, cavity.pin, value ? current : undefined);
            changed();
          };
          card.append(
            information,
            cavity.occupied
              ? this.assemblyPart("seal", initialCavity?.seal, this.s("seal"), update)
              : this.assemblyPart("plug", initialCavity?.vacant, this.s("vacant"), update),
          );
          if (cavity.occupied ? initialCavity?.vacant : initialCavity?.seal) {
            const remove = createButton(this.s("removeStale"), { appearance: "plain" }, this.ownerDocument);
            remove.addEventListener("click", () => {
              const setting = entry(ensure().cavities, cavity.pin);
              if (setting) delete setting[cavity.occupied ? "vacant" : "seal"];
              changed();
              remove.remove();
            });
            card.append(remove);
          }
          parent.append(card);
        }
        const knownCavities = new Set(target.cavities.map(({ pin }) => pin));
        this.stale(
          Object.keys(initial?.cavities ?? {}).filter((id) => !knownCavities.has(id)),
          (id) => {
            delete ensure().cavities?.[id];
            changed();
          },
          parent,
        );
        invalidate = this.approval(
          parent,
          assemblyTargets(this.draft).find(({ nodeId }) => nodeId === target.nodeId)?.confirmed === true,
          this.s("assemblyConfirmHint"),
          this.s("confirmAssembly"),
          () => confirmAssembly(this.draft, target.nodeId),
          () => {
            delete ensure().approvalBasis;
          },
          () =>
            buildAssemblyReport(this.draft, this.app.t)
              .issues.filter((issue) => issue.target?.id === target.nodeId)
              .map(({ message }) => message),
        );
      },
    );
    const known = new Set(targets.map(({ nodeId }) => nodeId));
    this.stale(
      Object.keys(this.draft.production?.assemblies ?? {}).filter((id) => !known.has(id)),
      (id) => {
        delete settings()[id];
      },
    );
  }

  private marking(): void {
    const current = labelSettings(this.draft);
    const setting = () => (productionSettings(this.draft).labels ??= current);
    const fields = [
      ["paperWidthMm", "paperWidthMm"],
      ["paperHeightMm", "paperHeightMm"],
      ["widthMm", "labelWidthMm"],
      ["heightMm", "labelHeightMm"],
      ["marginMm", "marginMm"],
      ["gapMm", "gapMm"],
    ] as const;
    const preview = element(this.ownerDocument, "div", "production-settings__preview");
    this.content.append(
      grid(
        this.ownerDocument,
        ...fields.map(([key, label]) =>
          this.number(
            this.s(label),
            current[key],
            (value) => {
              if (value !== undefined) {
                setting()[key] = value;
                preview.replaceChildren();
              }
            },
            { required: true, min: 0, exclusive: key !== "marginMm" && key !== "gapMm" },
          ),
        ),
      ),
    );
    const checks = element(this.ownerDocument, "div", "production-settings__checklist");
    for (const field of LABEL_FIELDS) {
      const check = createCheckbox(
        this.app.t(`production.column.${field}`),
        current.fields.includes(field),
        {},
        this.ownerDocument,
      );
      check.addEventListener("change", () => {
        const values = setting().fields;
        setting().fields = check.checked
          ? [...new Set([...values, field])]
          : values.filter((value) => value !== field);
        preview.replaceChildren();
      });
      checks.append(check);
    }
    const button = createButton(this.s("previewLabel"), {}, this.ownerDocument);
    button.addEventListener("click", () => {
      if (!this.valid()) return;
      const report = buildMarkingReport(this.draft, this.app.t);
      preview.replaceChildren();
      const page = report.labelPages?.[0];
      if (page) {
        const image = element(this.ownerDocument, "img");
        image.alt = this.s("previewLabel");
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(page.svg)}`;
        preview.append(image);
      } else {
        preview.append(element(this.ownerDocument, "p", "small", this.s("previewUnavailable")));
      }
      if (report.issues.length) {
        const issues = element(this.ownerDocument, "ul", "production-settings__issues");
        issues.append(...report.issues.map(({ message }) => element(this.ownerDocument, "li", "", message)));
        preview.append(issues);
      }
    });
    this.content.append(
      element(this.ownerDocument, "h3", "", this.s("labelFields")),
      checks,
      actions(this.ownerDocument, button),
      preview,
    );
  }
}

export async function openProductionSettings(app: AppContext, initialSection?: string): Promise<void> {
  const { store, t } = app;
  if (store.readOnly) {
    app.toast.error(t("production.settings.readOnly"));
    return;
  }
  const opened = app.doc;
  const source = JSON.stringify(opened);
  const draft = store.snapshot();
  let editor: SettingsEditor | undefined;
  const apply = await openDialog<boolean>({
    title: t("production.settings.title"),
    confirmLabel: t("production.settings.apply"),
    cancelLabel: t("dialog.cancel"),
    width: 860,
    height: 720,
    canConfirm: () => editor?.valid() === true,
    confirmValue: () => true,
    cancelValue: () => false,
    fillBody: (body) => {
      editor = new SettingsEditor(app, draft, body.ownerDocument, initialSection);
      return editor.mount(body);
    },
  });
  if (!apply) return;
  if (store.readOnly || app.doc !== opened || JSON.stringify(app.doc) !== source) {
    app.toast.error(t("production.settings.stale"));
    return;
  }
  if (JSON.stringify(draft) === source) return;
  const production = normalizeProductionSettings(draft.production);
  const protection = draft.protectionSpecification;
  store.edit((doc) => {
    if (production) doc.production = production;
    else delete doc.production;
    if (protection && Object.keys(protection).length) doc.protectionSpecification = protection;
    else delete doc.protectionSpecification;
    if (draft.components) doc.components = draft.components;
    const wireTypes = new Map(doc.wires?.map(({ id, type }) => [id, type]));
    for (const { id, type } of draft.wires ?? []) {
      if (wireTypes.get(id) !== type) updatePhysicalWire(doc, id, { type });
    }
  }, "production-settings");
}
