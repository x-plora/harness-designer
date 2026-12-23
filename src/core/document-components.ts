import { catalogOf, catalogWidth, fieldColumn, usageMap } from "./catalog";
import {
  componentById,
  componentSnapshot,
  componentSvg,
  documentComponentLabel,
  isCableEquipmentComponent,
  isLibraryComponent,
  libraryComponents,
  type LibraryComponent,
  type LibraryComponentType,
} from "./component-library";
import { builtInConnectorTypes, normalizeConnectorTypes } from "./connector-types";
import { cell, jsonEqual } from "./doc";
import type { ConnectorTypeDefinition, DocumentComponent, HarnessDoc } from "./types";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const partKey = (partNumber: string): string => partNumber.trim().toLowerCase();
// Legacy connectors and protection products could share an id: their assignments
// already identify the applicable component type.
export const componentKey = (type: string, id: string): string => JSON.stringify([type, id]);

/** Old catalogue aliases retain their own identity. The source of a drawing is a separate concern. */
export function sourceComponentId(component: DocumentComponent): string {
  return component.sourceComponentId || component.id;
}

function sameJson(first: unknown, second: unknown): boolean {
  if (first === second) return true;
  if (Array.isArray(first) && Array.isArray(second))
    return first.length === second.length && first.every((value, index) => sameJson(value, second[index]));
  if (!record(first) || !record(second)) return false;
  const keys = Object.keys(first);
  return (
    keys.length === Object.keys(second).length &&
    keys.every((key) => Object.hasOwn(second, key) && sameJson(first[key], second[key]))
  );
}

function snapshotContent(component: DocumentComponent): Record<string, unknown> {
  const content: Record<string, unknown> = { ...component };
  delete content.id;
  delete content.sourceComponentId;
  return content;
}

/** Resolve a version's local identity without changing the drawing (also used for chooser previews). */
export function resolveComponentSnapshot(doc: HarnessDoc, snapshot: DocumentComponent): DocumentComponent {
  const sourceId = sourceComponentId(snapshot);
  const existing = (doc.components ?? []).find(
    (component) =>
      component.type === snapshot.type &&
      sourceComponentId(component) === sourceId &&
      sameJson(snapshotContent(component), snapshotContent(snapshot)),
  );
  if (existing) return existing;

  const used = new Set((doc.components ?? []).map(({ id }) => id));
  for (const connector of doc.connectorTypes ?? []) {
    // A legacy in-memory drawing may still have the equivalent geometry under
    // this ID even if its descriptor has not been captured yet.
    const same =
      snapshot.type === "connector" &&
      connector.id === snapshot.id &&
      sameSnapshot(connectorSnapshot(snapshot), connector);
    if (!same) used.add(connector.id);
  }
  // Preserve a free local alias when copying from another drawing. A library may also
  // have a component whose actual ID happens to look like one of our aliases.
  const free = (id: string): boolean => !used.has(id) && (id === sourceId || !componentById(id));
  let id = snapshot.id;
  if (!free(id)) {
    for (let suffix = 2; ; suffix++) {
      id = `${sourceId}~${suffix}`;
      if (free(id)) break;
    }
  }
  return { ...snapshot, id, ...(id === sourceId ? {} : { sourceComponentId: sourceId }) };
}

/** Capture one exact definition and its SVGs for new assignments or a pasted clipping. */
export function storeComponentSnapshot(doc: HarnessDoc, snapshot: DocumentComponent): string {
  const resolved = resolveComponentSnapshot(doc, snapshot);
  if (!(doc.components ?? []).includes(resolved)) (doc.components ??= []).push(structuredClone(resolved));
  return resolved.id;
}

/** Resolve a library component and the exact local version of its recommended connector. */
function libraryComponentChoice(doc: HarnessDoc, id: string): DocumentComponent | undefined {
  const snapshot = componentSnapshot(id);
  if (!snapshot) return undefined;
  if (isCableEquipmentComponent(snapshot) && snapshot.properties.connector) {
    const connector = componentSnapshot(snapshot.properties.connector.componentId);
    if (connector?.type === "connector") {
      const componentId = resolveComponentSnapshot(doc, connector).id;
      return resolveComponentSnapshot(doc, {
        ...snapshot,
        properties: {
          ...snapshot.properties,
          connector: { ...snapshot.properties.connector, componentId },
        },
      });
    }
  }
  return resolveComponentSnapshot(doc, snapshot);
}

