import { getLocale } from "@/i18n";
import type { DocumentComponent, JunctionOutlet, WireUnit } from "./types";

type LocalizedText = Record<"ru" | "en" | "it", string>;

export interface ConnectorTerminalSelection {
  kind: "female";
  widthMm: number;
}

export interface EquipmentConductor {
  id: string;
  color: string;
  section: number;
  sectionUnit: WireUnit;
  func: string;
}

export interface EquipmentPin {
  id: string;
  x: number;
  y: number;
  node: string;
}

export interface EquipmentFuseSlot {
  id: string;
  x: number;
  y: number;
  from: string;
  to: string;
}

export interface EquipmentCableProperties {
  nominalLengthMm: number;
  outerDiameterMm: number;
  conductors: EquipmentConductor[];
  /** Optional connector supplied as a suggested installation, with conductor IDs mapped to cavity labels. */
  connector?: { componentId: string; pins: Record<string, string> };
}

export interface EquipmentDirectProperties {
  connection: "direct";
  designationPrefix?: string;
  fuseStyle?: string;
  nodes: string[];
  pins: EquipmentPin[];
  fuseSlots: EquipmentFuseSlot[];
}

export type EquipmentProperties = EquipmentCableProperties | EquipmentDirectProperties;

export interface FuseProperties {
  ratedCurrentA: number;
  style?: string;
  color?: string;
  [key: string]: unknown;
}

interface ComponentProperties {
  connector: {
    catalogName: string;
    pins: unknown[];
    wireSide: unknown;
    latchSide: unknown;
    topSide?: unknown;
    terminalViews?: boolean;
    thirdView?: "side";
    terminalSelection?: ConnectorTerminalSelection;
    compatibleTerminalIds?: string[];
    compatibleTerminalIdsByPin?: Record<string, string[]>;
    terminalWidthMm?: number;
    okpCode?: string;
  };
  terminal: { kind: "male" | "female" | "ring" | "ferrule" };
  conduit: { nominalNw: number; innerDiameterMm: number; outerDiameterMm: number };
  fitting: { kind: "T" | "Y"; outlets: { id: JunctionOutlet; nw: number }[] };
  insulator: { terminalId: string };
  boot: Record<string, unknown>;
  tape: Record<string, unknown>;
  fuse: FuseProperties;
  "heat-shrink": { adhesiveLined?: boolean };
  wire: { wireType: string; color: string; section: number; sectionUnit: WireUnit };
  equipment: EquipmentProperties;
  accessory: { role: "seal" | "plug" | "secondary-lock" | "other" };
}

export type LibraryComponentType = keyof ComponentProperties;

interface ComponentDescriptor<T extends LibraryComponentType> {
  schemaVersion: 1;
  id: string;
  type: T;
  order?: number;
  partNumber: string;
  manufacturer?: string;
  series?: string;
  name: LocalizedText;
  shortName: LocalizedText;
  description?: LocalizedText;
  unit: "m" | "piece";
  properties: ComponentProperties[T] & Record<string, unknown>;
  views: Record<string, string>;
}

export type LibraryComponent = {
  [T in LibraryComponentType]: ComponentDescriptor<T>;
}[LibraryComponentType];

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;
const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const localized = (value: unknown): value is LocalizedText =>
  record(value) && nonempty(value.ru) && nonempty(value.en) && nonempty(value.it);

function validTerminalIds(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((id) => nonempty(id) && id === id.trim()) &&
    new Set(value).size === value.length
  );
}

function validTerminalIdsByPin(value: unknown, pins: readonly unknown[]): boolean {
  return (
    record(value) && Object.entries(value).every(([pin, ids]) => pins.includes(pin) && validTerminalIds(ids))
  );
}

function validSection(section: unknown, unit: unknown): boolean {
  return unit === "mm2"
    ? positive(section)
    : unit === "awg" &&
        typeof section === "number" &&
        Number.isInteger(section) &&
        section >= -3 &&
        section <= 40;
}

