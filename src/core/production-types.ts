import type { Selection } from "./types";

/** Production choices refer to exact component snapshots stored in the drawing. */
export interface ProductionMaterial {
  id: string;
  componentId: string;
  componentType: string;
  quantity: number;
  notes?: string;
}

export interface CrimpSetting {
  method?: "crimp" | "other";
  description?: string;
  source?: string;
  tool?: string;
  die?: string;
  heightMm?: number;
  widthMm?: number;
  maxWires?: number;
  /** Required stripping length per physical wire at this contact. */
  stripMm?: Record<string, number>;
  /** Basis of the explicit confirmation, recalculated whenever the inputs change. */
  approvalBasis?: string;
}

export type AssemblyPart = { mode: "none" | "included" } | { mode: "part"; componentId: string };
export type VacantCavity = { mode: "open" } | { mode: "plug"; componentId: string };

export interface CavityAssemblySetting {
  seal?: AssemblyPart;
  vacant?: VacantCavity;
}

export interface ConnectorAssemblySetting {
  cavities?: Record<string, CavityAssemblySetting>;
  secondaryLock?: AssemblyPart;
  instructions?: string;
  source?: string;
  approvalBasis?: string;
}

export const LABEL_FIELDS = ["label", "id", "from", "to", "color", "section", "function"] as const;
export type LabelField = (typeof LABEL_FIELDS)[number];

export interface ProductionLabelSettings {
  paperWidthMm: number;
  paperHeightMm: number;
  widthMm: number;
  heightMm: number;
  marginMm: number;
  gapMm: number;
  fields: LabelField[];
}

export interface ProductionSettings {
  wireMaterials?: Record<string, string>;
  extraMaterials?: ProductionMaterial[];
  /** Per-piece lengths, keyed by JSON.stringify([nodeId, endProtectionContactId]). */
  heatShrinkLengths?: Record<string, { terminalMm?: number; wires?: Record<string, number> }>;
  crimps?: Record<string, CrimpSetting>;
  assemblies?: Record<string, ConnectorAssemblySetting>;
  labels?: ProductionLabelSettings;
}

export interface RevisionRelease {
  id: string;
  author: string;
  approvedAt: string;
  locale: string;
  checksum: string;
}

export interface RevisionInfo {
  projectId: string;
  parentId?: string;
  release?: RevisionRelease;
}

export type ProductionReportId = "bom" | "crimp" | "marking" | "continuity" | "assembly" | "comparison";
export type ProductionCell = string | number | null;

export interface ProductionColumn {
  id: string;
  label: string;
}

/** Contiguous rows belonging to one physical termination; indices are zero-based. */
export interface ProductionSharedTerminalGroup {
  startRow: number;
  rowCount: number;
  /** Shared columns with equal values in every member row. */
  columns: number[];
  label: string;
}

export interface ProductionTable {
  id: string;
  title: string;
  columns: ProductionColumn[];
  rows: ProductionCell[][];
  /** Optional presentation metadata; every row retains its original values. */
  sharedTerminalGroups?: ProductionSharedTerminalGroup[];
  /** Assembly colour bands by original row index; null means text-only colour. */
  colorSwatches?: (string[] | null)[];
  /** Localized heading of the group label column in CSV. */
  sharedTerminalColumnLabel?: string;
  /** Renderer resolves the exact saved projection for this connector. */
  connectorNodeId?: string;
  /** Self-contained SVG rendered from the saved geometry for preview and printing. */
  graphicSvg?: string;
}

export interface ProductionIssue {
  code: string;
  message: string;
  ref?: string;
  target?: Selection;
  blocking: boolean;
}

export interface ProductionLabelPage {
  widthMm: number;
  heightMm: number;
  svg: string;
}

export interface ProductionReport {
  id: ProductionReportId;
  title: string;
  tables: ProductionTable[];
  issues: ProductionIssue[];
  labelPages?: ProductionLabelPage[];
}

export interface ProductionReportSet {
  title: string;
  partNumber: string;
  revision: string;
  locale: string;
  status: "draft" | "approved";
  reports: ProductionReport[];
  issues: ProductionIssue[];
}
