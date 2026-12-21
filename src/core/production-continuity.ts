import type { Translate } from "@/i18n";
import { connectorEndTargets } from "./connector-end-protection";
import { cavityTables, cell, nodeForTable } from "./doc";
import { validProductionTerminationGroup } from "./production-crimp";
import { productionColumns, productionIssue } from "./production-settings";
import type { ProductionCell, ProductionReport, ProductionTable } from "./production-types";
import type { HarnessDoc, HNode, PhysicalWire, WireContact } from "./types";
import { contactLabel } from "./wiring";

/** Components of a graph of actual contacts, with path compression. */
class ContactSets {
  private readonly parent = new Map<string, string>();
  private readonly size = new Map<string, number>();

  constructor(ids: Iterable<string>) {
    for (const id of ids) {
      this.parent.set(id, id);
      this.size.set(id, 1);
    }
  }

  root(id: string): string {
    let root = id;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    let current = id;
    while (current !== root) {
      const next = this.parent.get(current)!;
      this.parent.set(current, root);
      current = next;
    }
    return root;
  }

  join(a: string, b: string): void {
    let left = this.root(a);
    let right = this.root(b);
    if (left === right) return;
    if (this.size.get(left)! < this.size.get(right)!) [left, right] = [right, left];
    this.parent.set(right, left);
    this.size.set(left, this.size.get(left)! + this.size.get(right)!);
  }
}

function addTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const entries = map.get(key) ?? [];
  entries.push(value);
  map.set(key, entries);
}

