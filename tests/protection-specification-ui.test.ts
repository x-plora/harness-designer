import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { Store } from "@/core/store";
import type { ProtectionSpecificationSettings } from "@/core/types";
import { exportProtectionSpecification } from "@/io/protection-specification";
import { openDialog } from "@/ui/dialogs";
import { openProtectionSpecification } from "@/ui/protection-specification";

vi.mock("@/ui/dialogs", () => ({ openDialog: vi.fn() }));
vi.mock("@/io/protection-specification", () => ({ exportProtectionSpecification: vi.fn() }));

class ElementStub extends EventTarget {
  get ownerDocument(): Document {
    return document;
  }
  id = "";
  value = "";
  label = "";
  hidden = false;
  isConnected = false;
  textContent = "";
  updateComplete = Promise.resolve(true);
  input?: { value: string; valueAsNumber: number; validity: { badInput: boolean }; setAttribute: () => void };
  readonly attributes = new Map<string, string>();
  readonly children: ElementStub[] = [];

  constructor(readonly localName: string) {
    super();
  }

  append(...children: ElementStub[]) {
    this.children.push(...children);
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
}

function fixture(settings?: ProtectionSpecificationSettings) {
  vi.clearAllMocks();
  const inputs: ElementStub[] = [];
  vi.stubGlobal("document", {
    createElement: (name: string) => {
      const el = new ElementStub(name);
      if (name === "wa-input") inputs.push(el);
      return el;
    },
  });
  const store = new Store();
  if (settings) store.doc.protectionSpecification = { ...settings };
  const toast = { error: vi.fn() };
  const app = {
    store,
    get doc() {
      return store.doc;
    },
    t: (key: string) => key,
    toast,
  } as unknown as AppContext;
  return { app, store, toast, inputs };
}

function nativeNumber(control: ElementStub, value: string, badInput = false) {
  control.value = value;
  control.input = {
    value,
    valueAsNumber: value === "" ? NaN : Number(value),
    validity: { badInput },
    setAttribute: vi.fn(),
  };
  control.dispatchEvent(new Event("input"));
}

describe("protection specification number controls", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses WA labels and distinguishes blank fields from malformed numbers before and after render", async () => {
    const { app, store, inputs } = fixture();
    vi.mocked(openDialog).mockImplementationOnce((config) => {
      const body = new ElementStub("div");
      const focus = config.fillBody(
        body as unknown as HTMLElement,
        () => undefined,
        () => undefined,
      );
      const [allowance, tape] = inputs;
      if (!allowance || !tape) throw new Error("Missing numeric fields");
      expect(focus).toBe(allowance);
      expect(allowance.label).toBe("protectionSpec.conduitAllowance");
      expect(tape.label).toBe("protectionSpec.tapeConsumption");
      expect(config.canConfirm?.()).toBe(true);

      allowance.value = "1e";
      expect(config.canConfirm?.()).toBe(false);
      allowance.value = "0";
      tape.value = "0";
      expect(config.canConfirm?.()).toBe(false);
      tape.value = "2.5";
      expect(config.canConfirm?.()).toBe(true);

      // The browser reports an empty value for an incomplete exponent, but
      // badInput distinguishes it from the optional, deliberately blank field.
      nativeNumber(allowance, "", true);
      expect(config.canConfirm?.()).toBe(false);
      expect(allowance.attributes.get("aria-invalid")).toBe("true");
      nativeNumber(allowance, "");
      expect(config.canConfirm?.()).toBe(true);
      expect(allowance.attributes.get("aria-invalid")).toBe("false");
      nativeNumber(allowance, "-1");
      expect(config.canConfirm?.()).toBe(false);
      nativeNumber(allowance, "0");
      nativeNumber(tape, "2.5");
      expect(config.canConfirm?.()).toBe(true);
      return Promise.resolve(config.confirmValue());
    });

    await openProtectionSpecification(app);
    expect(store.doc.protectionSpecification).toEqual({ conduitAllowanceMm: 0, tapeMetresPerMetre: 2.5 });
    expect(exportProtectionSpecification).toHaveBeenCalledWith(app);
    expect(store.undo()).toBe(true);
    expect(store.doc.protectionSpecification).toBeUndefined();
  });

  it("clears both optional settings in one edit and preserves the existing export contract", async () => {
    const existing = { conduitAllowanceMm: 25, tapeMetresPerMetre: 1.5 };
    const { app, store, inputs } = fixture(existing);
    vi.mocked(openDialog).mockImplementationOnce((config) => {
      config.fillBody(
        new ElementStub("div") as unknown as HTMLElement,
        () => undefined,
        () => undefined,
      );
      for (const input of inputs) nativeNumber(input, "");
      expect(config.canConfirm?.()).toBe(true);
      return Promise.resolve(config.confirmValue());
    });
    await openProtectionSpecification(app);
    expect(store.doc.protectionSpecification).toBeUndefined();
    expect(exportProtectionSpecification).toHaveBeenCalledOnce();
    expect(store.undo()).toBe(true);
    expect(store.doc.protectionSpecification).toEqual(existing);
  });

  it("does not export or overwrite changed settings after the dialog becomes stale", async () => {
    const { app, store, toast, inputs } = fixture({ conduitAllowanceMm: 10 });
    vi.mocked(openDialog).mockImplementationOnce((config) => {
      config.fillBody(
        new ElementStub("div") as unknown as HTMLElement,
        () => undefined,
        () => undefined,
      );
      inputs[0]!.value = "15";
      store.edit((doc) => {
        doc.protectionSpecification = { conduitAllowanceMm: 50 };
      });
      return Promise.resolve(config.confirmValue());
    });
    await openProtectionSpecification(app);
    expect(store.doc.protectionSpecification).toEqual({ conduitAllowanceMm: 50 });
    expect(toast.error).toHaveBeenCalledWith("protectionSpec.stale");
    expect(exportProtectionSpecification).not.toHaveBeenCalled();
  });
});
