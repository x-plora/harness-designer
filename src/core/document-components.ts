import { catalogOf, fieldColumn, usageMap } from "./catalog";
import {
  componentById,
  documentComponentLabel,
  libraryComponents,
  type LibraryComponentType,
} from "./component-library";
import { builtInConnectorTypes, normalizeConnectorTypes } from "./connector-types";
import { END_HEAT_SHRINK_CATALOGUE } from "./connector-end-protection";
import type { ConnectorTypeDefinition, DocumentComponent, HarnessDoc } from "./types";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const partKey = (partNumber: string): string => partNumber.trim().toLowerCase();
// Legacy connectors and protection products could share an id: their assignments
// already identify the applicable component type.
const componentKey = (type: string, id: string): string => JSON.stringify([type, id]);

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
      const copy = JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>;
      components.set(key, { ...copy, id, type });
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

/** A saved label belongs to the resolved connector definition only if its snapshot is valid and equivalent. */
export function documentConnectorLabel(
  components: readonly DocumentComponent[] | undefined,
  definition: ConnectorTypeDefinition,
  field: "name" | "shortName",
): string | undefined {
  const component = components?.find(({ id, type }) => id === definition.id && type === "connector");
  const normalized = normalizeConnectorTypes([definition])[0];
  if (!component || !normalized || !sameSnapshot(connectorSnapshot(component), normalized)) return undefined;
  return documentComponentLabel(components, definition.id, "connector", field);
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
  return merged;
}

/**
 * Collect descriptions at serialization time, leaving the living drawing untouched.
 * References on the drawing still use their original ids and catalogue entries.
 */
export function savedDocumentComponents(doc: HarnessDoc): DocumentComponent[] {
  const components = new Map(
    (doc.components ?? []).map((component) => [componentKey(component.type, component.id), component]),
  );
  const addKnown = (id: string | undefined, ...types: LibraryComponentType[]): void => {
    if (!id) return;
    const component = componentById(id);
    if (!component || !types.includes(component.type)) return;
    const key = componentKey(component.type, id);
    if (!components.has(key)) components.set(key, { ...component });
  };

  for (const snapshot of normalizeConnectorTypes(doc.connectorTypes)) {
    const key = componentKey("connector", snapshot.id);
    const existing = components.get(key);
    if (existing) {
      components.set(key, mergeConnectorDescription(existing, snapshot));
    } else if (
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

  for (const table of doc.tables) {
    if (table.kind === "table") addKnown(table.connectorTypeId, "connector");
  }
  for (const segment of doc.segments) {
    for (const id of segment.protection ?? []) addKnown(id, "conduit", "tape");
  }
  for (const node of doc.nodes) {
    addKnown(node.junctionProtection?.productId, "fitting");
    addKnown(node.endProtection?.bootId, "boot");
    for (const contact of node.endProtection?.contacts ?? []) {
      addKnown(contact.terminalId, "terminal");
      addKnown(contact.insulatorId, "insulator");
      if (contact.heatShrink) {
        const product = contact.heatShrink.productId;
        if (!product) addKnown("heat-shrink", "heat-shrink");
        else if (END_HEAT_SHRINK_CATALOGUE.some(({ id }) => id === product)) {
          addKnown(product, "heat-shrink");
        }
      }
    }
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