/** Also accept a raw library snapshot from callers outside the catalogue chooser. */
export function resolveEquipmentChoice(doc: HarnessDoc, component: DocumentComponent): DocumentComponent {
  const resolved = resolveComponentSnapshot(doc, component);
  if (doc.components?.includes(resolved)) return resolved;
  const current = componentSnapshot(sourceComponentId(component));
  if (current && sameJson(snapshotContent(current), snapshotContent(component)))
    return libraryComponentChoice(doc, current.id) ?? resolved;
  return resolved;
}

export function libraryComponentChoices(doc: HarnessDoc, type?: LibraryComponentType): DocumentComponent[] {
  return libraryComponents.flatMap((component) => {
    if (type !== undefined && component.type !== type) return [];
    return libraryComponentChoice(doc, component.id) ?? [];
  });
}

export function findComponentChoice(
  doc: HarnessDoc,
  id: string,
  type: LibraryComponentType,
): DocumentComponent | undefined {
  const saved = doc.components?.find((component) => component.id === id && component.type === type);
  if (saved) return saved;
  // Current choices can have local IDs allocated for versions not yet used in this drawing.
  for (const sourceId of new Set([id, id.replace(/~\d+$/, "")])) {
    const choice = libraryComponentChoice(doc, sourceId);
    if (choice?.type === type && choice.id === id) return choice;
  }
  return undefined;
}

/** Resolve a physical assignment independently of currently installed library revisions.
 * Legacy raw models still support direct references, before their snapshots are captured. */
export function assignedComponentSnapshot(
  doc: HarnessDoc,
  id: string,
  type: LibraryComponentType,
): DocumentComponent | undefined {
  return (
    doc.components?.find((component) => component.id === id && component.type === type) ??
    (doc.componentAssignments === true ? undefined : findComponentChoice(doc, id, type))
  );
}

export function documentComponentChoices(doc: HarnessDoc, type: LibraryComponentType): DocumentComponent[] {
  const saved = (doc.components ?? []).filter((component) => component.type === type);
  const ids = new Set(saved.map(({ id }) => id));
  return [...saved, ...libraryComponentChoices(doc, type).filter((component) => !ids.has(component.id))];
}

export function captureComponentChoice(doc: HarnessDoc, id: string, type: LibraryComponentType): boolean {
  if (doc.components?.some((component) => component.id === id && component.type === type)) return false;
  const choice = findComponentChoice(doc, id, type);
  if (!choice) return false;
  storeComponentSnapshot(doc, choice);
  return true;
}

export function documentLibraryComponent<T extends LibraryComponentType>(
  doc: HarnessDoc,
  id: string,
  type: T,
): Extract<LibraryComponent, { type: T }> | undefined {
  const component = findComponentChoice(doc, id, type);
  return isLibraryComponent(component) && component.type === type
    ? (component as unknown as Extract<LibraryComponent, { type: T }>)
    : undefined;
}

export function assignedLibraryComponent<T extends LibraryComponentType>(
  doc: HarnessDoc,
  id: string,
  type: T,
): Extract<LibraryComponent, { type: T }> | undefined {
  const component = assignedComponentSnapshot(doc, id, type);
  return isLibraryComponent(component) && component.type === type
    ? (component as unknown as Extract<LibraryComponent, { type: T }>)
    : undefined;
}

export function componentChoiceLabel(
  doc: HarnessDoc,
  id: string,
  type: LibraryComponentType,
  field: "name" | "shortName",
): string | undefined {
  const choice = findComponentChoice(doc, id, type);
  return choice && documentComponentLabel([choice], id, type, field);
}

export function assignedComponentLabel(
  doc: HarnessDoc,
  id: string,
  type: LibraryComponentType,
  field: "name" | "shortName",
): string | undefined {
  const component = assignedComponentSnapshot(doc, id, type);
  return component && documentComponentLabel([component], id, type, field);
}

