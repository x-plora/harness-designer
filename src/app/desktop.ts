/** The narrow bridge provided by the desktop preload. Web builds have no bridge. */
export interface DesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  readonly tabId: string;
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