function validEquipmentProperties(props: Record<string, unknown>): boolean {
  if (props.connection === "direct") {
    if (
      Object.hasOwn(props, "nominalLengthMm") ||
      Object.hasOwn(props, "outerDiameterMm") ||
      Object.hasOwn(props, "conductors") ||
      Object.hasOwn(props, "connector")
    )
      return false;
    if (
      (props.designationPrefix !== undefined && !nonempty(props.designationPrefix)) ||
      (props.fuseStyle !== undefined && !nonempty(props.fuseStyle))
    )
      return false;
    if (!Array.isArray(props.nodes) || !props.nodes.length) return false;
    const nodes = new Set<string>();
    for (const node of props.nodes as unknown[]) {
      if (!nonempty(node) || nodes.has(node)) return false;
      nodes.add(node);
    }
    if (!Array.isArray(props.pins) || !props.pins.length) return false;
    const pinIds = new Set<string>();
    for (const pin of props.pins as unknown[]) {
      if (
        !record(pin) ||
        Object.keys(pin).some((key) => key !== "id" && key !== "x" && key !== "y" && key !== "node") ||
        !nonempty(pin.id) ||
        pinIds.has(pin.id) ||
        !nonnegative(pin.x) ||
        !nonnegative(pin.y) ||
        !nonempty(pin.node) ||
        !nodes.has(pin.node)
      )
        return false;
      pinIds.add(pin.id);
    }
    if (!Array.isArray(props.fuseSlots)) return false;
    const slotIds = new Set<string>();
    for (const slot of props.fuseSlots as unknown[]) {
      if (
        !record(slot) ||
        Object.keys(slot).some(
          (key) => key !== "id" && key !== "x" && key !== "y" && key !== "from" && key !== "to",
        ) ||
        !nonempty(slot.id) ||
        slotIds.has(slot.id) ||
        !nonnegative(slot.x) ||
        !nonnegative(slot.y) ||
        !nonempty(slot.from) ||
        !nonempty(slot.to) ||
        !nodes.has(slot.from) ||
        !nodes.has(slot.to) ||
        slot.from === slot.to
      )
        return false;
      slotIds.add(slot.id);
    }
    return true;
  }
  if (Object.hasOwn(props, "connection") || Object.hasOwn(props, "fuseSlots")) return false;
  if (!positive(props.nominalLengthMm) || !positive(props.outerDiameterMm)) return false;
  if (!Array.isArray(props.conductors) || !props.conductors.length) return false;
  const ids = new Set<string>();
  for (const conductor of props.conductors as unknown[]) {
    if (
      !record(conductor) ||
      !nonempty(conductor.id) ||
      !/^[A-Za-z0-9]+$/.test(conductor.id) ||
      ids.has(conductor.id) ||
      !nonempty(conductor.color) ||
      !validSection(conductor.section, conductor.sectionUnit) ||
      typeof conductor.func !== "string"
    )
      return false;
    ids.add(conductor.id);
  }
  if (props.connector === undefined) return true;
  if (!record(props.connector) || !nonempty(props.connector.componentId) || !record(props.connector.pins))
    return false;
  const entries = Object.entries(props.connector.pins);
  return (
    entries.length === ids.size &&
    entries.every(([id, pin]) => ids.has(id) && nonempty(pin) && pin === pin.trim()) &&
    new Set(entries.map(([, pin]) => pin)).size === entries.length
  );
}