/** A document can carry descriptions of components absent from the bundled library.
 * Keep their JSON data, including fields unfamiliar to this version of the editor. */
export function normalizeDocumentComponents(raw: unknown): DocumentComponent[] {
  const components = new Map<string, DocumentComponent>();
  if (!Array.isArray(raw)) return [];
  for (const candidate of raw as unknown[]) {
    if (!record(candidate) || typeof candidate.id !== "string" || typeof candidate.type !== "string") {
      continue;
    }
    const id = candidate.id.trim();
    const type = candidate.type.trim();
    const key = componentKey(type, id);
    if (!id || !type || components.has(key)) continue;
    // The rest of the model is cloned on load. Do the same for arbitrary JSON properties.
    try {
      const copy = { ...(JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>), id, type };
      const component: DocumentComponent = { ...copy };
      if (typeof candidate.sourceComponentId !== "string" || !candidate.sourceComponentId.trim())
        delete component.sourceComponentId;
      else component.sourceComponentId = candidate.sourceComponentId.trim();
      if (record(candidate.artwork)) {
        // Keep SVG source as data. The renderer validates it before use, including
        // artwork from untrusted drawings made by a different version of the editor.
        component.artwork = Object.fromEntries(
          Object.entries(candidate.artwork).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        );
      } else if (candidate.artwork !== undefined) component.artwork = {};
      components.set(key, component);
    } catch {
      // The input can also come from a plugin rather than a JSON file.
    }
  }
  return [...components.values()];
}

function connectorSnapshot(component: DocumentComponent): ConnectorTypeDefinition | undefined {
  const { id, type, partNumber, manufacturer, series, properties } = component;
  if (type !== "connector" || !record(properties)) return undefined;
  return normalizeConnectorTypes([
    {
      id,
      partNumber,
      manufacturer,
      series,
      name: properties.catalogName,
      pins: properties.pins,
      wireSide: properties.wireSide,
      latchSide: properties.latchSide,
      topSide: properties.topSide,
    },
  ])[0];
}

/** On input, an explicit saved descriptor has priority, then a legacy snapshot. */
export function documentConnectorTypes(
  components: readonly DocumentComponent[],
  legacy: unknown,
): ConnectorTypeDefinition[] {
  const modern = components.flatMap((component) => {
    const snapshot = connectorSnapshot(component);
    return snapshot ? [snapshot] : [];
  });
  return normalizeConnectorTypes([...modern, ...normalizeConnectorTypes(legacy)]);
}

function sameSnapshot(first: ConnectorTypeDefinition | undefined, second: ConnectorTypeDefinition): boolean {
  return first !== undefined && JSON.stringify(first) === JSON.stringify(second);
}

function sameConnectorGeometry(first: ConnectorTypeDefinition, second: ConnectorTypeDefinition): boolean {
  const geometry = ({ pins, wireSide, latchSide, topSide }: ConnectorTypeDefinition) => ({
    pins: [...pins].sort(),
    wireSide,
    latchSide,
    topSide,
  });
  return sameJson(geometry(first), geometry(second));
}

function artworkSource(component: DocumentComponent): string {
  const legacy = record(component.properties) && component.properties.sourceConnectorId;
  return component.sourceComponentId || (typeof legacy === "string" && legacy) || component.id;
}

function samePartIdentity(component: DocumentComponent, current: DocumentComponent): boolean {
  return (
    component.type === current.type &&
    ["partNumber", "manufacturer", "series"].every((key) => (component[key] ?? "") === (current[key] ?? ""))
  );
}

function samePartProperties(component: DocumentComponent, current: DocumentComponent): boolean {
  const partProperties = (part: DocumentComponent) => {
    if (!record(part.properties)) return undefined;
    const properties = { ...part.properties };
    // Old catalogue-row metadata describes the user's presentation, rather than the physical part.
    delete properties.legacyCatalogRow;
    delete properties.symbol;
    delete properties.catalogName;
    return properties;
  };
  return component.unit === current.unit && sameJson(partProperties(component), partProperties(current));
}

