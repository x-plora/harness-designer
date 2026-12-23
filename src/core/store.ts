import { migrateLegacyComponents, syncCatalogs } from "./catalog";
import { cleanupSharedContactRows, standardizeCavityTables } from "./cavity-table";
import { reconcileRemovedConnectorEndGroupMembers } from "./connector-end-protection";
import { connectorTypeConflicts } from "./connector-types";
import type { ConnectorTypeConflict } from "./connector-types";
import {
  cloneDoc,
  emptyDoc,
  isCavityTable,
  jsonEqual,
  normalizeConnectors,
  normalizeDoc,
  normalizeMates,
} from "./doc";
import { equipmentEditConflict, type EquipmentConflict } from "./equipment";
import { captureDocumentComponents, refreshDocumentComponents } from "./document-components";
import { hasRevisionRelease, loadRevisionSnapshot } from "./production-revision";
import { validRevisionId } from "../../shared/revision-checksum.mjs";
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
  equipmentConflict: EquipmentConflict;
  connectorTypeConflict: { kind: "pin" | "housing"; name: string; part: string; pin?: string };
}

type Listener<K extends keyof StoreEvents> = (payload: StoreEvents[K]) => void;

const HISTORY_LIMIT = 120;
/** Memory ceiling for the history: past it, the oldest states are dropped. */
const HISTORY_BYTES = 24 * 1024 * 1024;
const connectorConflictKey = ({ kind, tableId, pin, wireId, housingField }: ConnectorTypeConflict): string =>
  JSON.stringify([kind, tableId, pin, wireId, housingField]);

function sameWiringInput(doc: HarnessDoc, previous: HarnessDoc): boolean {
  if (doc.wireUnit !== previous.wireUnit) return false;
  if (doc.nodes.length !== previous.nodes.length) return false;
  for (let index = 0; index < doc.nodes.length; index++) {
    const node = doc.nodes[index]!;
    const old = previous.nodes[index]!;
    if (
      node.id !== old.id ||
      node.name !== old.name ||
      node.kind !== old.kind ||
      node.style !== old.style ||
      node.mate !== old.mate
    )
      return false;
  }
  const tables = doc.tables.filter(isCavityTable);
  const oldTables = previous.tables.filter(isCavityTable);
  if (tables.length !== oldTables.length) return false;
  return tables.every((table, index) => {
    const old = oldTables[index]!;
    return (
      table.id === old.id &&
      table.title === old.title &&
      table.node === old.node &&
      table.spliced === old.spliced &&
      jsonEqual(table.head, old.head) &&
      jsonEqual(table.rows, old.rows)
    );
  });
}

