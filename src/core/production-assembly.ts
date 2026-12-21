import type { Translate } from "@/i18n";
import { SHARED_TERMINAL_COLUMNS } from "../../shared/production-table.mjs";
import { colorsOf } from "./colors";
import { cell, tableColumns, tableForNode } from "./doc";
import { documentConnectorTypes } from "./document-components";
import { equipmentForNode } from "./equipment";
import { connectorTypeConflicts } from "./connector-types";
import {
  approvalBasis,
  partNumber,
  physicalContactWires,
  productionContactNode,
  productionPart,
  productionTerminal,
  validProductionWireEnd,
  wireEndsBasis,
  type CrimpWireEnd,
} from "./production-crimp";
import { normalizeProductionSettings, productionColumns, productionIssue } from "./production-settings";
import { appendSharedTerminalRows } from "./production-table-groups";
import { compareContactLabels } from "./termination-table";
import type {
  AssemblyPart,
  CavityAssemblySetting,
  ConnectorAssemblySetting,
  ProductionCell,
  ProductionReport,
  ProductionSharedTerminalGroup,
} from "./production-types";
import type { ConnectorTypeDefinition, DocumentComponent, HarnessDoc, HNode, WireContact } from "./types";

export interface AssemblyCavity {
  pin: string;
  occupied: boolean;
  contactIds: string[];
  wires: CrimpWireEnd[];
}

export interface AssemblyTarget {
  nodeId: string;
  label: string;
  partNumber: string;
  cavities: AssemblyCavity[];
  confirmed: boolean;
}

export type AssemblyAccessoryRole = "seal" | "plug" | "secondary-lock";

/** Production accessories must be exact document snapshots of the correct physical role. */
export function assemblyAccessory(
  doc: HarnessDoc,
  componentId: string,
  role: AssemblyAccessoryRole,
): DocumentComponent | undefined {
  const part = productionPart(doc, componentId, "accessory");
  const properties = part?.properties as Record<string, unknown> | undefined;
  return part?.unit === "piece" && properties?.role === role ? part : undefined;
}

interface CavityDetails {
  cavity: AssemblyCavity;
  contacts: WireContact[];
  terminal?: DocumentComponent;
  seal?: DocumentComponent;
  plug?: DocumentComponent;
  setting?: CavityAssemblySetting;
}

interface AssemblyEvaluation {
  target: AssemblyTarget;
  housingLabel: string;
  node: HNode;
  basis: string;
  geometry?: ConnectorTypeDefinition;
  cavities: CavityDetails[];
  unmatched: WireContact[];
  lock?: DocumentComponent;
  boot?: DocumentComponent;
  setting?: ConnectorAssemblySetting;
  problems: { code: string; ref: string }[];
  approvalProblem?: string;
}

