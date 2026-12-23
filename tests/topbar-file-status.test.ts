import { describe, expect, it } from "vitest";
import type { AppContext, FileApi, FileStatus } from "@/app/context";
import type { Translate } from "@/i18n";
import { en } from "@/i18n/en";
import { fileTagState } from "@/ui/topbar";

const t: Translate = (key, params) => {
  const template = (en as Record<string, string>)[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    params && name in params ? String(params[name]) : match,
  );
};

const cleanStatus = (overrides: Partial<FileStatus> = {}): FileStatus => ({
  dirty: false,
  paused: false,
  pauseReason: null,
  autosaveFailed: false,
  savedAt: 1,
  ...overrides,
});

function view(
  file: Partial<FileApi> & { status?: () => FileStatus },
  readOnly = false,
): ReturnType<typeof fileTagState> {
  const base = {
    supported: true,
    attached: false,
    name: null,
    autosaving: false,
    requiresNewCopy: false,
    stale: false,
    revision: null,
    status: () => cleanStatus(),
    onChange: () => () => undefined,
    open: async () => {},
    save: async () => {},
    saveAs: async () => {},
    reload: async () => {},
    detach: () => undefined,
    ...file,
  };
  return fileTagState({
    file: base,
    store: { readOnly },
    t,
  } as unknown as AppContext);
}

describe("topbar file status", () => {
  it("hides the file controls where the browser cannot link a file", () => {
    const state = view({ supported: false });
    expect(state).toMatchObject({ hidden: true, state: "unsupported" });
  });

  it("asks for a .hdraw file when the drawing is not linked", () => {
    const state = view({ attached: false });
    expect(state).toMatchObject({ state: "unattached", stale: false, reloadDisabled: true });
    expect(state.text).toBe("No file");
    expect(state.tip).toContain(".hdraw");
  });

  it("distinguishes saved and pending autosave for a linked file", () => {
    const saved = view({ attached: true, name: "drawing.hdraw", autosaving: true });
    expect(saved).toMatchObject({ state: "saved", off: false, reloadDisabled: false });
    expect(saved.text).toBe("drawing.hdraw · Saved");
    expect(saved.tip).toContain("drawing.hdraw");

    const pending = view({
      attached: true,
      name: "drawing.hdraw",
      autosaving: true,
      status: () => cleanStatus({ dirty: true }),
    });
    expect(pending).toMatchObject({ state: "autosaving", off: false });
    expect(pending.text).toBe("drawing.hdraw · Autosave");
  });

  it("lights Reload and names the next actions when the file changed or undo paused autosave", () => {
    const stale = view({
      attached: true,
      name: "drawing.hdraw",
      autosaving: true,
      stale: true,
      status: () => cleanStatus({ dirty: true, paused: true, pauseReason: "external" }),
    });
    expect(stale).toMatchObject({ state: "stale", stale: true, off: true });
    expect(stale.text).toBe("drawing.hdraw · Changed on disk");
    expect(stale.tip).toContain("Reload");
    expect(stale.tip).toContain("Save");
    expect(stale.reloadTip).toContain("changed on disk");

    const paused = view({
      attached: true,
      name: "drawing.hdraw",
      autosaving: true,
      stale: true,
      status: () => cleanStatus({ dirty: true, paused: true, pauseReason: "undo" }),
    });
    expect(paused).toMatchObject({ state: "paused", stale: true, off: true });
    expect(paused.text).toBe("drawing.hdraw · Paused");
    expect(paused.tip).toContain("Reload");
    expect(paused.tip).toContain("Save");
  });

  it("shows a failed write with a retry action and clears into the normal state", () => {
    const failed = view({
      attached: true,
      name: "drawing.hdraw",
      autosaving: true,
      status: () => cleanStatus({ dirty: true, autosaveFailed: true }),
    });
    expect(failed).toMatchObject({ state: "failed", failed: true, off: true });
    expect(failed.text).toBe("drawing.hdraw · Write failed");
    expect(failed.tip).toContain("Save");
    expect(failed.tip).toContain("Save as");
  });

  it("asks for Save as on a migrated source and names the new copy action", () => {
    const state = view({
      attached: true,
      name: "old.json",
      requiresNewCopy: true,
      autosaving: false,
    });
    expect(state).toMatchObject({ state: "requiresNewCopy", off: true });
    expect(state.text).toBe("old.json · Save as… needed");
    expect(state.tip).toContain(".hdraw");
    expect(state.tip).toContain("Save as");
  });

  it("explains a read-only approved revision and how to continue editing", () => {
    const state = view(
      {
        attached: true,
        name: "drawing.hdraw",
        revision: "A",
        requiresNewCopy: true,
        autosaving: false,
      },
      true,
    );
    expect(state).toMatchObject({ state: "readOnly", off: true });
    expect(state.text).toBe("drawing.hdraw · Revision A (read-only)");
    expect(state.tip).toContain("New revision");
  });

  it("reports a linked file where autosave is unavailable", () => {
    const state = view({ attached: true, name: "drawing.hdraw", autosaving: false });
    expect(state).toMatchObject({ state: "noAutosave", off: true });
    expect(state.text).toBe("drawing.hdraw · Autosave off");
    expect(state.tip).toContain("drawing.hdraw");
  });
});
