/**
 * Data model. Single source of truth for the whole application: it is at once
 * the `.json` file format, the autosave payload and the undo snapshot. It must
 * stay serializable with `JSON.stringify`.
 */

import type { ProductionSettings, RevisionInfo } from "./production-types";

/** Format version. Documents without the field are accepted as they are. */
export const DOC_VERSION = 2;

export type NodeKind = "junction" | "connector";

/**
 * Termination style. The five built-in values are listed, but plugins may
 * register their own, which is why the type stays open to any string.
 */
export type ConnectorStyle = "plug" | "ring" | "faston" | "pin" | "splice" | "none" | (string & {});

export type JunctionOutlet = "A" | "B" | "C";
export type JunctionOutletSegments = Partial<Record<JunctionOutlet, string>>;

export interface JunctionFittingAssignment {
  productId: string;
  outletSegments: JunctionOutletSegments;
}

// An omitted productId is a legacy assignment whose material type was not specified.
export type EndHeatShrink =
  { mode: "terminal"; productId?: string } | { mode: "wires"; wireIds: string[]; productId?: string };

export interface EndContactProtection {
  /** Physical group ID, contact ID for an independent pin, or empty for a bare connector end. */
  contactId: string;
  terminalId?: string;
  insulatorId?: string;
  heatShrink?: EndHeatShrink;
}

/** An explicit shared physical termination, retaining the original electrical contact identities. */
export interface EndTerminationGroup {
  id: string;
  contactIds: string[];
}

export interface ConnectorEndProtection {
  bootId?: string;
  contacts: EndContactProtection[];
  groups?: EndTerminationGroup[];
}

export interface ProtectionSpecificationSettings {
  /** Additional millimetres of conduit to cut for each contiguous piece. */
  conduitAllowanceMm?: number;
  /** Metres of tape used per metre of protected route, per tape layer. */
  tapeMetresPerMetre?: number;
}

export interface HNode {
  id: string;
  x: number;
  y: number;
  kind: NodeKind;
  /** Connector name (C1, P1, W1…). Empty for junctions. */
  name: string;
  style: ConnectorStyle;
  /** Note references, e.g. "[1, 5]". */
  refs: string;
  /** A junction at which the adjoining protection routes were explicitly separated. */
  protectionBoundary?: true;
  junctionProtection?: JunctionFittingAssignment;
  endProtection?: ConnectorEndProtection;
  /**
   * The connector this one mates with, if any. Always reciprocal: the other
   * node names this one back, and `normalizeDoc` drops a link that does not.
   *
   * A mated pair is a joint in the harness, not a wire. Cavity 3 of one is
   * cavity 3 of the other, and the wire arriving at the joint and the wire
   * leaving it are two different wires that may well be two different colours.
   */
  mate?: string;
  /**
   * The way the connector points, when it has been said rather than worked out.
   *
   * Absent, it faces along the branch attached to it, which is right almost
   * always and is what every drawing made before this did. Set, it faces where
   * it was told: the symbol turns, its name follows, and in a square drawing
   * the cable leaves it along that axis.
   */
  facing?: "right" | "left" | "up" | "down";
}

export interface Segment {
  id: string;
  /** id of the start node */
  a: string;
  /** id of the end node */
  b: string;
  /** Length as free text, e.g. "600 mm". */
  len: string;
  /** Source of the length when it has been classified. */
  lengthSource?: "measured" | "estimated";
  refs: string;
  /** Catalogue IDs of the protective layers, from the bundle outward. */
  protection?: string[];
  /**
   * Points the branch bends through on its way from `a` to `b`, in order.
   *
   * Absent, which is the usual case, the branch is left to find its own way:
   * straight, or squared off automatically when the drawing is drawn square.
   * Present, it goes exactly this way and nothing rearranges it.
   *
   * A bend is not a node: nothing joins there, no wire ends there and it
   * carries no name: it only says the cable turns. Making it a node instead
   * would put a junction into the routing graph that no wire ever leaves by,
   * and every count of branches in the drawing would go wrong.
   */
  points?: Point[];
  /**
   * Turns an automatic corner the other way: across then along, rather than
   * along then across. Only ever consulted on a branch that has no bends of its
   * own in a drawing that is square.
   */
  flip?: boolean;
}

export interface Inline {
  id: string;
  /** id of the segment the label sits on */
  seg: string;
  /** parametric position along the segment, within [T_MIN, T_MAX] */
  t: number;
  text: string;
  color: string;
}

