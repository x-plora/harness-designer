export type DrawingArchiveErrorCode =
  | "invalid-archive"
  | "unsupported-version"
  | "invalid-manifest"
  | "invalid-entry"
  | "invalid-asset"
  | "invalid-revision"
  | "too-large"
  | "corrupt";

export declare class DrawingArchiveError extends Error {
  readonly code: DrawingArchiveErrorCode;
  constructor(
    code: DrawingArchiveErrorCode,
    message?: string,
    options?: {
      cause?: unknown;
    },
  );
}

export interface DrawingArchiveLimits {
  maxArchiveBytes: number;
  maxUnpackedBytes: number;
  maxAssetBytes: number;
  maxEntries: number;
}

export declare const DRAWING_ARCHIVE_LIMITS: Readonly<DrawingArchiveLimits>;

export interface DrawingArchiveOptions {
  limits?: Partial<DrawingArchiveLimits>;
}

export interface DrawingArchiveManifestRevision {
  id: string;
  path: string;
  sha256: string;
  checksum: string;
}

export interface DrawingArchiveManifestAsset {
  path: string;
  sha256: string;
  bytes: number;
}

export interface DrawingArchiveManifest {
  format: "hdraw";
  formatVersion: 1;
  document: "document.json";
  documentSha256: string;
  revisions: DrawingArchiveManifestRevision[];
  assets: DrawingArchiveManifestAsset[];
}

export interface DrawingArchiveRevisionInput {
  id: string;
  text?: string;
  bytes?: Uint8Array;
  checksum?: string;
  sha256?: string;
}

export interface DrawingArchiveRevision {
  id: string;
  path: string;
  sha256: string;
  checksum: string;
  text: string;
  bytes: Uint8Array;
}

export interface DrawingArchiveRevisionSummary {
  id: string;
  name: string;
  path: string;
  sha256: string;
  checksum: string;
}

export interface DrawingArchivePackOptions extends DrawingArchiveOptions {
  revisions?: DrawingArchiveRevisionInput[];
  assets?: Record<string, string>;
}

export interface DrawingArchiveInspection {
  kind: "hdraw" | "json" | "unknown";
  formatVersion?: number;
  documentVersion?: number;
  legacy: boolean;
  released: boolean;
  projectId?: string;
  revisionIds?: string[];
}

export interface DrawingArchiveContents {
  formatVersion: number;
  document: unknown;
  documentRaw: string;
  revisions: DrawingArchiveRevision[];
  assets: Record<string, string>;
  manifest: DrawingArchiveManifest;
}

export interface DrawingArchiveAppendResult {
  bytes: Uint8Array;
  revision: DrawingArchiveManifestRevision;
}

export declare function isDrawingArchive(bytes: Uint8Array): boolean;

export declare function inspectDrawingArchive(
  bytes: Uint8Array,
  options?: DrawingArchiveOptions,
): DrawingArchiveInspection;

export declare function packDrawingArchive(
  document: unknown,
  options?: DrawingArchivePackOptions,
): Promise<Uint8Array>;

export declare function unpackDrawingArchive(
  bytes: Uint8Array,
  options?: DrawingArchiveOptions,
): Promise<DrawingArchiveContents>;

export declare function appendDrawingArchiveRevision(
  bytes: Uint8Array,
  snapshotTextOrDoc: unknown,
  options?: DrawingArchiveOptions,
): Promise<DrawingArchiveAppendResult>;

export declare function listDrawingArchiveRevisions(
  bytes: Uint8Array,
  options?: DrawingArchiveOptions,
): Promise<DrawingArchiveRevisionSummary[]>;

export declare function hydrateArchiveDocument(
  rawOrDocument: unknown,
  assets: Record<string, string>,
): unknown;

export declare function hydrateArchiveDocumentText(
  rawOrDocument: unknown,
  assets: Record<string, string>,
): string;
