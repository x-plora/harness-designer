import { migrateLegacyComponents, syncCatalogs } from "./catalog";
import { standardizeCavityTables } from "./cavity-table";
import { connectorTypeConflicts } from "./connector-types";
import type { ConnectorTypeConflict } from "./connector-types";
import { cloneDoc, emptyDoc, isCavityTable, normalizeConnectors, normalizeDoc, normalizeMates } from "./doc";
import { captureDocumentComponents } from "./document-components";
import type { HarnessDoc, Selection, Viewport } from "./types";
import { projectWiringToTables, syncWiringFromTables } from "./wiring";

export type ToolName = "select" | "branch";

export interface StoreEvents {
  /** the document changed and the drawing needs a redraw */
  doc: { reason: string };
  /** the selection changed */
  selection: { selection: Selection | null };
  view: { view: Viewport };
  tool: { tool: ToolName };
  /** settings that are not part of the document (snap, language…) */
  settings: Record<string, never>;
  /** the document was replaced (file opened, new, sample) */
  load: { doc: HarnessDoc; reason?: string };
  /** an edit was rejected because it disagrees with a specific connector housing */
  connectorTypeConflict: { kind: "pin" | "housing"; name: string; part: string; pin?: string };
}

type Listener<K extends keyof StoreEvents> = (payload: StoreEvents[K]) => void;

const HISTORY_LIMIT = 120;
/** Memory ceiling for the history: past it, the oldest states are dropped. */
const HISTORY_BYTES = 24 * 1024 * 1024;
const connectorConflictKey = ({ kind, tableId, pin, wireId, housingField }: ConnectorTypeConflict): string =>
  JSON.stringify([kind, tableId, pin, wireId, housingField]);

function wiringInput(doc: HarnessDoc): string {
  const nodes = doc.nodes.map(({ id, name, kind, style, mate }) => ({ id, name, kind, style, mate }));
  const tables = doc.tables
    .filter(isCavityTable)
    .map(({ id, head, node, rows, title, spliced }) => ({ id, head, node, rows, title, spliced }));
  return JSON.stringify([doc.wireUnit, nodes, tables]);
}

/**
 * Application state. Every change to the document goes through here, so that
 * history, autosave and redraw always stay in step.
 */
export class Store {
  doc: HarnessDoc = emptyDoc();
  selection: Selection | null = null;
  /**
   * Anything picked with Ctrl on top of `selection`, newest last.
   *
   * The single selection stays exactly what it was, and this sits beside it, so
   * everything built around one selected element (the strand preview, in-place
   * editing, the plugin API) carries on reading `selection` and never has to
   * ask whether it is looking at a list.
   */
  also: Selection[] = [];
  view: Viewport = { x: 0, y: 0, k: 1 };
  tool: ToolName = "select";
  snapEnabled = true;

  private undoStack: string[] = [];
  /** how many of the oldest states have been dropped, so a position in the history stays comparable */
  private dropped = 0;
  private redoStack: string[] = [];
  private undoBytes = 0;
  private liveSnapshot: string | null = null;
  private listeners = new Map<keyof StoreEvents, Set<Listener<never>>>();
  private readonly viewChanges = new WeakSet<StoreEvents["doc"]>();
  private persist: ((doc: HarnessDoc) => void) | null = null;

  /** Wires up the autosave function, injected by the I/O layer. */
  setPersister(fn: (doc: HarnessDoc) => void): void {
    this.persist = fn;
  }

  /* ---------------- events ---------------- */

