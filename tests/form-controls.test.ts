import { describe, expect, it, vi } from "vitest";
import type WaInput from "@awesome.me/webawesome/dist/components/input/input.js";
import { focusWhenReady, optionalNumberValue } from "@/ui/form-controls";

/** Only the numeric input contract is needed before a WA shadow input mounts. */
const pendingInput = (value: string | null): WaInput =>
  ({ localName: "wa-input", value }) as unknown as WaInput;

const nativeInput = (value: string, valueAsNumber: number, badInput = false): HTMLInputElement =>
  ({ localName: "input", value, valueAsNumber, validity: { badInput } }) as HTMLInputElement;

describe("optional number fields", () => {
  it.each([null, ""])("treats a blank value before render as unset (%s)", (value) => {
    expect(optionalNumberValue(pendingInput(value))).toBeUndefined();
  });

  it.each([
    ["0", 0],
    ["-1.25", -1.25],
    [".5", 0.5],
    ["2e-3", 0.002],
    ["1e+2", 100],
  ] as const)("reads a finite numeric value before render (%s)", (value, expected) => {
    expect(optionalNumberValue(pendingInput(value))).toBe(expected);
  });

  it.each([" ", "0x10", "+1", "1e", "1e309", "NaN"])("rejects malformed or nonfinite text (%s)", (value) => {
    expect(optionalNumberValue(pendingInput(value))).toBeNaN();
  });

  it("distinguishes a native blank from bad input after the shadow control renders", () => {
    expect(optionalNumberValue(nativeInput("", NaN))).toBeUndefined();
    const control = { ...pendingInput(""), input: nativeInput("", NaN, true) } as WaInput;
    expect(optionalNumberValue(control)).toBeNaN();
    expect(optionalNumberValue({ ...control, input: nativeInput("1e2", 100) } as WaInput)).toBe(100);
  });
});

describe("deferred control focus", () => {
  it("checks the caller's focus guard after the component finishes rendering", async () => {
    let done: (() => void) | undefined;
    const updateComplete = new Promise<void>((resolve) => {
      done = resolve;
    });
    const focus = vi.fn();
    const control = {
      updateComplete,
      focus,
      isConnected: true,
      closest: () => null,
      hasAttribute: () => false,
    } as unknown as HTMLElement;
    let current = true;
    const deferred = focusWhenReady(control, { preventScroll: true }, () => current);
    expect(focus).not.toHaveBeenCalled();
    current = false;
    done?.();
    await deferred;
    expect(focus).not.toHaveBeenCalled();

    current = true;
    await focusWhenReady(control, { preventScroll: true }, () => current);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });
});
