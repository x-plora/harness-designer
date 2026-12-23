import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const coreDir = join(root, "src/core");
const forbidden =
  /^(?:@\/(?:render|io|ui|app|plugins|production)(?:\/|$)|\.\.?\/(?:render|io|ui|app|plugins|production)(?:\/|$))/;

function coreFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return coreFiles(path);
    return entry.isFile() && entry.name.endsWith(".ts") ? [path] : [];
  });
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const pattern = /\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) {
    if (match[1]) specifiers.push(match[1]);
  }
  return specifiers;
}

describe("layer boundaries", () => {
  it("keeps src/core independent of render, io, ui, app, plugins and production", () => {
    const violations = coreFiles(coreDir).flatMap((file) =>
      importSpecifiers(readFileSync(file, "utf8"))
        .filter((specifier) => forbidden.test(specifier))
        .map((specifier) => `${file}: ${specifier}`),
    );
    expect(violations).toEqual([]);
  });

  it("serializes documents in core and re-exports from io/file", async () => {
    expect(existsSync(join(coreDir, "serialization.ts"))).toBe(true);
    const core = await import("@/core/serialization");
    expect(typeof core.savedDocObject).toBe("function");
    expect(typeof core.serializeDoc).toBe("function");
    expect(typeof core.serializeDocCompact).toBe("function");
    const io = await import("@/io/file");
    expect(io.savedDocObject).toBe(core.savedDocObject);
    expect(io.serializeDoc).toBe(core.serializeDoc);
    expect(io.serializeDocCompact).toBe(core.serializeDocCompact);
  });

  it("keeps the production service layer outside core", () => {
    expect(existsSync(join(root, "src/production/production-payload.ts"))).toBe(true);
    expect(existsSync(join(root, "src/production/production-native.ts"))).toBe(true);
    expect(existsSync(join(coreDir, "production-payload.ts"))).toBe(false);
    expect(existsSync(join(coreDir, "production-native.ts"))).toBe(false);
  });
});
