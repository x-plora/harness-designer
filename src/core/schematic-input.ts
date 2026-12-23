import { nodeForTable } from "./doc";
import type { HarnessDoc } from "./types";

/**
 * The document fields the schematic model is built from.
 *
 * Bend coordinates never reach the schematic: the model only knows the branch
 * a wire runs along, not where the branch bends on the sheet. Inline labels and
 * tables backed by a node are likewise absent from its layout and content.
 */
export function schematicInputSignature(doc: HarnessDoc): string {
  const { inlines, segments, tables, components, ...rest } = doc;
  return JSON.stringify({
    ...rest,
    components:
      components?.map((component) => {
        const copy: Record<string, unknown> = { ...component };
        delete copy.artwork;
        return copy;
      }) ?? [],
    segments: segments.map((segment) => {
      const copy = { ...segment };
      delete copy.points;
      return copy;
    }),
    tables: tables.map((table) => {
      const { x, y, ...rest } = table;
      return nodeForTable(doc, table) ? rest : { ...rest, x, y };
    }),
    inlines: inlines.map(({ id, seg }) => ({ id, seg })),
  });
}

/** Tracks the schematic inputs last committed to the model. */
export class SchematicInputTracker {
  private signature: string | null = null;

  /** Forget the baseline, e.g. after a document load, so the next event rebuilds. */
  reset(): void {
    this.signature = null;
  }

  /** Updates the baseline and reports whether schematic inputs changed since it. */
  changed(doc: HarnessDoc): boolean {
    const next = schematicInputSignature(doc);
    const changed = this.signature !== next;
    this.signature = next;
    return changed;
  }
}
