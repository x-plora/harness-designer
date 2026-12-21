import type { DocumentComponent } from "./types";

export interface TerminalWireRange {
  min?: number;
  max?: number;
  exact?: number;
}

/** A missing range is valid; malformed or contradictory saved bounds are not. */
export function terminalWireRange(terminal: DocumentComponent): TerminalWireRange | null {
  const properties = terminal.properties as Record<string, unknown> | undefined;
  const { wireSectionMinMm2: min, wireSectionMaxMm2: max, wireSectionMm2: exact } = properties ?? {};
  const valid = (bound: unknown): bound is number | undefined =>
    bound === undefined || (typeof bound === "number" && Number.isFinite(bound) && bound > 0);
  if (!valid(min) || !valid(max) || !valid(exact)) return null;
  if (min !== undefined && max !== undefined && min > max) return null;
  if (exact !== undefined && ((min !== undefined && exact < min) || (max !== undefined && exact > max)))
    return null;
  return {
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    ...(exact === undefined ? {} : { exact }),
  };
}

export function terminalWireRangeContains({ min, max, exact }: TerminalWireRange, area: number): boolean {
  return (
    (min === undefined || area >= min - 1e-9) &&
    (max === undefined || area <= max + 1e-9) &&
    (exact === undefined || Math.abs(area - exact) <= 1e-9)
  );
}
