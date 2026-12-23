import type { LibraryEntry } from "../src/core/component-library";

export interface LibraryManifest {
  schemaVersion: 1;
  version: number;
  id: string;
  name: string;
  categories: string[];
}

export interface VerifiedLibrary {
  manifest: LibraryManifest;
  digest: string;
  components: LibraryEntry[];
}

export function verifyGeometry(descriptor: unknown): void;
export function readLibrarySource(directory: string): Promise<VerifiedLibrary>;
export function readLibraryFile(file: string): Promise<VerifiedLibrary>;
export function buildLibrary(sourceDirectory: string, outputFile: string): Promise<VerifiedLibrary>;
