import { afterEach, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import type { AppContext } from "@/app/context";
import { cavityHeadings } from "@/core/cavity-table";
import { setLibraryComponents, type LibraryComponent } from "@/core/component-library";
import { Store } from "@/core/store";
import { openDialog } from "@/ui/dialogs";
import { openProductionSettings } from "@/ui/production-settings";
import { readLibrarySource } from "../shared/component-library.mjs";

vi.mock("@/ui/dialogs", () => ({ openDialog: vi.fn() }));

const { components: original } = await readLibrarySource(
  fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
);

class DocumentStub {
  closed = false;
  createElement(name: string) {
    if (this.closed) throw new Error("Cannot create elements in a closed popup");
    return new ElementStub(name, this);
  }
}

class ElementStub extends EventTarget {
  private fieldValue = "";
  label = "";
  textContent = "";
  checked = false;
  hidden = false;
  isConnected = false;
  readonly dataset: Record<string, string> = {};
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly children: ElementStub[] = [];
  readonly attributes = new Map<string, string>();
  private readonly classes = new Set<string>();
  readonly classList = {
    add: (value: string) => this.classes.add(value),
    contains: (value: string) => this.classes.has(value),
    toggle: (value: string, force: boolean) => (force ? this.classes.add(value) : this.classes.delete(value)),
  };

  constructor(
    readonly localName: string,
    readonly ownerDocument: DocumentStub,
  ) {
    super();
  }

  get value() {
    if (this.ownerDocument.closed) throw new Error("Cannot read a closed popup control");
    return this.fieldValue;
  }

  set value(value: string) {
    this.fieldValue = value;
  }

  append(...children: ElementStub[]) {
    for (const child of children) expect(child.ownerDocument).toBe(this.ownerDocument);
    this.children.push(...children);
  }

  replaceChildren(...children: ElementStub[]) {
    this.children.length = 0;
    this.append(...children);
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  all(): ElementStub[] {
    return [this, ...this.children.flatMap((child) => child.all())];
  }
}

const key = (name: string) => `production.settings.${name}`;
const control = (body: ElementStub, name: string) => {
  const found = body.all().find((el) => el.label === key(name) || el.textContent === key(name));
  if (!found) throw new Error(`Missing production setting ${name}`);
  return found;
};
const material = (body: ElementStub) => control(body, "materialSelection");
const pending = (body: ElementStub) =>
  material(body).classList.contains("production-settings__material-pending");
const selectedLabel = (select: ElementStub) =>
  select.children.find(({ value }) => value === select.value)?.textContent;
function choose(select: ElementStub, label: string) {
  const option = select.children.find(({ textContent }) => textContent.includes(label));
  if (!option) throw new Error(`Missing material option ${label}`);
  select.value = option.value;
  select.dispatchEvent(new Event("change"));
}
const click = (element: ElementStub) => element.dispatchEvent(new Event("click"));

function wirePart(id: string, color = "red", wireType = "PVAM"): LibraryComponent {
  return {
    schemaVersion: 1,
    id,
    type: "wire",
    name: { en: id, it: id, ru: id },
    shortName: { en: id, it: id, ru: id },
    manufacturer: "Fixture maker",
    partNumber: id,
    unit: "m",
    properties: { color, wireType, section: 0.5, sectionUnit: "mm2" },
    views: {},
  };
}

function library(...descriptors: LibraryComponent[]) {
  setLibraryComponents(descriptors.map((descriptor) => ({ descriptor, directory: "wire", artwork: {} })));
}

function fixture(...parts: LibraryComponent[]) {
  library(...parts);
  vi.stubGlobal("document", new DocumentStub());
  const store = new Store();
  store.load({
    wireUnit: "mm2",
    nodes: [
      { id: "a", name: "A", kind: "connector" },
      { id: "b", name: "B", kind: "connector" },
    ],
    tables: [
      {
        id: "ta",
        node: "a",
        kind: "table",
        head: cavityHeadings("mm2"),
        rows: [
          ["1", "", "RD", "0.5", "OLD", "", "B", "1", "Power", "a1 note"],
          ["2", "", "RD", "0.5", "OLD", "", "B", "2", "Power", "a2 note"],
        ],
      },
      {
        id: "tb",
        node: "b",
        kind: "table",
        head: cavityHeadings("mm2"),
        rows: [
          ["1", "", "RD", "0.5", "OLD", "", "A", "1", "Power", "b1 note"],
          ["2", "", "RD", "0.5", "OLD", "", "A", "2", "Power", "b2 note"],
        ],
      },
    ],
  });
  const app = {
    store,
    get doc() {
      return store.doc;
    },
    t: (name: string) => name,
    toast: { error: vi.fn() },
  } as unknown as AppContext;
  return { app, store };
}

function dialog(run: (body: ElementStub, canConfirm: () => boolean) => boolean | Promise<boolean>) {
  vi.mocked(openDialog).mockImplementationOnce(async (config) => {
    // Native windows mount asynchronously, using a distinct custom element registry.
    await Promise.resolve();
    const popup = new DocumentStub();
    const body = popup.createElement("div");
    config.fillBody(
      body as unknown as HTMLElement,
      () => undefined,
      () => undefined,
    );
    const canConfirm = (): boolean => config.canConfirm?.() !== false;
    try {
      if (await run(body, canConfirm)) {
        expect(canConfirm()).toBe(true);
        return config.confirmValue();
      }
      return config.cancelValue();
    } finally {
      // The native child closes before the caller gets the accepted result.
      popup.closed = true;
    }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  setLibraryComponents(original);
});

describe("wire materials in production settings", () => {
  it("preselects an exact match but applying the suggestion alone changes nothing", async () => {
    const { app, store } = fixture(wirePart("Z matching"), wirePart("A other", "black"));
    const before = store.snapshot();
    dialog((body) => {
      expect(selectedLabel(material(body))).toContain("Z matching");
      expect(pending(body)).toBe(true);
      expect(material(body).children[0]!.textContent).toContain("Z matching");
      return true;
    });
    await openProductionSettings(app);
    expect(store.doc).toEqual(before);
    expect(store.undo()).toBe(false);
  });

  it("prioritizes multiple exact matches, starts unassigned and keeps searching other materials", async () => {
    const { app, store } = fixture(
      wirePart("Z matching"),
      wirePart("M matching"),
      wirePart("A other", "black"),
    );
    const before = store.snapshot();
    dialog((body) => {
      expect(
        material(body)
          .children.slice(0, 2)
          .map(({ textContent }) => textContent),
      ).toEqual([expect.stringContaining("M matching"), expect.stringContaining("Z matching")]);
      expect(selectedLabel(material(body))).toBe(key("unassigned"));
      expect(pending(body)).toBe(false);
      const filter = control(body, "filterParts");
      filter.value = "A other";
      filter.dispatchEvent(new Event("input"));
      expect(material(body).children).toHaveLength(2);
      choose(material(body), "A other");
      expect(pending(body)).toBe(true);
      return true;
    });
    await openProductionSettings(app);
    expect(store.doc).toEqual(before);
  });

  it("assigns only checked wires, persists the new type on both projections and undoes in one step", async () => {
    const { app, store } = fixture(wirePart("matching"));
    const before = store.snapshot();
    expect(before.wires).toHaveLength(2);
    const [first, second] = before.wires!;
    dialog((body) => {
      const checks = body.all().filter((el) => el.localName === "wa-checkbox");
      checks[1]!.checked = false;
      checks[1]!.dispatchEvent(new Event("change"));
      click(control(body, "assignMaterial"));
      expect(selectedLabel(material(body))).toContain("matching");
      expect(pending(body)).toBe(false);
      expect(store.doc).toEqual(before);
      return true;
    });
    await openProductionSettings(app);
    expect(store.doc.production?.wireMaterials).toEqual({ [first!.id]: "matching" });
    expect(store.doc.wires?.find(({ id }) => id === first!.id)).toEqual({ ...first, type: "PVAM" });
    expect(store.doc.wires?.find(({ id }) => id === second!.id)).toEqual(second);
    for (const table of before.tables) {
      const expected = structuredClone(table.rows);
      const source = first!.sources?.find(({ tableId }) => tableId === table.id);
      if (source) expected[source.row]![4] = "PVAM";
      expect(store.doc.tables.find(({ id }) => id === table.id)?.rows).toEqual(expected);
    }
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.undo()).toBe(false);
  });

  it("starts unassigned when no material matches and discards a manual assignment when cancelled", async () => {
    const { app, store } = fixture(wirePart("other", "black"));
    const before = store.snapshot();
    dialog((body) => {
      expect(selectedLabel(material(body))).toBe(key("unassigned"));
      expect(pending(body)).toBe(false);
      choose(material(body), "other");
      expect(pending(body)).toBe(true);
      click(control(body, "assignMaterial"));
      expect(pending(body)).toBe(false);
      return false;
    });
    await openProductionSettings(app);
    expect(store.doc).toEqual(before);
    expect(store.undo()).toBe(false);
  });

  it("rejects a deleted library choice while the modal is open", async () => {
    const { app, store } = fixture(wirePart("matching"));
    const before = store.snapshot();
    dialog((body) => {
      library();
      click(control(body, "assignMaterial"));
      expect(pending(body)).toBe(true);
      expect(body.all().some(({ textContent }) => textContent === key("assignmentFailed"))).toBe(true);
      return true;
    });
    await openProductionSettings(app);
    expect(store.doc).toEqual(before);
  });

  it("shows a saved assigned material normally without the library and can clear it", async () => {
    const { app, store } = fixture(wirePart("matching"));
    dialog((body) => {
      click(control(body, "assignMaterial"));
      return true;
    });
    await openProductionSettings(app);
    library();
    dialog((body) => {
      expect(selectedLabel(material(body))).toContain("matching");
      expect(pending(body)).toBe(false);
      click(control(body, "assignMaterial"));
      expect(pending(body)).toBe(false);
      choose(material(body), key("unassigned"));
      expect(pending(body)).toBe(true);
      click(control(body, "assignMaterial"));
      // The unassigned group offers the still-available saved material again.
      expect(selectedLabel(material(body))).toContain("matching");
      expect(pending(body)).toBe(true);
      return true;
    });
    await openProductionSettings(app);
    expect(store.doc.production?.wireMaterials).toBeUndefined();
    expect(store.doc.wires?.every(({ type }) => type === "PVAM")).toBe(true);
  });

  it("creates a wire material in a nested window, refreshes the parent and applies the draft", async () => {
    const { app, store } = fixture();
    const before = store.snapshot();
    dialog(async (body) => {
      click(control(body, "createWire"));
      await vi.waitFor(() => expect(selectedLabel(material(body))).toContain("New wire"));
      expect(pending(body)).toBe(true);
      expect(store.doc).toEqual(before);
      click(control(body, "assignMaterial"));
      return true;
    });
    dialog((body, canConfirm) => {
      expect(canConfirm()).toBe(false);
      control(body, "name").value = "New wire";
      control(body, "partNumber").value = "NW-1";
      control(body, "manufacturer").value = "Fixture maker";
      expect(canConfirm()).toBe(true);
      return true;
    });
    await openProductionSettings(app);
    const part = store.doc.components?.find(({ partNumber }) => partNumber === "NW-1");
    expect(part).toBeDefined();
    expect(Object.values(store.doc.production?.wireMaterials ?? {})).toEqual([part!.id, part!.id]);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });
});

describe("production settings dialogs", () => {
  it("reads a nested extra material's values before its window closes", async () => {
    const { app, store } = fixture(wirePart("matching"));
    const before = store.snapshot();
    dialog(async (body) => {
      click(control(body, "addMaterial"));
      await vi.waitFor(() => expect(control(body, "notes").value).toBe("Cut to length"));
      expect(store.doc).toEqual(before);
      return true;
    });
    dialog((body, canConfirm) => {
      const quantity = control(body, "quantity");
      expect(canConfirm()).toBe(false);
      choose(control(body, "partSelection"), "matching");
      quantity.value = "-1";
      expect(canConfirm()).toBe(false);
      quantity.value = "2.5";
      control(body, "notes").value = " Cut to length ";
      expect(canConfirm()).toBe(true);
      return true;
    });
    await openProductionSettings(app, "extraMaterials");
    expect(store.doc.production?.extraMaterials?.[0]?.id).toBeTruthy();
    expect(store.doc.production?.extraMaterials).toMatchObject([
      {
        componentId: "matching",
        componentType: "wire",
        quantity: 2.5,
        notes: "Cut to length",
      },
    ]);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("keeps Enter in an input from the child document from applying the settings", async () => {
    const { app, store } = fixture();
    const before = store.snapshot();
    dialog((body) => {
      const input = body.ownerDocument.createElement("input");
      const event = new Event("keydown");
      Object.assign(event, { key: "Enter", composedPath: () => [input, body] });
      const stopped = vi.spyOn(event, "stopPropagation");
      body.dispatchEvent(event);
      expect(stopped).toHaveBeenCalledOnce();
      return false;
    });
    await openProductionSettings(app, "protection");
    expect(store.doc).toEqual(before);
  });
});
