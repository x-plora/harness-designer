import { hasRevisionRelease } from "../../shared/revision-checksum.mjs";
import { savedDocumentComponents } from "./document-components";
import type { HarnessDoc } from "./types";

/** The object a saved drawing holds, with the same section order in every format. */
export function savedDocObject(doc: HarnessDoc): Record<string, unknown> {
  const drawing = { ...doc };
  delete drawing.connectorTypes;
  if (hasRevisionRelease(doc)) return drawing;
  // Keep the new section last to make serialization stable after reopening.
  delete drawing.components;
  return { ...drawing, components: savedDocumentComponents(doc) };
}

/**
 * The text a saved `.json` holds. One-character indentation keeps the file
 * readable and diffable in version control without bloating it.
 */
export function serializeDoc(doc: HarnessDoc): string {
  return JSON.stringify(savedDocObject(doc), null, 1);
}

/** Compact form for recovery copies and internal comparisons; saved files stay pretty. */
export function serializeDocCompact(doc: HarnessDoc): string {
  return JSON.stringify(savedDocObject(doc));
}
