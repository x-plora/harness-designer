export const MAX_DRAWING_BYTES: number;
export const MAX_COLLECTION_ITEMS: number;
export const MAX_TABLE_ROWS: number;
export declare class DrawingTooLargeError extends Error {
  readonly code: "too-large";
  constructor(message?: string);
}