/** Older heat-shrink variants can share a view without sharing a component identifier. */
function recoverHeatShrinkArtwork(component: DocumentComponent): Record<string, string> | undefined {
  if (component.type !== "heat-shrink" || !record(component.views)) return undefined;
  const resolved: [string, string][] = [];
  for (const [role, file] of Object.entries(component.views)) {
    if (typeof file !== "string") continue;
    const candidates = new Set<string>();
    for (const part of libraryComponents) {
      if (part.type !== component.type || !Object.hasOwn(part.views, role) || part.views[role] !== file)
        continue;
      const svg = componentSvg(part.id, role);
      if (svg !== undefined) candidates.add(svg);
    }
    const [svg] = candidates;
    if (candidates.size === 1 && svg !== undefined) resolved.push([role, svg]);
  }
  return resolved.length ? Object.fromEntries(resolved) : undefined;
}

/** Old snapshots lack artwork. Only attach it from a corresponding current definition. */
export function canUseLibraryArtwork(component: DocumentComponent, id = artworkSource(component)): boolean {
  const current = componentSnapshot(id);
  if (!current || id !== artworkSource(component) || !samePartIdentity(component, current)) return false;
  if (
    record(component.views) &&
    Object.keys(component.views).length &&
    !sameJson(component.views, current.views)
  )
    return false;
  if (component.type === "connector") {
    const saved = connectorSnapshot(component);
    const loaded = connectorSnapshot(current);
    return !!saved && !!loaded && sameConnectorGeometry(saved, loaded);
  }
  return samePartProperties(component, current);
}

function completeArtwork(component: DocumentComponent): DocumentComponent {
  if (component.artwork !== undefined) return component;
  const current = canUseLibraryArtwork(component) ? componentSnapshot(artworkSource(component)) : undefined;
  // Newly introduced terminal views are captured only at the explicit refresh boundary.
  if (component.type === "terminal" && !sameJson(component.views, current?.views)) return component;
  const artwork = current?.artwork ?? recoverHeatShrinkArtwork(component);
  return artwork ? { ...component, artwork } : component;
}

function completeTerminalViews(component: DocumentComponent, current: DocumentComponent): DocumentComponent {
  if (!samePartIdentity(component, current) || !samePartProperties(component, current)) return component;
  const views = record(component.views) ? component.views : {};
  const artwork = component.artwork ?? {};
  const currentViews = record(current.views) ? current.views : {};
  const addedViews = Object.entries(currentViews).filter(([role]) => !Object.hasOwn(views, role));
  // Keep the relationship between each saved filename and its artwork intact.
  const addedArtwork = Object.entries(current.artwork ?? {}).filter(
    ([role]) =>
      !Object.hasOwn(artwork, role) && (!Object.hasOwn(views, role) || views[role] === currentViews[role]),
  );
  if (!addedViews.length && !addedArtwork.length) return component;
  return {
    ...component,
    ...(addedViews.length ? { views: { ...views, ...Object.fromEntries(addedViews) } } : {}),
    ...(addedArtwork.length ? { artwork: { ...artwork, ...Object.fromEntries(addedArtwork) } } : {}),
  };
}

/** Keep user-entered catalogue metadata while updating the physical housing from the library. */
function refreshHousing(component: DocumentComponent, current: DocumentComponent): DocumentComponent {
  const refreshed = {
    ...current,
    id: component.id,
    ...(component.sourceComponentId || current.id !== component.id ? { sourceComponentId: current.id } : {}),
  };
  const definition = connectorSnapshot(current);
  if (!definition || !record(current.properties) || !record(component.properties)) return refreshed;

  const saved = component.properties;
  const properties = { ...current.properties };
  const row = saved.legacyCatalogRow;
  // Migration assigned these local IDs to separate entries of the same housing.
  const legacyAlias =
    typeof saved.sourceConnectorId === "string" ||
    (!!component.sourceComponentId && component.id.startsWith("legacy-connector-"));
  if (Array.isArray(row) && row.every((value) => typeof value === "string")) {
    const updated = row.slice();
    const nameColumn = fieldColumn("housings", "name");
    while (updated.length < catalogWidth("housings")) updated.push("");
    if (!legacyAlias && cell(row, nameColumn) === saved.catalogName) updated[nameColumn] = definition.name;
    updated[fieldColumn("housings", "partNumber")] = definition.partNumber;
    updated[fieldColumn("housings", "manufacturer")] = definition.manufacturer;
    updated[fieldColumn("housings", "series")] = definition.series;
    updated[fieldColumn("housings", "cavities")] = String(definition.pins.length);
    properties.legacyCatalogRow = updated;
  }
  if (typeof saved.symbol === "string") properties.symbol = saved.symbol;

  if (legacyAlias) {
    const aliasName = typeof saved.catalogName === "string" ? saved.catalogName : definition.name;
    const labels = { en: aliasName, it: aliasName, ru: aliasName };
    const valid = isLibraryComponent(component);
    properties.sourceConnectorId = current.id;
    properties.catalogName = aliasName;
    return {
      ...refreshed,
      name: valid ? component.name : labels,
      shortName: valid ? component.shortName : labels,
      properties,
    };
  }
  return { ...refreshed, properties };
}