  on<K extends keyof StoreEvents>(event: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  emit<K extends keyof StoreEvents>(event: K, payload: StoreEvents[K]): void {
    for (const fn of this.listeners.get(event) ?? []) {
      try {
        (fn as Listener<K>)(payload);
      } catch (err) {
        console.error(`[harness] a "${String(event)}" listener threw`, err);
      }
    }
  }

  /** Whether this notification was emitted by setView, even if an edit uses the same reason. */
  isViewChange(event: StoreEvents["doc"]): boolean {
    return this.viewChanges.has(event);
  }

  /* ---------------- edits ---------------- */

  /**
   * Changes the document as one undoable action. If the callback changes
   * nothing, no state is recorded, so undo never takes an empty step.
   */
  edit(mutate: (doc: HarnessDoc) => void, reason = "edit"): boolean {
    const before = JSON.stringify(this.doc);
    mutate(this.doc);
    if (!this.finishEdit(before)) return false;
    this.pushHistory(before);
    this.afterChange(reason);
    return true;
  }

  private finishEdit(before: string, live = false): boolean {
    normalizeConnectors(this.doc);
    normalizeMates(this.doc);
    const previous = before !== JSON.stringify(this.doc) ? (JSON.parse(before) as HarnessDoc) : undefined;
    if (previous) {
      // Reconcile edits submitted through the old table interface. Geometry and
      // model-only edits must preserve canonical wire data.
      if (!this.doc.wires || wiringInput(this.doc) !== wiringInput(previous)) {
        syncWiringFromTables(this.doc, previous);
      }
      if (JSON.stringify(previous.wires) !== JSON.stringify(this.doc.wires)) {
        projectWiringToTables(this.doc);
      }
    }
    migrateLegacyComponents(this.doc);
    if (previous) captureDocumentComponents(this.doc, previous);
    syncCatalogs(this.doc, previous);
    if (before === JSON.stringify(this.doc)) return false;
    const conflicts = connectorTypeConflicts(this.doc);
    if (conflicts.length) {
      const original = previous ?? (JSON.parse(before) as HarnessDoc);
      const known = new Set(connectorTypeConflicts(original).map(connectorConflictKey));
      const conflict = conflicts.find((item) => !known.has(connectorConflictKey(item)));
      if (conflict) {
        this.doc = original;
        const { kind, name, part, pin } = conflict;
        this.emit("connectorTypeConflict", { kind, name, part, pin });
        if (live) this.emit("doc", { reason: "cancel" });
        return false;
      }
    }
    return true;
  }

  /** Start of a continuous edit: a drag, or typing into a field. */
  beginLive(): void {
    if (this.liveSnapshot === null) this.liveSnapshot = JSON.stringify(this.doc);
  }

  /** Update during a continuous edit: redraws without touching the history. */
  live(mutate: (doc: HarnessDoc) => void, reason = "live"): void {
    mutate(this.doc);
    this.emit("doc", { reason });
  }

  /** End of a continuous edit: records a single undo step. */
  endLive(reason = "edit"): boolean {
    const before = this.liveSnapshot;
    this.liveSnapshot = null;
    if (before === null) return false;
    if (!this.finishEdit(before, true)) return false;
    this.pushHistory(before);
    this.afterChange(reason);
    return true;
  }

  cancelLive(): void {
    if (this.liveSnapshot === null) return;
    this.doc = JSON.parse(this.liveSnapshot) as HarnessDoc;
    this.liveSnapshot = null;
    this.afterChange("cancel");
  }

  private pushHistory(snapshot: string): void {
    this.undoStack.push(snapshot);
    this.undoBytes += snapshot.length;
    while (this.undoStack.length > HISTORY_LIMIT || this.undoBytes > HISTORY_BYTES) {
      const oldest = this.undoStack.shift();
      if (oldest === undefined) break;
      this.undoBytes -= oldest.length;
      this.dropped++;
    }
    this.redoStack = [];
  }

  private afterChange(reason: string): void {
    this.persist?.(this.doc);
    this.emit("doc", { reason });
  }

  /**
   * Where the drawing is in its history: one more for every edit and redo, one
   * less for every undo. It does not fall when the oldest states are dropped to
   * make room, so two positions can always be compared.
   */
  get historyPosition(): number {
    return this.dropped + this.undoStack.length;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    const snapshot = this.undoStack.pop();
    if (snapshot === undefined) return false;
    this.undoBytes -= snapshot.length;
    this.redoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(snapshot) as HarnessDoc;
    this.dropDanglingSelection();
    this.afterChange("undo");
    return true;
  }

  redo(): boolean {
    const snapshot = this.redoStack.pop();
    if (snapshot === undefined) return false;
    this.pushHistoryWithoutClearingRedo(JSON.stringify(this.doc));
    this.doc = JSON.parse(snapshot) as HarnessDoc;
    this.dropDanglingSelection();
    this.afterChange("redo");
    return true;
  }

  private pushHistoryWithoutClearingRedo(snapshot: string): void {
    this.undoStack.push(snapshot);
    this.undoBytes += snapshot.length;
  }

  /** After undo or redo the selection may point at an element that is gone. */
  private dropDanglingSelection(): void {
    const pools = {
      node: this.doc.nodes,
      segment: this.doc.segments,
      inline: this.doc.inlines,
      table: this.doc.tables,
    } as const;
    const exists = (s: Selection): boolean => pools[s.type].some((e: { id: string }) => e.id === s.id);
    this.also = this.also.filter(exists);
    if (this.selection && !exists(this.selection)) {
      // the primary went, but Ctrl may have gathered survivors worth keeping
      const rest = this.also;
      this.selection = rest[0] ?? null;
      this.also = rest.slice(1);
      this.emit("selection", { selection: this.selection });
    }
  }

  /* ---------------- document ---------------- */

  /** Replaces the document: file opened, new, or sample. */
  load(input: unknown, options: { resetHistory?: boolean; reason?: string } = {}): void {
    const next = normalizeDoc(input, true);
    if (!next.contacts || !next.wires) syncWiringFromTables(next);
    standardizeCavityTables(next);
    projectWiringToTables(next);
    migrateLegacyComponents(next);
    captureDocumentComponents(next);
    syncCatalogs(next);
    if (options.resetHistory !== false) {
      this.undoStack = [];
      this.redoStack = [];
      this.undoBytes = 0;
      this.dropped = 0;
    } else {
      this.pushHistory(JSON.stringify(this.doc));
    }
    this.doc = next;
    this.selection = null;
    this.also = [];
    this.liveSnapshot = null;
    this.persist?.(this.doc);
    this.emit("load", { doc: next, ...(options.reason ? { reason: options.reason } : {}) });
    this.emit("selection", { selection: null });
    this.emit("doc", { reason: options.reason ?? "load" });
  }

  snapshot(): HarnessDoc {
    return cloneDoc(this.doc);
  }

  /* ---------------- selection, view, tool ---------------- */

  select(selection: Selection | null, options: { silent?: boolean } = {}): void {
    const same =
      !this.also.length &&
      ((selection === null && this.selection === null) ||
        (selection !== null &&
          this.selection !== null &&
          selection.type === this.selection.type &&
          selection.id === this.selection.id));
    this.selection = selection;
    // an ordinary click is a fresh start: whatever Ctrl had gathered goes
    this.also = [];
    if (same || options.silent) return;
    this.emit("selection", { selection });
    this.emit("doc", { reason: "selection" });
  }

  /** Everything selected, the primary one first. */
  selected(): Selection[] {
    return this.selection ? [this.selection, ...this.also] : [];
  }

  isSelected(selection: Selection): boolean {
    return this.selected().some((s) => s.type === selection.type && s.id === selection.id);
  }

  /**
   * Adds an element to the selection, or takes it out if it was already in.
   *
   * Whatever is added becomes the primary one, because that is the element the
   * pointer is on and so the one every menu and preview should be about.
   */
  toggle(selection: Selection): void {
    const rest = this.selected().filter((s) => !(s.type === selection.type && s.id === selection.id));
    if (rest.length === this.selected().length) {
      this.selection = selection;
      this.also = rest;
    } else {
      this.selection = rest[0] ?? null;
      this.also = rest.slice(1);
    }
    this.emit("selection", { selection: this.selection });
    this.emit("doc", { reason: "selection" });
  }

  setView(view: Viewport): void {
    this.view = view;
    this.emit("view", { view });
    const change = { reason: "view" };
    this.viewChanges.add(change);
    this.emit("doc", change);
  }

  setTool(tool: ToolName): void {
    if (this.tool === tool) return;
    this.tool = tool;
    this.emit("tool", { tool });
    this.emit("doc", { reason: "tool" });
  }

  setSnap(enabled: boolean): void {
    this.snapEnabled = enabled;
    this.emit("settings", {});
  }
}