/** Freeze a released drawing, including nested assignments exposed to plugins. */
function freezeSnapshot<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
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

  get readOnly(): boolean {
    return hasRevisionRelease(this.doc);
  }

  get liveActive(): boolean {
    return this.liveSnapshot !== null;
  }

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
    if (this.readOnly) return false;
    const before = JSON.stringify(this.doc);
    try {
      mutate(this.doc);
      if (!this.finishEdit(before)) return false;
    } catch (err) {
      this.doc = JSON.parse(before) as HarnessDoc;
      this.emit("doc", { reason: "cancel" });
      throw err;
    }
    this.pushHistory(before);
    this.afterChange(reason);
    return true;
  }

  private finishEdit(before: string, live = false): boolean {
    // Approval is a file publication, never an ordinary edit transaction.
    if (hasRevisionRelease(this.doc)) {
      this.doc = JSON.parse(before) as HarnessDoc;
      if (live) this.emit("doc", { reason: "cancel" });
      return false;
    }
    // Equipment introduced through a new edit (including paste) already has an explicit designation.
    if (this.doc.equipment?.length) this.doc.equipmentDesignationsMigrated = true;
    normalizeConnectors(this.doc);
    normalizeMates(this.doc);
    const normalized = JSON.stringify(this.doc);
    const previous = before !== normalized ? (JSON.parse(before) as HarnessDoc) : undefined;
    if (previous) {
      // Reconcile edits submitted through the old table interface. Geometry and
      // model-only edits must preserve canonical wire data.
      if (!this.doc.wires || !sameWiringInput(this.doc, previous)) {
        syncWiringFromTables(this.doc, previous);
      }
      if (!jsonEqual(previous.wires, this.doc.wires)) {
        projectWiringToTables(this.doc);
        cleanupSharedContactRows(this.doc, previous);
      }
      if (previous.contacts?.length && !jsonEqual(previous.contacts, this.doc.contacts)) {
        reconcileRemovedConnectorEndGroupMembers(this.doc, previous);
      }
    }
    migrateLegacyComponents(this.doc);
    if (previous) captureDocumentComponents(this.doc, previous);
    syncCatalogs(this.doc, previous);
    if ((!previous || jsonEqual(this.doc, previous)) && JSON.stringify(this.doc) === before) return false;
    if (previous) {
      const equipmentConflict = equipmentEditConflict(this.doc, previous);
      if (equipmentConflict) {
        this.doc = previous;
        this.emit("equipmentConflict", equipmentConflict);
        if (live) this.emit("doc", { reason: "cancel" });
        return false;
      }
    }
    if (this.doc.tables.some((table) => table.kind === "table" && table.connectorTypeId)) {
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
    }
    return true;
  }

  /** Start of a continuous edit: a drag, or typing into a field. */
  beginLive(): void {
    if (this.readOnly) return;
    if (this.liveSnapshot === null) this.liveSnapshot = JSON.stringify(this.doc);
  }

  /** Update during a continuous edit: redraws without touching the history. */
  live(mutate: (doc: HarnessDoc) => void, reason = "live"): void {
    if (this.readOnly) return;
    const before = this.liveSnapshot ?? JSON.stringify(this.doc);
    try {
      mutate(this.doc);
      if (hasRevisionRelease(this.doc)) {
        this.doc = JSON.parse(before) as HarnessDoc;
        this.liveSnapshot = null;
        this.emit("doc", { reason: "cancel" });
        return;
      }
    } catch (err) {
      this.doc = JSON.parse(before) as HarnessDoc;
      this.liveSnapshot = null;
      this.emit("doc", { reason: "cancel" });
      throw err;
    }
    this.emit("doc", { reason });
  }

  /** End of a continuous edit: records a single undo step. */
  endLive(reason = "edit"): boolean {
    if (this.readOnly) return false;
    const before = this.liveSnapshot;
    this.liveSnapshot = null;
    if (before === null) return false;
    try {
      if (!this.finishEdit(before, true)) return false;
    } catch (err) {
      this.doc = JSON.parse(before) as HarnessDoc;
      this.emit("doc", { reason: "cancel" });
      throw err;
    }
    this.pushHistory(before);
    this.afterChange(reason);
    return true;
  }

  cancelLive(): void {
    if (this.readOnly) return;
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
    if (!this.readOnly) this.persist?.(this.doc);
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
    return !this.readOnly && this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return !this.readOnly && this.redoStack.length > 0;
  }

  undo(): boolean {
    if (!this.canUndo) return false;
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
    if (!this.canRedo) return false;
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
  load(
    input: unknown,
    options: { resetHistory?: boolean; reason?: string; refreshLibraryComponents?: boolean } = {},
  ): void {
    const approved = hasRevisionRelease(input);
    const next = approved ? loadRevisionSnapshot(input) : normalizeDoc(input, true);
    if (!approved) {
      if (!next.contacts || !next.wires) syncWiringFromTables(next);
      standardizeCavityTables(next);
      projectWiringToTables(next);
      migrateLegacyComponents(next);
      captureDocumentComponents(next);
      if (options.refreshLibraryComponents ?? (options.reason === "open" || options.reason === "reload")) {
        refreshDocumentComponents(next);
      }
      cleanupSharedContactRows(next);
      syncCatalogs(next);
    }
    if (approved || this.readOnly || options.resetHistory !== false) {
      this.undoStack = [];
      this.redoStack = [];
      this.undoBytes = 0;
      this.dropped = 0;
    } else {
      this.pushHistory(JSON.stringify(this.doc));
    }
    this.doc = approved ? freezeSnapshot(next) : next;
    this.selection = null;
    this.also = [];
    this.liveSnapshot = null;
    if (approved && this.tool !== "select") {
      this.tool = "select";
      this.emit("tool", { tool: "select" });
    }
    if (!approved) this.persist?.(this.doc);
    this.emit("load", { doc: next, ...(options.reason ? { reason: options.reason } : {}) });
    this.emit("selection", { selection: null });
    this.emit("doc", { reason: options.reason ?? "load" });
  }

  snapshot(): HarnessDoc {
    return cloneDoc(this.doc);
  }

  /** A successful publication establishes durable lineage without changing the editable content history. */
  recordPublishedRevision(projectId: string, parentId: string, revision: string): void {
    if (
      this.readOnly ||
      !projectId.trim() ||
      projectId !== projectId.trim() ||
      !validRevisionId(parentId) ||
      revision !== parentId ||
      (this.doc.revisionInfo?.projectId !== undefined && this.doc.revisionInfo.projectId !== projectId)
    ) {
      throw new Error("Invalid published revision lineage");
    }
    const revisionInfo = { projectId, parentId };
    function withLineage(snapshot: string): string {
      const historical = JSON.parse(snapshot) as HarnessDoc;
      historical.revisionInfo = revisionInfo;
      return JSON.stringify(historical);
    }
    this.undoStack = this.undoStack.map(withLineage);
    this.redoStack = this.redoStack.map(withLineage);
    this.undoBytes = this.undoStack.reduce((total, snapshot) => total + snapshot.length, 0);
    if (this.liveSnapshot !== null) {
      const original = JSON.parse(this.liveSnapshot) as HarnessDoc;
      original.revisionInfo = revisionInfo;
      original.meta.revision = revision;
      this.liveSnapshot = JSON.stringify(original);
    }
    this.doc = { ...this.doc, meta: { ...this.doc.meta, revision }, revisionInfo };
    this.afterChange("publication");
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
    if (this.readOnly && tool !== "select") return;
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