export function buildContinuityReport(doc: HarnessDoc, t: Translate): ProductionReport {
  const report: ProductionReport = {
    id: "continuity",
    title: t("production.report.continuity"),
    tables: [],
    issues: [],
  };
  const table = (id: string, fields: string[]): ProductionTable => {
    const result = {
      id,
      title: t(`production.table.${id}`),
      columns: productionColumns(t, fields),
      rows: [] as ProductionCell[][],
    };
    report.tables.push(result);
    return result;
  };
  const membership = table("continuityNets", ["net", "contact", "contactId", "reference"]);
  const checks = table("continuityChecks", ["net", "from", "to", "expected", "result", "notes"]);
  const isolation = table("isolationChecks", [
    "fromNet",
    "from",
    "toNet",
    "to",
    "expected",
    "result",
    "notes",
  ]);
  const isolated = table("isolatedContacts", ["net", "contact", "contactId"]);
  const parallel = table("parallelWires", ["net", "from", "to", "wires", "notes"]);
  const issue = (code: string, ref?: string, node?: HNode): void => {
    report.issues.push(productionIssue(t, code, ref, node ? { type: "node", id: node.id } : undefined));
  };
  if (!doc.contacts || !doc.wires) {
    issue("wiringRequired");
    return report;
  }
  const byId = new Map<string, WireContact[]>();
  for (const contact of doc.contacts) addTo(byId, contact.id, contact);
  const contacts = new Map<string, WireContact>();
  for (const [id, entries] of byId) {
    if (!id.trim() || entries.length !== 1) issue("duplicateContactId", id);
    else contacts.set(id, entries[0]!);
  }

  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const named = new Map<string, HNode[]>();
  for (const node of doc.nodes) if (node.name) addTo(named, node.name, node);
  const tables = new Map(cavityTables(doc).map((ct) => [ct.table.id, ct]));
  const numberedNodes = new Set<string>();
  for (const { table: cavityTable, cols } of tables.values()) {
    const node = nodeForTable(doc, cavityTable);
    if (node && cavityTable.rows.some((row) => cell(row, cols.cavity))) numberedNodes.add(node.id);
  }
  const positions = new Map<string, Map<string, WireContact[]>>();
  const contactNodes = new Map<string, HNode>();
  const displayLabels = new Map<string, WireContact[]>();
  const wireEndpoints = new Set(doc.wires.flatMap(({ from, to }) => [from, to]));
  const endTargets = new Map(doc.nodes.map((node) => [node.id, connectorEndTargets(doc, node.id)]));
  const present = new Set<string>();
  for (const contact of contacts.values()) {
    const label = contactLabel(contact);
    addTo(displayLabels, label, contact);
    const owners = named.get(contact.owner) ?? [];
    const cavityTable = contact.tableId ? tables.get(contact.tableId) : undefined;
    const node = contact.nodeId ? nodes.get(contact.nodeId) : owners.length === 1 ? owners[0] : undefined;
    // A row naming a cavity is not an installed electrical contact. Match the
    // assembly report's occupancy rule: a physical wire end or an explicitly
    // assigned terminal. Bare terminals use the empty assignment target.
    if (
      wireEndpoints.has(contact.id) ||
      (node &&
        endTargets
          .get(node.id)
          ?.some(
            ({ contactIds, assignment }) => contactIds.includes(contact.id) && !!assignment?.terminalId,
          )) ||
      node?.endProtection?.contacts.some(
        ({ contactId, terminalId }) => contactId === (contact.cavity ? contact.id : "") && !!terminalId,
      )
    ) {
      present.add(contact.id);
    }
    const tableValid =
      !contact.tableId ||
      (cavityTable?.owner === contact.owner && nodeForTable(doc, cavityTable.table)?.id === node?.id);
    if (contact.unconfirmed) issue("contactUnconfirmed", label, node);
    if (
      !node ||
      node.kind !== "connector" ||
      node.name !== contact.owner ||
      owners.length !== 1 ||
      !tableValid ||
      (node.style === "splice" ? !!contact.cavity : !contact.cavity && numberedNodes.has(node.id))
    ) {
      issue("contactTargetInvalid", label, node);
      continue;
    }
    contactNodes.set(contact.id, node);
    const cavities = positions.get(node.id) ?? new Map<string, WireContact[]>();
    addTo(cavities, contact.cavity, contact);
    positions.set(node.id, cavities);
  }
  const display = (contact: WireContact): string => {
    const label = contactLabel(contact);
    return (displayLabels.get(label)?.length ?? 0) > 1 ? `${label} [${contact.id}]` : label;
  };

  // The links within a splice or a pair of mated cavities carry no physical wire.
  // Keep that graph separately to identify wires which cannot be distinguished
  // by a measurement on their common electrical endpoints.
  const joints = new ContactSets(present);
  const nets = new ContactSets(present);
  const join = (a: string, b: string): void => {
    joints.join(a, b);
    nets.join(a, b);
  };
  for (const [nodeId, cavities] of positions) {
    const node = nodes.get(nodeId)!;
    for (const entries of cavities.values()) {
      if (entries.length <= 1) continue;
      issue("duplicateContactPosition", contactLabel(entries[0]!), node);
      // The physical splice has no numbered cavity: contacts on that splice
      // describe the same conductor junction, even in this inconsistent data.
      if (node.style === "splice") {
        const installed = entries.filter(({ id }) => present.has(id));
        for (const other of installed.slice(1)) join(installed[0]!.id, other.id);
      }
    }
  }
  // An explicitly shared terminal connects the separate W-labelled contacts
  // without changing their physical wires or their addresses in the drawing.
  for (const node of doc.nodes) {
    for (const group of node.endProtection?.groups ?? []) {
      const target = endTargets.get(node.id)?.find(({ contactId }) => contactId === group.id);
      if (!target?.explicit || !validProductionTerminationGroup(doc, node, target)) {
        issue("contactTargetInvalid", `${node.name || node.id}.${target?.label ?? group.id}`, node);
        continue;
      }
      const installed = target.contactIds.filter(
        (id) => present.has(id) && contactNodes.get(id)?.id === node.id,
      );
      for (const id of installed.slice(1)) join(installed[0]!, id);
    }
  }
  const degree = new Map<string, number>();
  for (const { a, b } of doc.segments) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  const paired = new Set<string>();
  for (const node of doc.nodes) {
    if (!node.mate || paired.has(node.id)) continue;
    const other = nodes.get(node.mate);
    if (
      !other ||
      other.id === node.id ||
      other.mate !== node.id ||
      node.kind !== "connector" ||
      other.kind !== "connector" ||
      (degree.get(node.id) ?? 0) > 1 ||
      (degree.get(other.id) ?? 0) > 1
    ) {
      issue("mateInvalid", node.name, node);
      continue;
    }
    paired.add(node.id);
    paired.add(other.id);
    const here = positions.get(node.id);
    const there = positions.get(other.id);
    if (
      here?.get("")?.some(({ id }) => present.has(id)) ||
      there?.get("")?.some(({ id }) => present.has(id))
    ) {
      issue("mateCavityAmbiguous", `${node.name} / ${other.name}`, node);
    }
    if (!here || !there) continue;
    for (const [cavity, left] of here) {
      if (!cavity) continue;
      const right = there.get(cavity);
      if (!right || !left.some(({ id }) => present.has(id)) || !right.some(({ id }) => present.has(id)))
        continue;
      if (left.length !== 1 || right.length !== 1) {
        issue("mateCavityAmbiguous", `${node.name} / ${other.name} ${cavity}`, node);
        continue;
      }
      join(left[0]!.id, right[0]!.id);
    }
  }

  const byWire = new Map<string, PhysicalWire[]>();
  for (const wire of doc.wires) addTo(byWire, wire.id, wire);
  const wirePairs = new Map<string, PhysicalWire[]>();
  for (const [id, entries] of byWire) {
    if (!id.trim() || entries.length !== 1) {
      issue("duplicateWireId", id);
      continue;
    }
    const wire = entries[0]!;
    if (wire.ambiguous) issue("wireAmbiguous", wire.id);
    if (!contacts.has(wire.from) || !contacts.has(wire.to)) {
      issue("wireEndpointInvalid", wire.id);
      continue;
    }
    nets.join(wire.from, wire.to);
    const ends = [joints.root(wire.from), joints.root(wire.to)].sort();
    addTo(wirePairs, JSON.stringify(ends), wire);
  }

  const groups = new Map<string, WireContact[]>();
  for (const contact of contacts.values())
    if (present.has(contact.id)) addTo(groups, nets.root(contact.id), contact);
  const byNet = new Map<string, { name: string; ref: WireContact }>();
  for (const [root, members] of groups) {
    const name = `N${byNet.size + 1}`;
    // Prefer a connector pin or an external terminal as the test reference.
    const ref =
      members.find((contact) => {
        const node = contactNodes.get(contact.id);
        return node && node.style !== "splice" && !contact.unconfirmed;
      }) ?? members[0]!;
    byNet.set(root, { name, ref });
    for (const member of members) {
      membership.rows.push([name, display(member), member.id, display(ref)]);
      if (member.id !== ref.id) {
        checks.rows.push([name, display(ref), display(member), t("production.value.continuity"), "", ""]);
      }
    }
    if (members.length === 1) isolated.rows.push([name, display(ref), ref.id]);
  }

  // Once every contact is proved connected to its reference, one isolation
  // check per pair of independent nets suffices. Do not compare every contact
  // of one net with every contact of another.
  const representatives = [...byNet.values()];
  for (let i = 0; i < representatives.length; i++) {
    const a = representatives[i]!;
    for (let j = i + 1; j < representatives.length; j++) {
      const b = representatives[j]!;
      isolation.rows.push([
        a.name,
        display(a.ref),
        b.name,
        display(b.ref),
        t("production.value.isolation"),
        "",
        "",
      ]);
    }
  }
  for (const entries of wirePairs.values()) {
    const wire = entries[0]!;
    if (entries.length < 2 && joints.root(wire.from) !== joints.root(wire.to)) continue;
    parallel.rows.push([
      byNet.get(nets.root(wire.from))!.name,
      display(contacts.get(wire.from)!),
      display(contacts.get(wire.to)!),
      entries.map(({ id }) => id).join(", "),
      t("production.value.parallelIndistinguishable"),
    ]);
  }
  return report;
}