/**
 * `table` is any ordinary table, a connector's cavity table among them; `title`
 * is the title block. `housings` and `terminations` are the two catalogues a
 * drawing keeps of what its connectors are made of: there is at most one of
 * each, and the cavity tables point into them by name.
 */
export type TableKind = "table" | "title" | "housings" | "terminations";

export interface Table {
  id: string;
  x: number;
  y: number;
  kind: TableKind;
  title?: string;
  head?: string[];
  rows: string[][];
  /** id of the connector this cavity table belongs to. */
  node?: string;
  /**
   * Automatic mutual linking. While enabled (the default, i.e. field absent),
   * filling in a destination here also fills the matching cavity in the table
   * at the other end. Disabling it isolates the table: it writes to no other
   * connector and no other connector writes to it.
   */
  autoLink?: boolean;
  /**
   * The name the connector had when it was turned into a splice, kept while
   * nothing on the sheet answers to the table: that is what tells a table left
   * behind by a splice, whose wires now go nowhere, from one that was never
   * given a connector.
   */
  spliced?: string;
  /**
   * The housing this cavity table's connector is made of, by the name it has in
   * the housing table. Absent when none has been picked, which is also what it
   * goes back to when that housing is deleted from the table.
   */
  housing?: string;
  /** Component ID of the assigned connector housing. */
  connectorTypeId?: string;
  /** Original conflicting housing definition from a legacy drawing, pending reassignment. */
  legacyHousingId?: string;
  /**
   * In a housing or termination table: the symbol each entry is drawn with,
   * keyed by its name. An entry with none is drawn with the generic one.
   */
  symbols?: Record<string, string>;
}

export interface DocMeta {
  title: string;
  description: string;
  partNumber: string;
  revision: string;
  company: string;
  drawnBy: string;
  date: string;
}

export interface ConnectorProjection {
  /** Strokes in a unit square scaled to 0..100. */
  outlines: Point[][];
  contacts: { label: string; x: number; y: number }[];
}

export interface ConnectorTypeDefinition {
  id: string;
  name: string;
  manufacturer: string;
  series: string;
  partNumber: string;
  pins: string[];
  wireSide: ConnectorProjection;
  latchSide: ConnectorProjection;
  /** Optional top view. The contacts may be hidden by the housing. */
  topSide?: ConnectorProjection;
}

/** A saved library descriptor. Extra fields of a user component are portable JSON data. */
export interface DocumentComponent {
  id: string;
  type: string;
  /** Original library component ID when the local ID represents a separate version. */
  sourceComponentId?: string;
  /** Portable artwork keyed by the role from the descriptor's views. */
  artwork?: Record<string, string>;
  [key: string]: unknown;
}

/** An electrical contact. A bare terminal or splice has an empty cavity label. */
export interface WireContact {
  id: string;
  owner: string;
  cavity: string;
  nodeId?: string;
  tableId?: string;
  unconfirmed?: true;
}

export interface RouteStep {
  segmentId: string;
  direction: "forward" | "reverse";
}

export interface WireCutSettings {
  startMm: number;
  endMm: number;
  extraMm: number;
  roundUpMm?: number;
}

export interface WireCutApproval {
  lengthMm: number;
  /** Fingerprint of the route, measurements, and allowances at approval. */
  basis: string;
}

/** One physical wire, keyed by its own ID and connected to two contact IDs. */
export interface PhysicalWire {
  id: string;
  from: string;
  to: string;
  label: string;
  color: string;
  section: string;
  func: string;
  type?: string;
  importKey?: string;
  sourceRoute?: string;
  fromTermination?: string;
  toTermination?: string;
  /** Ordered directed passes. Absent when the route is automatic. */
  manualRoute?: RouteStep[];
  cutSettings?: WireCutSettings;
  cutApproval?: WireCutApproval;
  /** Original text for a destination annotated in a legacy table. */
  toDisplay?: string;
  /** The legacy rows that declare this wire, with zero-based row indices. */
  sources?: { tableId: string; row: number }[];
  /** A legacy parallel reference whose mirror could not be matched uniquely. */
  ambiguous?: true;
}

/** One purchased item, with its own routable cable and stable physical conductors. */
export interface CableEquipmentInstance {
  id: string;
  displayName?: string;
  componentId: string;
  equipmentNodeId: string;
  cableEndNodeId: string;
  cableSegmentId: string;
  /** Conductor ID in the component descriptor mapped to the physical wire ID. */
  wireIds: Record<string, string>;
}