/** Refresh saved housing definitions and complete terminal views while retaining local assignment IDs. */
export function refreshDocumentComponents(doc: HarnessDoc): void {
  if (!doc.components) return;
  const equipmentDependencies = equipmentConnectorKeys(doc);
  doc.components = doc.components.map((component) => {
    if (component.type !== "connector" && component.type !== "terminal") return component;
    // Recommended pins belong to this saved connector version, including in an unused equipment descriptor.
    if (equipmentDependencies.has(componentKey(component.type, component.id))) return component;
    const current = componentSnapshot(artworkSource(component));
    if (!current || current.type !== component.type) return component;
    if (component.type === "terminal") return completeTerminalViews(component, current);
    return refreshHousing(component, current);
  });
  const types = documentConnectorTypes(doc.components, undefined);
  if (types.length) doc.connectorTypes = types;
  else delete doc.connectorTypes;
}

/** A saved label belongs to the resolved connector definition only if its snapshot is valid and equivalent. */
export function documentConnectorLabel(
  components: readonly DocumentComponent[] | undefined,
  definition: ConnectorTypeDefinition,
  field: "name" | "shortName",
  locale?: string,
): string | undefined {
  const component = components?.find(({ id, type }) => id === definition.id && type === "connector");
  const normalized = normalizeConnectorTypes([definition])[0];
  if (!component || !normalized || !sameSnapshot(connectorSnapshot(component), normalized)) return undefined;
  return documentComponentLabel(components, definition.id, "connector", field, locale);
}

function describeConnector(snapshot: ConnectorTypeDefinition) {
  const { id, name, partNumber, manufacturer, series, pins, wireSide, latchSide, topSide } = snapshot;
  const names = { ru: name, en: name, it: name };
  return {
    schemaVersion: 1,
    id,
    type: "connector",
    partNumber,
    ...(manufacturer ? { manufacturer } : {}),
    ...(series ? { series } : {}),
    name: names,
    shortName: names,
    unit: "piece",
    properties: {
      catalogName: name,
      pins,
      wireSide,
      latchSide,
      ...(topSide ? { topSide } : {}),
    },
    views: {},
  };
}

function mergeConnectorDescription(
  existing: DocumentComponent,
  snapshot: ConnectorTypeDefinition,
): DocumentComponent {
  if (sameSnapshot(connectorSnapshot(existing), snapshot)) {
    // Older snapshots use empty strings where the new descriptor makes these fields optional.
    const canonical = { ...existing };
    if (!snapshot.manufacturer) delete canonical.manufacturer;
    if (!snapshot.series) delete canonical.series;
    return canonical;
  }
  const descriptor = describeConnector(snapshot);
  const properties = record(existing.properties) ? { ...existing.properties } : {};
  // A removed projection must not be reintroduced by metadata from the old snapshot.
  delete properties.topSide;
  const merged = {
    ...existing,
    ...descriptor,
    name: existing.name ?? descriptor.name,
    shortName: existing.shortName ?? descriptor.shortName,
    views: existing.views ?? descriptor.views,
    properties: { ...properties, ...descriptor.properties },
  };
  if (!snapshot.manufacturer) delete merged.manufacturer;
  if (!snapshot.series) delete merged.series;
  const old = connectorSnapshot(existing);
  if (old && !sameConnectorGeometry(old, snapshot)) merged.artwork = {};
  return merged;
}

