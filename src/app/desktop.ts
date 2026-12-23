import type { LibraryEntry } from "@/core/component-library";
import type { ProductionReportSet } from "@/core/production-types";

/** The narrow bridge provided by the desktop preload. Web builds have no bridge. */
export interface DesktopFileToken {
  token: string;
  name: string;
}

export interface DesktopFileSnapshot {
  bytes: Uint8Array;
  size: number;
  lastModified: number;
  revision: string;
}

export type DesktopFileError =
  "stale" | "not-found" | "exists" | "permission" | "invalid" | "too-large" | "io";
export type DesktopFileResult<T> =
  { ok: true; value: T } | { ok: false; code: DesktopFileError; message: string };

export interface DesktopFileBridge {
  pickOpen(): Promise<DesktopFileResult<DesktopFileToken | null>>;
  pickSave(name: string): Promise<DesktopFileResult<DesktopFileToken | null>>;
  pickFolder(): Promise<DesktopFileResult<DesktopFileToken | null>>;
  child(folderToken: string, name: string, create: boolean): Promise<DesktopFileResult<DesktopFileToken>>;
  read(token: string): Promise<DesktopFileResult<DesktopFileSnapshot>>;
  write(
    token: string,
    bytes: Uint8Array,
    expectedRevision: string,
  ): Promise<DesktopFileResult<DesktopFileSnapshot>>;
  sameEntry(first: string, second: string): Promise<DesktopFileResult<boolean>>;
  release(token: string): Promise<DesktopFileResult<null>>;
  protect(token: string): Promise<DesktopFileResult<null>>;
  bind(token: string | null, revision?: string): Promise<DesktopFileResult<null>>;
}

export interface DesktopFileCheckpoint {
  attached: boolean;
  dirty: boolean;
  stale: boolean;
  requiresNewCopy: boolean;
  acceptedRevision?: string;
}

export interface DesktopTabStartup {
  kind: "new" | "sample" | "open" | "restore";
  source?: DesktopFileToken;
  sourceState?: { revision: string; protected: boolean };
  sourceName?: string;
  /** Approved revision selected from the linked archive; opens read-only. */
  revision?: string;
}

export interface DesktopTabState {
  title: string;
  attached: boolean;
  dirty: boolean;
  stale: boolean;
  requiresNewCopy: boolean;
  revision?: string;
  locale: string;
  theme: "light" | "dark";
  labels: {
    aria: string;
    new: string;
    close: string;
    dirty: string;
    stale: string;
    protectedSource: string;
  };
}

export interface DesktopCloseRequest {
  requestId: string;
  reason: "tab" | "window";
}

export interface DesktopTabsBridge {
  startup(): Promise<DesktopTabStartup>;
  newTab(kind: "new" | "sample"): Promise<void>;
  open(): Promise<void>;
  updateState(state: DesktopTabState): Promise<void>;
  onActivate(fn: () => void): () => void;
  onPrepareClose(fn: (request: DesktopCloseRequest) => void): () => void;
  onCloseAborted(fn: (requestId: string) => void): () => void;
  closeResult(result: { requestId: string; ready: boolean }): Promise<void>;
}

export type DesktopMenuEntry =
  | { type: "separator" }
  | { type: "header"; label: string }
  | { type: "action"; id: string; label: string; enabled: boolean; shortcut?: string; checked?: boolean };

export interface DesktopMenuGroup {
  label: string;
  items: DesktopMenuEntry[];
}

export interface DesktopMenuSnapshot {
  epoch: string;
  groups: DesktopMenuGroup[];
}

export interface DesktopMenusBridge {
  popup(request: {
    requestId: string;
    x: number;
    y: number;
    items: DesktopMenuEntry[];
  }): Promise<string | null>;
  dismiss(requestId: string): Promise<void>;
  setApplicationMenu(snapshot: DesktopMenuSnapshot): Promise<void>;
  onAction(fn: (action: { epoch: string; id: string; accelerator: boolean }) => void): () => void;
}

export interface DesktopPopupRequest {
  id: string;
  kind: "dialog" | "panel";
  title: string;
  width?: number;
  height?: number;
  resizable?: boolean;
  dock?: "center" | "top-right";
  panelId?: string;
}

export interface DesktopMessageRequest {
  title: string;
  message: string;
  buttons: string[];
  type: "info" | "warning" | "question";
  defaultId: number;
  cancelId: number;
}

/** Native window lifetime belongs to Main; the originating tab renders its content. */
export interface DesktopPopupsBridge {
  prepare(request: DesktopPopupRequest): Promise<void>;
  show(id: string): Promise<void>;
  focus(id: string): Promise<void>;
  setTitle(id: string, title: string): Promise<void>;
  close(id: string): Promise<void>;
  message(request: DesktopMessageRequest): Promise<number>;
  onCloseRequested(fn: (id: string) => void): () => void;
  onClosed(fn: (id: string) => void): () => void;
}

export interface DesktopPrintRequest {
  mode: "print" | "pdf";
  svg: string;
  title: string;
  locale: string;
  landscape: boolean;
  filename: string;
}

export interface DesktopPrintBridge {
  run(request: DesktopPrintRequest): Promise<"done" | "cancelled">;
}

export interface DesktopLibrarySnapshot {
  revision: number;
  components: LibraryEntry[];
  warnings: string[];
}

export interface DesktopLibrariesBridge {
  getSnapshot(): Promise<DesktopLibrarySnapshot>;
  onChanged(fn: (snapshot: DesktopLibrarySnapshot) => void): () => void;
}

export type DesktopRecoveryResult = "ok" | "quota" | "unavailable";

export interface DesktopRecoveryBridge {
  read(): Promise<string | null>;
  write(text: string): Promise<DesktopRecoveryResult>;
  remove(): Promise<void>;
}

export interface DesktopProductionBridge {
  exportReport(request: {
    data: ProductionReportSet;
    format: "csv" | "xlsx" | "pdf" | "svg";
    reportId?: string;
  }): Promise<DesktopFileResult<"done" | "cancelled">>;
  browse(projectId?: string): Promise<
    DesktopFileResult<{
      entries: { token: string; name: string; text: string }[];
    } | null>
  >;
  publish(request: { snapshotText: string; data: ProductionReportSet; expectedRevision: string }): Promise<
    DesktopFileResult<{
      revisionId: string;
      checksum: string;
      fileRevision: string;
      fileName?: string;
      warning?: string;
    } | null>
  >;
  openRevision(token: string): Promise<DesktopFileResult<null>>;
}

export interface DesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  readonly tabId: string;
  readonly preferredSystemLanguages?: readonly string[];
  readonly files?: DesktopFileBridge;
  readonly tabs?: DesktopTabsBridge;
  readonly menus?: DesktopMenusBridge;
  readonly popups?: DesktopPopupsBridge;
  readonly print?: DesktopPrintBridge;
  readonly libraries?: DesktopLibrariesBridge;
  readonly production?: DesktopProductionBridge;
  readonly recovery?: DesktopRecoveryBridge;
}

declare global {
  interface Window {
    readonly harnessDesktop?: DesktopBridge;
  }
}

export const desktopBridge =
  typeof window !== "undefined" && window.harnessDesktop?.isDesktop === true
    ? window.harnessDesktop
    : undefined;

export const isDesktop = desktopBridge !== undefined;