/** A directly wired equipment block whose fuse slots reference local fuse snapshots. */
export interface DirectEquipmentInstance {
  id: string;
  displayName?: string;
  componentId: string;
  equipmentNodeId: string;
  connection: "direct";
  /** Fuse slot ID in the component descriptor mapped to a local fuse component snapshot ID. */
  fuseSlots: Record<string, string>;
}

export type EquipmentInstance = CableEquipmentInstance | DirectEquipmentInstance;

export interface HarnessDoc {
  version: number;
  meta: DocMeta;
  nodes: HNode[];
  segments: Segment[];
  inlines: Inline[];
  tables: Table[];
  /** Catalogues and legacy assignment cells have been migrated to component assignments. */
  componentAssignments?: true;
  /** Portable descriptions of the components saved with this drawing. */
  components?: DocumentComponent[];
  equipment?: EquipmentInstance[];
  /** Historical automatic equipment designations have been migrated. */
  equipmentDesignationsMigrated?: true;
  /** Connector geometry adapter, rebuilt from components when loading a new-format drawing. */
  connectorTypes?: ConnectorTypeDefinition[];
  protectionSpecification?: ProtectionSpecificationSettings;
  /** Document-local production preparation, linked by stable wire/contact/node IDs. */
  production?: ProductionSettings;
  /** Optional lineage and approval metadata for separately saved revisions. */
  revisionInfo?: RevisionInfo;
  /** Canonical wiring in v2. Absent on table-only drawings before migration. */
  contacts?: WireContact[];
  wires?: PhysicalWire[];
  /**
   * Where the boxes sit in the schematic view, keyed by connector name.
   *
   * The schematic is worked out from the drawing and lays itself out on its
   * own, so this holds only the boxes somebody has moved by hand: a name that
   * is not here is placed automatically. It is part of the document because it
   * is a decision about how this harness reads, not a setting of the program,
   * so it is saved with the file, it is undoable, and reopening the drawing
   * somewhere else finds the schematic laid out the way it was left.
   */
  schematic?: Record<string, Point>;
  /**
   * Every branch runs horizontally or vertically, cornering by itself wherever
   * its two ends do not line up.
   *
   * A property of the drawing and not a setting of the program: it decides the
   * shape of what is on the sheet, so it is saved with it, it is undoable, and
   * a drawing already laid out on the diagonal keeps its layout when opened
   * rather than being squared off underneath the person who drew it.
   */
  square?: boolean;
  /** Drawing units per millimetre established by formboard normalization. */
  normalizationScale?: number;
  /**
   * The unit wire sizes are written in: the Section column is headed with it
   * and holds bare numbers in it. Absent in a drawing that has never been given
   * one, whose sizes are then read from how its column is headed.
   */
  wireUnit?: WireUnit;
  /** Starting point for new wires. Absent when none has been set. */
  defaults?: WireDefaults;
  /** Opts in to warnings about repeated wire colours. */
  wireEndsWarning?: true;
  /**
   * Colours the two-ends rule leaves out, as cells write them, besides plain
   * black. Absent when there are none.
   */
  exemptColors?: string[];
}

/** What a new wire starts with; filled into what is empty, never over what is written. */
export interface WireDefaults {
  /** colour as a cell writes it */
  color: string;
  /** wire size, a bare number in the drawing's unit */
  size: string;
  type: string;
}

/** Metric cross-section, or American Wire Gauge. */
export type WireUnit = "mm2" | "awg";

export type EntityType = "node" | "segment" | "inline" | "table";

export interface Selection {
  type: EntityType;
  id: string;
}

export interface Viewport {
  x: number;
  y: number;
  /** scale factor */
  k: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A problem reported by the consistency check. */
export interface Issue {
  /** id of the rule that produced it (useful to plugins) */
  rule: string;
  severity: "error" | "warning";
  message: string;
  /** element to select when the problem is clicked */
  target?: Selection;
  /** Zero-based row indices in the target table, when the problem identifies specific rows. */
  rows?: readonly number[];
  /** the wire colour the problem is about, when it is about one */
  color?: string;
}

/** One row of the wire list. */
export interface WireRow {
  id?: string;
  label?: string;
  index: number;
  from: string;
  to: string;
  func: string;
  color: string;
  section: string;
  /**
   * Cut length in millimetres, summed over the branches the wire runs through.
   * Absent when the route is unknown or any branch on the way carries no
   * readable length: an unknown length has to stay visibly unknown, because a
   * wire cut to a guessed figure is scrap.
   */
  lengthMm?: number;
}
