/** The narrow bridge provided by the desktop preload. Web builds have no bridge. */
export interface DesktopFileToken {
  token: string;
  name: string;
}

export interface DesktopFileSnapshot {
  text: string;
  size: number;
  lastModified: number;
  revision: string;
}

export type DesktopFileError = "stale" | "not-found" | "exists" | "permission" | "invalid" | "io";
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
    text: string,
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
}

export interface DesktopTabState {
  title: string;
  attached: boolean;
  dirty: boolean;
  stale: boolean;
  requiresNewCopy: boolean;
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

export interface DesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  readonly tabId: string;
  readonly files?: DesktopFileBridge;
  readonly tabs?: DesktopTabsBridge;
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