type ComponentReferences = Pick<
  HarnessDoc,
  "nodes" | "segments" | "tables" | "production" | "equipment" | "components"
>;

function productionReferenceKeys(doc: ComponentReferences): Set<string> {
  const keys = new Set<string>();
  const add = (id: string, type: string): void => {
    keys.add(componentKey(type, id));
  };
  for (const id of Object.values(doc.production?.wireMaterials ?? {})) add(id, "wire");
  for (const material of doc.production?.extraMaterials ?? [])
    add(material.componentId, material.componentType);
  for (const assembly of Object.values(doc.production?.assemblies ?? {})) {
    if (assembly.secondaryLock?.mode === "part") add(assembly.secondaryLock.componentId, "accessory");
    for (const cavity of Object.values(assembly.cavities ?? {})) {
      if (cavity.seal?.mode === "part") add(cavity.seal.componentId, "accessory");
      if (cavity.vacant?.mode === "plug") add(cavity.vacant.componentId, "accessory");
    }
  }
  return keys;
}

/** Recommended connectors are part of the equipment descriptor, even when the end uses another housing. */
function equipmentConnectorKeys(doc: ComponentReferences): Set<string> {
  const keys = new Set<string>();
  for (const component of doc.components ?? []) {
    if (isCableEquipmentComponent(component) && component.properties.connector)
      keys.add(componentKey("connector", component.properties.connector.componentId));
  }
  return keys;
}

/** Assignment IDs used by the whole drawing, or by a clipping. */
export function componentReferenceKeys(doc: ComponentReferences): Set<string> {
  const keys = new Set([...productionReferenceKeys(doc), ...equipmentConnectorKeys(doc)]);
  const add = (id: string | undefined, ...types: LibraryComponentType[]): void => {
    if (id) for (const type of types) keys.add(componentKey(type, id));
  };
  for (const instance of doc.equipment ?? []) {
    add(instance.componentId, "equipment");
    if ("connection" in instance && instance.connection === "direct")
      for (const fuseId of Object.values(instance.fuseSlots)) add(fuseId, "fuse");
  }
  for (const table of doc.tables) {
    add(table.connectorTypeId, "connector");
    add(table.legacyHousingId, "connector");
  }
  for (const segment of doc.segments) for (const id of segment.protection ?? []) add(id, "conduit", "tape");
  for (const node of doc.nodes) {
    add(node.junctionProtection?.productId, "fitting");
    add(node.endProtection?.bootId, "boot");
    for (const contact of node.endProtection?.contacts ?? []) {
      add(contact.terminalId, "terminal");
      add(contact.insulatorId, "insulator");
      if (contact.heatShrink) add(contact.heatShrink.productId ?? "heat-shrink", "heat-shrink");
    }
  }
  return keys;
}

/**
 * Collect descriptions at serialization time, leaving the living drawing untouched.
 * References on the drawing still use their original ids and catalogue entries.
 */
