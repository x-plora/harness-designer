/** Maximum size of a drawing file or snapshot accepted for reading. */
export const MAX_DRAWING_BYTES = 64 * 1024 * 1024;

/** Maximum number of entries in a top-level drawing collection. */
export const MAX_COLLECTION_ITEMS = 100_000;

/** Maximum number of rows in one drawing table. */
export const MAX_TABLE_ROWS = 50_000;

export class DrawingTooLargeError extends Error {
  constructor(message = "The drawing file is too large.") {
    super(message);
    this.name = "DrawingTooLargeError";
    this.code = "too-large";
  }
}