function validProperties(type: unknown, props: Record<string, unknown>): boolean {
  if (props.orderMultiple !== undefined && !positive(props.orderMultiple)) return false;
  switch (type) {
    case "connector":
      // Connector projections are checked by normalizeConnectorTypes.
      return (
        nonempty(props.catalogName) &&
        Array.isArray(props.pins) &&
        props.pins.length > 0 &&
        props.pins.every(nonempty) &&
        record(props.wireSide) &&
        record(props.latchSide) &&
        (props.topSide === undefined || record(props.topSide)) &&
        (props.terminalViews === undefined || typeof props.terminalViews === "boolean") &&
        (props.thirdView === undefined || (props.thirdView === "side" && record(props.topSide))) &&
        (props.terminalSelection === undefined ||
          (record(props.terminalSelection) &&
            props.terminalSelection.kind === "female" &&
            positive(props.terminalSelection.widthMm))) &&
        (props.compatibleTerminalIds === undefined || validTerminalIds(props.compatibleTerminalIds)) &&
        (props.compatibleTerminalIdsByPin === undefined ||
          validTerminalIdsByPin(props.compatibleTerminalIdsByPin, props.pins)) &&
        (props.terminalWidthMm === undefined || positive(props.terminalWidthMm)) &&
        (props.okpCode === undefined || nonempty(props.okpCode))
      );
    case "terminal":
      return ["male", "female", "ring", "ferrule"].some((kind) => props.kind === kind);
    case "insulator":
      return nonempty(props.terminalId);
    case "conduit":
      return (
        positive(props.nominalNw) &&
        positive(props.innerDiameterMm) &&
        positive(props.outerDiameterMm) &&
        props.innerDiameterMm < props.outerDiameterMm
      );
    case "fitting": {
      if ((props.kind !== "T" && props.kind !== "Y") || !Array.isArray(props.outlets)) return false;
      const outlets: unknown[] = props.outlets;
      return (
        outlets.length === 3 &&
        ["A", "B", "C"].every((id) =>
          outlets.some((outlet) => record(outlet) && outlet.id === id && positive(outlet.nw)),
        )
      );
    }
    case "fuse":
      return (
        positive(props.ratedCurrentA) &&
        (props.style === undefined || nonempty(props.style)) &&
        (props.color === undefined || nonempty(props.color))
      );
    case "boot":
    case "tape":
      return true;
    case "heat-shrink":
      return (
        (props.adhesiveLined === undefined || typeof props.adhesiveLined === "boolean") &&
        (props.orderMultipleM === undefined || positive(props.orderMultipleM))
      );
    case "wire":
      return (
        nonempty(props.wireType) && nonempty(props.color) && validSection(props.section, props.sectionUnit)
      );
    case "equipment":
      return validEquipmentProperties(props);
    case "accessory":
      return ["seal", "plug", "secondary-lock", "other"].some((role) => props.role === role);
    default:
      return false;
  }
}

export function isLibraryComponent(raw: unknown): raw is LibraryComponent {
  if (!record(raw)) return false;
  const { type, order, manufacturer, series, description, properties, views, unit } = raw;
  return (
    raw.schemaVersion === 1 &&
    nonempty(raw.id) &&
    typeof raw.partNumber === "string" &&
    (order === undefined || (typeof order === "number" && Number.isSafeInteger(order) && order >= 0)) &&
    (manufacturer === undefined || typeof manufacturer === "string") &&
    (series === undefined || typeof series === "string") &&
    localized(raw.name) &&
    localized(raw.shortName) &&
    (description === undefined || localized(description)) &&
    (type === "accessory"
      ? unit === "m" || unit === "piece"
      : unit === (type === "conduit" || type === "tape" || type === "wire" ? "m" : "piece")) &&
    record(properties) &&
    validProperties(type, properties) &&
    (unit !== "piece" ||
      properties.orderMultiple === undefined ||
      Number.isSafeInteger(properties.orderMultiple)) &&
    record(views) &&
    Object.values(views).every((file) => nonempty(file) && /^[^/\\]+\.svg$/i.test(file))
  );
}

export type EquipmentComponent = DocumentComponent & Extract<LibraryComponent, { type: "equipment" }>;
export type CableEquipmentComponent = EquipmentComponent & { properties: EquipmentCableProperties };
export type DirectEquipmentComponent = EquipmentComponent & { properties: EquipmentDirectProperties };
export type FuseComponent = DocumentComponent & Extract<LibraryComponent, { type: "fuse" }>;

