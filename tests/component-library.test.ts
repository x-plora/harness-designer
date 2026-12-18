import { describe, expect, it } from "vitest";
import {
  componentById,
  componentName,
  componentShortName,
  componentViewPath,
  libraryComponents,
} from "@/core/component-library";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import { emptyDoc, normalizeDoc, tableColumns } from "@/core/doc";
import type { HarnessDoc } from "@/core/types";
import { serializeDoc } from "@/io/file";
import { t } from "@/i18n";
import { connectorDisplayLabel } from "@/render/connector-projections";

const artwork = import.meta.glob<string>("../libs/x-components/*/*.svg", {
  eager: true,
  import: "default",
  query: "?raw",
});

describe("X-Components library", () => {
  it("loads localized descriptors and resolves every bundled SVG", () => {
    expect(new Set(libraryComponents.map(({ id }) => id)).size).toBe(libraryComponents.length);
    expect(new Set(libraryComponents.map(({ type }) => type))).toEqual(
      new Set([
        "connector",
        "terminal",
        "conduit",
        "tape",
        "fitting",
        "boot",
        "insulator",
        "fuse",
        "heat-shrink",
      ]),
    );
    const referenced = new Set<string>();
    for (const component of libraryComponents) {
      for (const locale of ["ru", "en", "it"] as const) {
        expect(component.name[locale].trim()).not.toBe("");
        expect(component.shortName[locale].trim()).not.toBe("");
      }
      for (const role of Object.keys(component.views)) {
        const path = `../libs/x-components/${componentViewPath(component.id, role)}`;
        expect(artwork[path]).toContain("<svg");
        referenced.add(path);
      }
    }
    expect(referenced).toEqual(new Set(Object.keys(artwork)));
    expect(componentById("aptiv-33504115-black")?.partNumber).toBe("33504115");
    expect(componentById("din43650-c-8mm")?.name.ru).toContain("датчика давления");
    expect(componentById("sb202-l")?.name.ru).toContain("электромагнитного клапана");
    expect(componentViewPath("tape", "preview")).toBe("tapes/Automotive_cloth_tape.svg");
    expect(componentViewPath("0600420", "front")).toBe("fuses/UNIVAL_Norma_front.svg");
    expect(componentViewPath("0600460", "side")).toBe("fuses/UNIVAL_Norma_side.svg");
    expect(componentViewPath("heat-shrink-adhesive", "preview")).toBe(
      "protections/Heat_shrink_adhesive_lined_heated.svg",
    );
    expect(componentViewPath("heat-shrink-unlined", "preview")).toBe(
      "protections/Heat_shrink_unlined_heated.svg",
    );
    expect(componentViewPath("НШВИ 1,0-8", "preview")).toBe("terminals/NSHVI.svg");
    expect(componentViewPath("НШВИ 2,5-8", "preview")).toBe("terminals/NSHVI.svg");
    expect(componentName("unlisted", "manual")).toBe("manual");
    expect(componentShortName("unlisted")).toBe("unlisted");
  });

  it("places the five-contact Ф57.830.065 relay socket and preserves its views and terminal selection metadata", () => {
    const doc = emptyDoc();
    const id = "f57-830-065";
    const pins = ["30", "85", "86", "87", "87a"];
    const properties = {
      pins,
      terminalViews: true,
      thirdView: "side",
      gender: "female",
      terminalWidthMm: 6.3,
      terminalSelection: { kind: "female", widthMm: 6.3 },
      okpCode: "45 7373 9078",
    };
    expect(componentById(id)).toMatchObject({ partNumber: "Ф57.830.065", properties });
    expect(componentViewPath(id, "wireSide")).toBe("connectors/F57-830-065_rear.svg");
    expect(componentViewPath(id, "latchSide")).toBe("connectors/F57-830-065_front.svg");
    expect(componentViewPath(id, "topSide")).toBe("connectors/F57-830-065_side.svg");

    const definition = connectorTypeChoices(doc).find((type) => type.id === id)!;
    expect(definition.pins).toEqual(pins);
    expect(definition.wireSide.contacts.map(({ label }) => label)).toEqual(pins);
    expect(definition.latchSide.contacts.map(({ label }) => label)).toEqual(pins);
    expect(definition.topSide?.contacts).toEqual([]);
    // The mating face and cable entry show opposite orientations of 85 and 86.
    expect(definition.latchSide.contacts.find(({ label }) => label === "85")!.x).toBeLessThan(
      definition.latchSide.contacts.find(({ label }) => label === "86")!.x,
    );
    expect(definition.wireSide.contacts.find(({ label }) => label === "85")!.x).toBeGreaterThan(
      definition.wireSide.contacts.find(({ label }) => label === "86")!.x,
    );

    const { table } = placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    expect(table.rows.map((row) => row[tableColumns(table).cavity!])).toEqual(pins);
    const saved = JSON.parse(serializeDoc(doc)) as HarnessDoc;
    expect(saved.components?.find((component) => component.id === id)).toMatchObject({ properties });
    const reopened = normalizeDoc(saved);
    expect(reopened.connectorTypes?.find((type) => type.id === id)).toEqual(definition);
  });

  it("converts legacy connector and protection assignments to one saved component section", () => {
    const doc = emptyDoc();
    const definition = connectorTypeChoices(doc).find(({ id }) => id === "delphi-15300027")!;
    const { node, table } = placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    const { node: peer } = placeTypedConnector(doc, t, definition, { x: 100, y: 0 }, { x: 100, y: 0 });
    doc.segments.push({
      id: "route",
      a: node.id,
      b: peer.id,
      len: "100 mm",
      refs: "",
      protection: ["tape", "4P904", "custom-layer"],
    });
    node.endProtection = { bootId: "RTI-102M", contacts: [] };
    const original = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    const before = structuredClone(original);
    const saved = JSON.parse(serializeDoc(original)) as HarnessDoc;

    expect(saved.connectorTypes).toBeUndefined();
    expect(saved.components?.map(({ id }) => id).sort()).toEqual(
      ["delphi-15300027", "tape", "4P904", "RTI-102M"].sort(),
    );
    expect(saved.components?.find(({ id }) => id === definition.id)).toMatchObject({
      schemaVersion: 1,
      type: "connector",
      partNumber: definition.partNumber,
      properties: { pins: definition.pins, wireSide: definition.wireSide, latchSide: definition.latchSide },
    });
    expect(saved.tables.find(({ id }) => id === table.id)?.connectorTypeId).toBe(definition.id);
    expect(saved.segments).toEqual(original.segments);
    expect(saved.nodes).toEqual(original.nodes);
    expect(original).toEqual(before);

    const reopened = normalizeDoc(saved);
    expect(reopened.connectorTypes).toEqual(original.connectorTypes);
    expect(reopened.tables).toEqual(original.tables);
    expect(reopened.segments).toEqual(original.segments);
    expect(JSON.parse(serializeDoc(reopened))).toEqual(saved);
  });

  it("preserves a custom stored connector with a built-in ID and different geometry", () => {
    const doc = emptyDoc();
    const definition = structuredClone(connectorTypeChoices(doc)[0]!);
    definition.name = "My connector variant";
    definition.wireSide.contacts[0]!.x = 17;
    placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    const saved = JSON.parse(serializeDoc(doc)) as HarnessDoc;
    expect(saved.connectorTypes).toBeUndefined();
    expect(saved.components?.[0]).toMatchObject({ properties: { wireSide: definition.wireSide } });
    expect(normalizeDoc(saved).connectorTypes).toEqual([definition]);
  });

  it("uses valid saved connector names in preference to the bundled labels", () => {
    const doc = emptyDoc();
    const definition = connectorTypeChoices(doc)[0]!;
    const descriptor = structuredClone(componentById(definition.id)!);
    const names = { ru: "My full name", en: "My full name", it: "My full name" };
    const shortNames = { ru: "My label", en: "My label", it: "My label" };
    const components = [
      { ...descriptor, type: "terminal", name: names, shortName: shortNames },
      { ...descriptor, name: names, shortName: shortNames },
    ];
    expect(connectorDisplayLabel(definition, components, "name")).toBe("My full name");
    expect(connectorDisplayLabel(definition, components, "shortName")).toBe("My label");
    expect(connectorDisplayLabel(definition, components.slice(0, 1), "name")).toBe(
      componentName(definition.id),
    );
    expect(connectorDisplayLabel(definition, [{ ...components[1]!, properties: {} }], "name")).toBe(
      componentName(definition.id),
    );
  });

  it("keeps independent legacy connector and terminal IDs and omits unknown optional fields", () => {
    const doc = emptyDoc();
    const definition = structuredClone(connectorTypeChoices(doc)[0]!);
    definition.id = "G155";
    definition.name = "Custom G155 connector";
    definition.manufacturer = "";
    definition.series = "";
    definition.partNumber = "";
    placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    doc.nodes.push({
      id: "bare",
      name: "Bare",
      x: 50,
      y: 0,
      kind: "connector",
      style: "pin",
      refs: "",
      endProtection: {
        contacts: [
          {
            contactId: "",
            terminalId: "G155",
            insulatorId: "G155-insulator",
            heatShrink: { mode: "terminal" },
          },
        ],
      },
    });
    const saved = JSON.parse(serializeDoc(doc)) as HarnessDoc;
    expect(
      saved.components
        ?.filter(({ id }) => id === "G155")
        .map(({ type }) => type)
        .sort(),
    ).toEqual(["connector", "terminal"]);
    const connector = saved.components?.find(({ type }) => type === "connector");
    expect(connector).not.toHaveProperty("manufacturer");
    expect(connector).not.toHaveProperty("series");
    expect(saved.components?.map(({ id }) => id)).toContain("G155-insulator");
    expect(saved.components?.map(({ id }) => id)).toContain("heat-shrink");
    const reopened = normalizeDoc(saved);
    expect(reopened.connectorTypes).toEqual([definition]);
    expect(reopened.nodes.find(({ id }) => id === "bare")?.endProtection).toEqual(
      doc.nodes.at(-1)?.endProtection,
    );
    expect((JSON.parse(serializeDoc(reopened)) as HarnessDoc).components).toEqual(saved.components);
  });
});
