import { describe, expect, it } from "vitest";
import { emptyDoc } from "@/core/doc";
import { documentFileName } from "@/io/file";

describe("document file names", () => {
  it("falls back from Windows device names even when they have an extension", () => {
    const doc = emptyDoc();
    doc.meta.title = "Harness A";
    for (const part of [
      "COM1.panel",
      "con",
      "PRN.rev",
      "AUX",
      "NUL",
      "CONIN$",
      "CONOUT$.panel",
      "COM¹",
      "LPT².p",
      "LPT³",
    ]) {
      doc.meta.partNumber = part;
      expect(documentFileName(doc, "pdf")).toBe("Harness A.pdf");
    }
    doc.meta.title = "LPT1.release";
    expect(documentFileName(doc, "pdf")).toBe("harness.pdf");
  });

  it("keeps valid dotted part numbers, including names with device-like prefixes", () => {
    const doc = emptyDoc();
    doc.meta.title = "Harness A";
    for (const part of ["PN.001", "COM10.panel", "COM1A.panel", "AUXILIARY.1", "45.7373.8526"]) {
      doc.meta.partNumber = part;
      expect(documentFileName(doc, "pdf")).toBe(`${part}.pdf`);
    }
  });
});