function collectDocumentComponents(
  doc: HarnessDoc,
  captureLibrary: boolean,
  previous?: HarnessDoc,
): DocumentComponent[] {
  const components = new Map(
    (doc.components ?? []).map((component) => [componentKey(component.type, component.id), component]),
  );
  const previousKeys = previous && componentReferenceKeys(previous);
  const productionKeys = productionReferenceKeys(doc);
  const equipmentKeys = equipmentConnectorKeys(doc);
  const mayCapture = (key: string): boolean => captureLibrary && !previousKeys?.has(key);
  const addKnown = (id: string, type: LibraryComponentType): void => {
    const key = componentKey(type, id);
    if (!mayCapture(key)) return;
    const existing = components.get(key);
    if (existing) {
      components.set(key, completeArtwork(existing));
      return;
    }
    const component = findComponentChoice(doc, id, type) ?? componentSnapshot(id);
    if (component?.type === type) components.set(key, component);
  };

  for (const snapshot of normalizeConnectorTypes(doc.connectorTypes)) {
    const key = componentKey("connector", snapshot.id);
    const existing = components.get(key);
    if (existing) {
      const merged = mergeConnectorDescription(existing, snapshot);
      components.set(key, mayCapture(key) ? completeArtwork(merged) : merged);
    } else if (
      mayCapture(key) &&
      sameSnapshot(
        builtInConnectorTypes.find(({ id }) => id === snapshot.id),
        snapshot,
      )
    ) {
      addKnown(snapshot.id, "connector");
    } else {
      components.set(key, describeConnector(snapshot));
    }
  }

  for (const key of componentReferenceKeys(doc)) {
    // Production choices in a canonical saved drawing must resolve to their own
    // snapshots. Capture explicit new edits, but don't substitute a newer library
    // version for a missing production snapshot during reload.
    const [type, id] = JSON.parse(key) as [LibraryComponentType, string];
    if (
      doc.componentAssignments &&
      !previous &&
      (productionKeys.has(key) || equipmentKeys.has(key) || type === "equipment")
    )
      continue;
    addKnown(id, type);
  }

  if (doc.componentAssignments)
    return [...components.values()].sort(
      (a, b) => a.type.localeCompare(b.type, "en") || a.id.localeCompare(b.id, "en"),
    );

  // A manually filled catalogue entry is linked only by a uniquely known part
  // number of the appropriate kind. Its name, other cells and generic drawing
  // geometry are not changed by including the description.
  const manualHousings = new Set(
    doc.tables
      .filter((table) => table.kind === "table" && !table.connectorTypeId)
      .map((table) => partKey(table.housing ?? "")),
  );
  const terminations = usageMap(doc, "terminations");
  for (const [kind, type] of [
    ["housings", "connector"],
    ["terminations", "terminal"],
  ] as const) {
    const catalog = catalogOf(doc, kind);
    if (!catalog) continue;
    const column = fieldColumn(kind, "partNumber");
    for (const row of catalog.rows) {
      const name = partKey(row[0] ?? "");
      if (!name || !(kind === "housings" ? manualHousings.has(name) : terminations.has(name))) continue;
      const partNumber = partKey(row[column] ?? "");
      if (!partNumber) continue;
      const matches = libraryComponents.filter(
        (component) => component.type === type && partKey(component.partNumber) === partNumber,
      );
      if (matches.length === 1) addKnown(matches[0]!.id, type);
    }
  }

  return [...components.values()].sort(
    (a, b) => a.type.localeCompare(b.type, "en") || a.id.localeCompare(b.id, "en"),
  );
}

function sameCaptureReferences(doc: HarnessDoc, previous: HarnessDoc): boolean {
  if (doc.componentAssignments !== true || previous.componentAssignments !== true) return false;
  if (!jsonEqual(doc.components, previous.components)) return false;
  if (!jsonEqual(doc.connectorTypes, previous.connectorTypes)) return false;
  const keys = componentReferenceKeys(doc);
  const old = componentReferenceKeys(previous);
  if (keys.size !== old.size) return false;
  for (const key of keys) if (!old.has(key)) return false;
  return true;
}

/** Commit the snapshots at load and edit boundaries, before the next library update. */
export function captureDocumentComponents(doc: HarnessDoc, previous?: HarnessDoc): void {
  if (previous && sameCaptureReferences(doc, previous)) return;
  const components = collectDocumentComponents(doc, true, previous);
  if (components.length) {
    doc.components = components;
    const typed = new Set(doc.tables.map(({ connectorTypeId }) => connectorTypeId));
    const types = normalizeConnectorTypes([
      ...(doc.connectorTypes ?? []),
      ...documentConnectorTypes(
        components.filter(({ id }) => typed.has(id)),
        undefined,
      ),
    ]);
    if (types.length) doc.connectorTypes = types;
  }
}

/** Canonical drawings already capture library data on load and assignment. Legacy callers can
 * still serialize a raw model by resolving its descriptions from the current library. */
export function savedDocumentComponents(doc: HarnessDoc): DocumentComponent[] {
  return collectDocumentComponents(doc, doc.componentAssignments !== true);
}