function isEquipmentLibraryComponent(component: unknown): component is EquipmentComponent {
  return isLibraryComponent(component) && component.type === "equipment";
}

export function isDirectEquipmentComponent(component: unknown): component is DirectEquipmentComponent {
  return (
    isEquipmentLibraryComponent(component) &&
    (component.properties as Record<string, unknown>).connection === "direct"
  );
}

export function isCableEquipmentComponent(component: unknown): component is CableEquipmentComponent {
  return isEquipmentLibraryComponent(component) && !isDirectEquipmentComponent(component);
}

export function fuseRating(component: unknown): number | undefined {
  if (!isLibraryComponent(component) || component.type !== "fuse") return undefined;
  return positive(component.properties.ratedCurrentA) ? component.properties.ratedCurrentA : undefined;
}

export function fuseColor(component: unknown): string | undefined {
  if (!isLibraryComponent(component) || component.type !== "fuse") return undefined;
  return component.properties.color !== undefined && nonempty(component.properties.color)
    ? component.properties.color
    : undefined;
}

export interface LibraryEntry {
  descriptor: LibraryComponent;
  directory: string;
  artwork: Record<string, string>;
}

const components = new Map<string, LibraryEntry>();
const listeners = new Set<() => void>();
export let libraryComponents: readonly LibraryComponent[] = [];

/** Replace the verified catalog as a single operation. Derived indexes refresh synchronously. */
export function setLibraryComponents(entries: readonly LibraryEntry[]): void {
  const next = new Map<string, LibraryEntry>();
  for (const entry of entries) {
    if (next.has(entry.descriptor.id))
      throw new TypeError(`Duplicate library component: ${entry.descriptor.id}`);
    next.set(entry.descriptor.id, entry);
  }
  components.clear();
  for (const [id, entry] of next) components.set(id, entry);
  libraryComponents = [...components.values()]
    .map(({ descriptor }) => descriptor)
    .sort(
      (a, b) =>
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a.id.localeCompare(b.id, "en"),
    );
  for (const listener of listeners) listener();
}

/** Used by model modules to keep their exported projections of the catalog current. */
export function onLibraryComponentsChanged(listener: () => void): void {
  listeners.add(listener);
}

export function componentById(id: string): LibraryComponent | undefined {
  return components.get(id)?.descriptor;
}

export function componentSvg(id: string, role: string): string | undefined {
  const entry = components.get(id);
  return entry && Object.hasOwn(entry.artwork, role) ? entry.artwork[role] : undefined;
}

/** Preserve a component definition and all its views independently of the catalog. */
export function componentSnapshot(id: string): DocumentComponent | undefined {
  const entry = components.get(id);
  return entry && structuredClone({ ...entry.descriptor, artwork: entry.artwork });
}

function localizedText(text: LocalizedText, locale = getLocale()): string {
  const language = locale.toLowerCase().split("-")[0];
  return language === "it" || language === "ru" ? text[language] : text.en;
}

export function componentName(id: string, fallback = id): string {
  const component = componentById(id);
  return component ? localizedText(component.name) : fallback;
}

export function componentShortName(id: string, fallback = id): string {
  const component = componentById(id);
  return component ? localizedText(component.shortName) : fallback;
}

/** Use a portable component's own localized label before considering bundled data. */
export function documentComponentLabel(
  components: readonly DocumentComponent[] | undefined,
  id: string,
  type: LibraryComponentType,
  field: "name" | "shortName",
  locale = getLocale(),
): string | undefined {
  const label = components?.find((component) => component.id === id && component.type === type)?.[field];
  return localized(label) ? localizedText(label, locale) : undefined;
}

/** Path relative to the source library root. */
export function componentViewPath(id: string, role: string): string | undefined {
  const component = components.get(id);
  if (!component || !Object.hasOwn(component.descriptor.views, role)) return undefined;
  return `${component.directory}/${component.descriptor.views[role]}`;
}