function filled(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function partValid(setting: AssemblyPart | undefined, part: DocumentComponent | undefined): boolean {
  return setting?.mode === "none" || setting?.mode === "included" || (setting?.mode === "part" && !!part);
}

/** An article already written separately in the catalogue name needs no repeated suffix. */
function containsArticle(name: string, article: string): boolean {
  if (!article) return false;
  const escaped = article.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const token = `(?:${escaped}|\\(${escaped}\\)|\\[${escaped}\\])`;
  return new RegExp(`(?:^|\\s)${token}(?:$|\\s)`, "u").test(name);
}

function evaluate(doc: HarnessDoc, node: HNode): AssemblyEvaluation {
  const table = tableForNode(doc, node.id);
  const housing = doc.components?.find(
    ({ id, type, unit }) => id === table?.connectorTypeId && type === "connector" && unit === "piece",
  );
  // The drawing's projection adapter and assigned descriptor must agree; the
  // installed library cannot supply missing pin geometry for a work instruction.
  const snapshot = housing && documentConnectorTypes([housing], undefined)[0];
  const catalogName = (housing?.properties as Record<string, unknown> | undefined)?.catalogName;
  const housingName = snapshot?.name ?? (filled(catalogName) ? catalogName.trim() : "");
  const article = partNumber(housing).trim();
  const housingLabel = [housingName, containsArticle(housingName, article) ? "" : article]
    .filter(Boolean)
    .join(" · ");
  const saved = doc.connectorTypes?.find(({ id }) => id === table?.connectorTypeId);
  const geometry = snapshot && saved && approvalBasis(snapshot) === approvalBasis(saved) ? saved : undefined;
  const setting = doc.production?.assemblies?.[node.id];
  const contacts = (doc.contacts ?? []).filter(
    (contact) => productionContactNode(doc, contact)?.id === node.id,
  );
  const label = node.name || node.id;
  const problems: AssemblyEvaluation["problems"] = [];
  const issue = (code: string, pin?: string) => problems.push({ code, ref: pin ? `${label}.${pin}` : label });

  if (!geometry || !table || connectorTypeConflicts(doc).some(({ tableId }) => tableId === table.id)) {
    issue("assemblyGeometry");
  }
  if (housing && !filled(housing.partNumber)) issue("bomMissingPartNumber");
  if (!doc.contacts || !doc.wires) issue("assemblyWiringUnknown");
  if (!filled(setting?.instructions) || !filled(setting?.source)) issue("assemblyInstructions");
  const lockChoice = setting?.secondaryLock;
  const lock =
    lockChoice?.mode === "part"
      ? assemblyAccessory(doc, lockChoice.componentId, "secondary-lock")
      : undefined;
  if (!partValid(lockChoice, lock)) issue("assemblyLock");

  const bootId = node.endProtection?.bootId;
  const boot = productionPart(doc, bootId, "boot");
  if (bootId && !boot) issue("assemblyBoot");

  const unmatched = contacts.filter((contact) => !geometry?.pins.includes(contact.cavity));
  if (unmatched.length) issue("assemblyCavity");
  for (const id of Object.keys(setting?.cavities ?? {})) {
    if (!geometry?.pins.includes(id)) issue("assemblyStaleCavity", id);
  }
  for (const assigned of node.endProtection?.contacts ?? []) {
    if (assigned.terminalId && !contacts.some(({ id }) => id === assigned.contactId))
      issue("assemblyTerminal");
  }

  const cavities = (geometry?.pins ?? []).map((pin): CavityDetails => {
    const matches = contacts.filter(({ cavity }) => cavity === pin);
    const wires = matches.flatMap(({ id }) => physicalContactWires(doc, id));
    const rawTerminals =
      node.endProtection?.contacts.filter(
        ({ contactId, terminalId }) => !!terminalId && matches.some(({ id }) => contactId === id),
      ) ?? [];
    const occupied = !!wires.length || !!rawTerminals.length;
    const terminal = matches.length === 1 ? productionTerminal(doc, matches[0]!) : undefined;
    const cavitySetting = setting?.cavities?.[pin];
    const seal =
      cavitySetting?.seal?.mode === "part"
        ? assemblyAccessory(doc, cavitySetting.seal.componentId, "seal")
        : undefined;
    const plug =
      cavitySetting?.vacant?.mode === "plug"
        ? assemblyAccessory(doc, cavitySetting.vacant.componentId, "plug")
        : undefined;

    if (matches.length > 1 || matches.some(({ unconfirmed }) => unconfirmed)) issue("assemblyCavity", pin);
    if (wires.some((wire) => !validProductionWireEnd(doc, wire.contactId, wire))) {
      issue("assemblyWire", pin);
    }
    if (table && !table.rows.some((row) => cell(row, tableColumns(table).cavity) === pin)) {
      issue("assemblyCavity", pin);
    }
    if (occupied) {
      if (!terminal) issue("assemblyTerminal", pin);
      if (!partValid(cavitySetting?.seal, seal)) issue("assemblySeal", pin);
      if (cavitySetting?.vacant) issue("assemblyStaleCavity", pin);
    } else {
      if (!(cavitySetting?.vacant?.mode === "open" || (cavitySetting?.vacant?.mode === "plug" && plug)))
        issue("assemblyVacant", pin);
      if (cavitySetting?.seal) issue("assemblyStaleCavity", pin);
    }
    return {
      cavity: { pin, occupied, contactIds: matches.map(({ id }) => id).sort(), wires },
      contacts: matches,
      terminal,
      seal,
      plug,
      setting: cavitySetting,
    };
  });

  const normalized = normalizeProductionSettings({ assemblies: { [node.id]: setting } })?.assemblies?.[
    node.id
  ];
  const basis = approvalBasis([
    { id: node.id, name: node.name, style: node.style, facing: node.facing, mate: node.mate },
    housing,
    geometry,
    boot,
    lock,
    node.endProtection,
    cavities.map(({ cavity, contacts, terminal, seal, plug }) => [
      cavity.pin,
      cavity.occupied,
      contacts,
      wireEndsBasis(doc, cavity.wires),
      terminal,
      seal,
      plug,
    ]),
    normalized && { ...normalized, approvalBasis: undefined },
  ]);
  const confirmed = !problems.length && setting?.approvalBasis === basis;
  const target: AssemblyTarget = {
    nodeId: node.id,
    label,
    partNumber: partNumber(housing),
    cavities: cavities.map(({ cavity }) => cavity).sort((a, b) => compareContactLabels(a.pin, b.pin)),
    confirmed,
  };
  return {
    target,
    housingLabel,
    node,
    basis,
    geometry,
    cavities,
    unmatched,
    lock,
    boot,
    setting,
    problems,
    approvalProblem: confirmed ? undefined : setting?.approvalBasis ? "assemblyStale" : "assemblyUnconfirmed",
  };
}

function requiresAssembly(doc: HarnessDoc, node: HNode): boolean {
  if (node.kind !== "connector" || node.style === "splice") return false;
  if (equipmentForNode(doc, node.id)?.equipmentNodeId === node.id) return false;
  const table = tableForNode(doc, node.id);
  // An existing bare terminal has no housing or cavity map to assemble.
  const bare = node.endProtection?.contacts.some(({ contactId, terminalId }) => !contactId && !!terminalId);
  return !!table?.connectorTypeId || !!table?.housing || (node.style === "plug" && !bare);
}

function evaluations(doc: HarnessDoc): AssemblyEvaluation[] {
  return doc.nodes.filter((node) => requiresAssembly(doc, node)).map((node) => evaluate(doc, node));
}

export function assemblyTargets(doc: HarnessDoc): AssemblyTarget[] {
  return evaluations(doc).map(({ target }) => target);
}

export function assemblyCavityTargets(doc: HarnessDoc, nodeId: string): AssemblyCavity[] {
  const node = doc.nodes.find(({ id }) => id === nodeId);
  return node && requiresAssembly(doc, node) ? evaluate(doc, node).target.cavities : [];
}

export function confirmAssembly(doc: HarnessDoc, nodeId: string): boolean {
  const node = doc.nodes.find(({ id }) => id === nodeId);
  if (!node || !requiresAssembly(doc, node)) return false;
  const result = evaluate(doc, node);
  if (!result.setting || result.problems.length || result.target.confirmed) return false;
  result.setting.approvalBasis = result.basis;
  return true;
}

function partDisplay(
  t: Translate,
  mode: string | undefined,
  part: DocumentComponent | undefined,
): string | null {
  if (!mode) return null;
  if (mode === "part" || mode === "plug") return partNumber(part) || null;
  return t(`production.part.${mode}`);
}

/** Use portable colour names/codes and canonical RGB for every export. */
function colorSwatch(value: ProductionCell | undefined): string[] | null {
  const bands = colorsOf(value, false);
  if (!bands?.every((color) => typeof color === "string" && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(color)))
    return null;
  return bands.map((color) => {
    const hex = color.toLowerCase();
    return hex.length === 4 ? `#${[...hex.slice(1)].map((digit) => digit + digit).join("")}` : hex;
  });
}

export function buildAssemblyReport(doc: HarnessDoc, t: Translate): ProductionReport {
  const records = evaluations(doc);
  const title = t("production.assembly");
  const columns = productionColumns(t, [
    "connector",
    "housing",
    "cavity",
    "wireLabel",
    "color",
    "section",
    "terminal",
    "seal",
    "vacant",
    "secondaryLock",
    "boot",
    "instructions",
    "source",
    "status",
  ]);
  const colorColumn = columns.findIndex(({ id }) => id === "color");
  const issues = records.flatMap(({ target, problems, approvalProblem }) => {
    const reasons = [...problems, ...(approvalProblem ? [{ code: approvalProblem, ref: target.label }] : [])];
    return reasons.map(({ code, ref }) => productionIssue(t, code, ref, { type: "node", id: target.nodeId }));
  });
  for (const id of Object.keys(doc.production?.assemblies ?? {})) {
    if (!records.some(({ target }) => target.nodeId === id))
      issues.push(productionIssue(t, "assemblyMissingConnector", id));
  }

  return {
    id: "assembly",
    title,
    issues,
    tables: records.map((record) => {
      const { target, housingLabel, node, geometry, cavities, unmatched, setting, lock, boot } = record;
      const row = (
        pin: string,
        wire: CrimpWireEnd | undefined,
        terminal: DocumentComponent | undefined,
        cavitySetting?: CavityAssemblySetting,
        seal?: DocumentComponent,
        plug?: DocumentComponent,
      ) => [
        target.label,
        housingLabel || null,
        pin,
        wire?.label ?? null,
        wire?.color ?? null,
        wire?.section ?? null,
        partNumber(terminal) || null,
        partDisplay(t, cavitySetting?.seal?.mode, seal),
        partDisplay(t, cavitySetting?.vacant?.mode, plug),
        partDisplay(t, setting?.secondaryLock?.mode, lock),
        node.endProtection?.bootId ? partNumber(boot) || null : t("production.part.none"),
        setting?.instructions ?? null,
        setting?.source ?? null,
        t(target.confirmed ? "production.status.approved" : "production.status.draft"),
      ];
      const rows: ProductionCell[][] = [];
      const sharedTerminalGroups: ProductionSharedTerminalGroup[] = [];
      // Sort the presentation, including unknown contacts, independently of
      // saved housing geometry and the approval fingerprint.
      const entries = [
        ...cavities.map((detail) => ({ pin: detail.cavity.pin, detail })),
        ...unmatched.map((contact) => ({ pin: contact.cavity, contact })),
      ].sort((a, b) => compareContactLabels(a.pin, b.pin));
      for (const entry of entries) {
        if ("contact" in entry) {
          // Invalid/inferred ends stay visible, without becoming genuine pins.
          const contact = entry.contact;
          const wires = physicalContactWires(doc, contact.id);
          const terminal = productionTerminal(doc, contact);
          for (const wire of wires.length ? wires : [undefined]) {
            rows.push(row(contact.cavity, wire, terminal));
          }
          continue;
        }
        const { cavity, terminal, seal, plug, setting } = entry.detail;
        const memberRows = (cavity.wires.length ? cavity.wires : [undefined]).map((wire) =>
          row(cavity.pin, wire, terminal, setting, seal, plug),
        );
        appendSharedTerminalRows(
          rows,
          sharedTerminalGroups,
          columns,
          SHARED_TERMINAL_COLUMNS.assembly,
          memberRows,
          `${target.label} · ${cavity.pin}`,
        );
      }
      if (!rows.length) rows.push(row("", undefined, undefined));
      const colorSwatches = rows.map((cells) => colorSwatch(cells[colorColumn]));
      return {
        id: target.nodeId,
        title: [target.label, housingLabel].filter(Boolean).join(" · "),
        columns,
        rows,
        ...(colorSwatches.some((swatch) => swatch !== null) ? { colorSwatches } : {}),
        ...(sharedTerminalGroups.length ? { sharedTerminalGroups } : {}),
        sharedTerminalColumnLabel: t("production.column.sharedTerminal"),
        ...(geometry ? { connectorNodeId: target.nodeId } : {}),
      };
    }),
  };
}
