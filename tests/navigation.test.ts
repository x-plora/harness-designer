import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachNavigation,
  NavigationRouter,
  normalizeWheel,
  WHEEL_CLASSIFY_MS,
  WHEEL_IDLE_MS,
} from "@/ui/navigation";
import type { WheelSample } from "@/ui/navigation";

const anchor = { x: 200, y: 120 };
const sample = (overrides: Partial<WheelSample> = {}): WheelSample => ({
  dx: 0,
  dy: 0,
  mode: 0,
  time: 0,
  anchor,
  ...overrides,
});

const mouseStep = (time = 0): WheelSample => sample({ dy: 100, legacyY: -120, time });

describe("navigation input and routing", () => {
  const apply = vi.fn<ConstructorParameters<typeof NavigationRouter>[0]>();
  let router: NavigationRouter;

  beforeEach(() => {
    vi.useFakeTimers();
    apply.mockClear();
    router = new NavigationRouter(apply);
  });

  afterEach(() => {
    router.reset();
    vi.useRealTimers();
  });

  it("preserves fractional values and normalizes line and page deltas", () => {
    const event = {
      deltaX: 1.25,
      deltaY: -2.5,
      timeStamp: 19,
      clientX: anchor.x,
      clientY: anchor.y,
      wheelDeltaY: 3,
      ctrlKey: true,
    };
    for (const [mode, factor] of [
      [0, 1],
      [1, 16],
      [2, 400],
    ] as const) {
      expect(normalizeWheel({ ...event, deltaMode: mode }, true)).toEqual({
        dx: event.deltaX * factor,
        dy: event.deltaY * factor,
        mode,
        time: 19,
        anchor,
        ctrl: true,
        physicalControl: true,
        legacyX: undefined,
        legacyY: 3,
      });
    }
  });

  it("pans diagonally on the synthetic precise Electron trace", () => {
    // Electron 45.8.1/macOS sendInputEvent precision=true, converted to DOM.
    router.push(sample({ dx: -3.25, dy: -1.75, legacyX: 3, legacyY: 1 }));
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: "pan", dx: 3.25, dy: 1.75, anchor });
  });

  it("zooms on a stepped Electron wheel trace at the existing wheel sensitivity", () => {
    // Electron 45.8.1/macOS sendInputEvent precision=false, one wheel step.
    router.push(sample({ dy: -100, legacyY: 120 }));
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: "zoom", factor: 1.0015 ** 100, anchor });
  });

  it.each([
    [
      { dy: 1, legacyY: -3 },
      { dx: -2, dy: 4, legacyX: 6, legacyY: -12, time: 17 },
    ],
    [
      { dy: -1, legacyY: 3 },
      { dx: -1, dy: -2, legacyX: 3, legacyY: 6, time: 12 },
    ],
    [
      { dy: 1, legacyY: -3 },
      { dx: -1, dy: 3, legacyX: 3, legacyY: -9, time: 17 },
    ],
  ])("pans immediately on a vertical physical macOS trackpad trace start: %j", (first, next) => {
    // Recorded on a physical Mac trackpad in packaged Electron 45.8.1.
    // Rendering pressure can delay the next callback beyond the buffer delay,
    // even when its event timestamp shows it belongs to the same sequence.
    router.push(sample(first));
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: "pan", dx: -0, dy: -first.dy, anchor });
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS + 1);
    router.push(sample(next));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["pan", "pan"]);
    expect(apply).toHaveBeenLastCalledWith({ kind: "pan", dx: -next.dx, dy: -next.dy, anchor });
  });

  it("keeps ambiguous or sign-inconsistent fine deltas and discrete units in the zoom fallback", () => {
    router.push(sample({ dy: 1, legacyY: 3 }));
    expect(apply).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["zoom"]);
    router.push(sample({ dy: 16, mode: 1, legacyY: -48, time: WHEEL_IDLE_MS + 1 }));
    router.push(sample({ dy: 400, mode: 2, time: (WHEEL_IDLE_MS + 1) * 2 }));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["zoom", "zoom", "zoom"]);
  });

  it("infers a small varying vertical sequence without moving the view before classification", () => {
    router.push(sample({ dy: 3 }));
    expect(apply).not.toHaveBeenCalled();
    router.push(sample({ dy: 5.25, time: 12, anchor: { x: 202, y: 125 } }));
    expect(apply.mock.calls).toEqual([
      [{ kind: "pan", dx: -0, dy: -3, anchor }],
      [{ kind: "pan", dx: -0, dy: -5.25, anchor: { x: 202, y: 125 } }],
    ]);
    // A precise gesture can accelerate to a value associated with a wheel step.
    router.push(mouseStep(21));
    expect(apply).toHaveBeenLastCalledWith({ kind: "pan", dx: -0, dy: -100, anchor });
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(apply).toHaveBeenCalledTimes(3);
  });

  it("does not infer a discrete wheel from a single legacy tick alone", () => {
    router.push(sample({ dy: 4.5, legacyY: -120 }));
    expect(apply).not.toHaveBeenCalled();
    router.push(sample({ dy: 5.75, legacyY: -20, time: 10 }));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["pan", "pan"]);
  });

  it("keeps rapid step events and ambiguous high-resolution wheel steps in the zoom fallback", () => {
    for (const time of [0, 6, 12]) router.push(sample({ dy: 4, legacyY: -120, time }));
    expect(apply).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["zoom", "zoom", "zoom"]);
    router.push(sample({ dx: 1.5, dy: 0.3, time: 33 }));
    expect(apply).toHaveBeenLastCalledWith({ kind: "zoom", factor: 1.0015 ** -0.3, anchor });
  });

  it("falls back to zoom for an isolated ambiguous vertical event and pan for horizontal", () => {
    router.push(sample({ dy: 2.25 }));
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(apply).toHaveBeenCalledExactlyOnceWith({ kind: "zoom", factor: 1.0015 ** -2.25, anchor });
    router.push(sample({ dx: 4.25, time: WHEEL_IDLE_MS + 1 }));
    expect(apply).toHaveBeenLastCalledWith({ kind: "pan", dx: -4.25, dy: -0, anchor });
  });

  it("reclassifies after inactivity without requiring a persistent device mode", () => {
    router.push(sample({ dx: 1.5, dy: 2 }));
    router.push(mouseStep(WHEEL_IDLE_MS + 1));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["pan", "zoom"]);
  });

  it("gives confirmed mouse and trackpad streams priority over delta patterns", () => {
    router.push(sample({ dx: 2, dy: 1.5, source: "mouse", behavior: "continuous", streamId: "m" }));
    router.push(sample({ dy: 100, legacyY: -120, source: "trackpad", behavior: "discrete", streamId: "p" }));
    router.push(sample({ dx: 5.25, dy: 2, source: "mouse", streamId: "m", time: 1 }));
    router.push(sample({ dy: 100, streamId: "p", time: 2 }));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["zoom", "pan", "zoom", "pan"]);
  });

  it("uses confirmed metadata on a zero-delta begin and keeps a phased stream through an idle gap", () => {
    router.push(sample({ source: "trackpad", streamId: "p", phase: "begin" }));
    expect(apply).not.toHaveBeenCalled();
    router.push(sample({ dy: 100, legacyY: -120, streamId: "p", phase: "update", time: 5 }));
    router.push(
      sample({ dy: 100, legacyY: -120, streamId: "p", phase: "momentum", time: WHEEL_IDLE_MS + 10 }),
    );
    // The last platform phase and confirmed decision survive missing metadata.
    router.push(sample({ dy: 100, legacyY: -120, streamId: "p", time: WHEEL_IDLE_MS * 2 + 11 }));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["pan", "pan", "pan"]);
    router.push(sample({ streamId: "p", phase: "end", time: WHEEL_IDLE_MS * 3 }));
    router.push(sample({ dy: 100, legacyY: -120, streamId: "p", time: WHEEL_IDLE_MS * 3 + 1 }));
    expect(apply).toHaveBeenLastCalledWith({ kind: "zoom", factor: 1.0015 ** -100, anchor });
  });

  it("matches an explicit pinch ID even when only its begin describes the gesture", () => {
    router.push(sample({ gesture: "pinch", streamId: "p", phase: "begin" }));
    router.push(sample({ dy: 5, streamId: "p", phase: "update", time: WHEEL_IDLE_MS + 1 }));
    expect(apply).toHaveBeenCalledExactlyOnceWith({
      kind: "zoom",
      factor: Math.exp(-0.05),
      anchor,
    });
    router.push(sample({ streamId: "p", phase: "cancel", time: WHEEL_IDLE_MS + 2 }));
    router.push(sample({ dx: 10, streamId: "p", time: WHEEL_IDLE_MS + 3 }));
    expect(apply).toHaveBeenLastCalledWith({ kind: "pan", dx: -10, dy: -0, anchor });
  });

  it("prioritizes recognized gestures and treats ctrl-wheel as an explicit zoom intent", () => {
    router.push(sample({ dy: 100, source: "mouse", gesture: "scroll", streamId: "s" }));
    router.push(sample({ dx: 5, dy: 2, source: "trackpad", ctrl: true }));
    router.push(sample({ gesture: "pinch", scale: 1.25, source: "mouse", streamId: "p" }));
    expect(apply.mock.calls).toEqual([
      [{ kind: "pan", dx: -0, dy: -100, anchor }],
      [{ kind: "zoom", factor: Math.exp(-0.02), anchor }],
      [{ kind: "zoom", factor: 1.25, anchor }],
    ]);
  });

  it("preserves compatible pinch sensitivity over changing delta sizes and physical Control-wheel", () => {
    router.push(sample({ ctrl: true, dy: 4.25 }));
    router.push(sample({ ctrl: true, dy: 100, legacyY: -120, time: 1 }));
    router.push(sample({ ctrl: true, physicalControl: true, dy: 100, time: 2 }));
    const factors = [Math.exp(-0.0425), Math.exp(-1), 1.0015 ** -100];
    for (const [index, factor] of factors.entries()) {
      const op = apply.mock.calls[index]?.[0];
      expect(op?.kind).toBe("zoom");
      if (op?.kind === "zoom") expect(op.factor).toBeCloseTo(factor);
    }
  });

  it("uses reliable continuous/discrete engine information before DOM heuristics", () => {
    router.push(sample({ behavior: "continuous", dy: 100, legacyY: -120, streamId: "a" }));
    router.push(sample({ behavior: "discrete", dx: 0.25, dy: 0.75, streamId: "b" }));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["pan", "zoom"]);
  });

  it("stops identifiable inertial pan on mouse zoom and accepts the next explicit begin", () => {
    router.push(sample({ dx: 1, source: "trackpad", streamId: "p", phase: "begin" }));
    router.push(sample({ dy: 2, streamId: "p", phase: "momentum", time: 10 }));
    router.push(sample({ dy: 1, source: "mouse", streamId: "m", phase: "begin", time: 11 }));
    router.push(sample({ dy: 1, streamId: "p", phase: "momentum", time: 12 }));
    router.push(sample({ dy: 1, source: "trackpad", streamId: "p", phase: "begin", time: 13 }));
    expect(apply.mock.calls.map(([op]) => op.kind)).toEqual(["pan", "pan", "zoom", "pan"]);
  });

  it("finishes or cancels an explicit stream and clears buffered work on reset", () => {
    router.push(sample({ dy: 2, streamId: "p" }));
    router.push(sample({ phase: "end", streamId: "p", time: 1 }));
    expect(apply).toHaveBeenCalledTimes(1);
    router.push(sample({ dy: 3, streamId: "p", time: 2 }));
    router.push(sample({ phase: "cancel", streamId: "p", time: 3 }));
    router.push(sample({ dy: 4, time: 4 }));
    router.reset();
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("ignores non-finite or empty motion", () => {
    expect(router.push(sample({ dy: Infinity }))).toBe(false);
    expect(router.push(sample({}))).toBe(false);
    expect(router.push(sample({ gesture: "pinch", scale: 0 }))).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });
});

class SvgStub extends EventTarget {
  getBoundingClientRect() {
    return { left: 30, top: 50, width: 300, height: 240 };
  }
}

function wheel(overrides: Record<string, unknown> = {}) {
  return Object.assign(new Event("wheel", { cancelable: true }), {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    clientX: anchor.x,
    clientY: anchor.y,
    ctrlKey: false,
    ...overrides,
  });
}

function gesture(type: string, scale: number) {
  return Object.assign(new Event(type, { cancelable: true }), { scale });
}

function timed(event: Event, time: number): Event {
  Object.defineProperty(event, "timeStamp", { value: time });
  return event;
}

describe("SVG navigation adapter", () => {
  let svg: SvgStub;
  let win: EventTarget;
  let doc: EventTarget;
  let enabled: boolean;
  const panBy = vi.fn();
  const zoomBy = vi.fn();
  let navigation: ReturnType<typeof attachNavigation>;

  beforeEach(() => {
    vi.useFakeTimers();
    panBy.mockClear();
    zoomBy.mockClear();
    svg = new SvgStub();
    win = Object.assign(new EventTarget(), { GestureEvent: Event });
    doc = new EventTarget();
    enabled = true;
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    navigation = attachNavigation(svg as unknown as SVGSVGElement, { panBy, zoomBy, enabled: () => enabled });
  });

  afterEach(() => {
    navigation.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("prevents only handled motion on the SVG and leaves surrounding controls alone", () => {
    const nearby = new EventTarget();
    const outside = wheel({ deltaY: 100 });
    nearby.dispatchEvent(outside);
    expect(outside.defaultPrevented).toBe(false);
    const zero = wheel();
    svg.dispatchEvent(zero);
    expect(zero.defaultPrevented).toBe(false);
    const handled = wheel({ deltaX: 5.25, deltaY: 3 });
    svg.dispatchEvent(handled);
    expect(handled.defaultPrevented).toBe(true);
    expect(panBy).toHaveBeenCalledExactlyOnceWith(-5.25, -3, anchor);
    enabled = false;
    const disabled = wheel({ deltaX: 1 });
    svg.dispatchEvent(disabled);
    expect(disabled.defaultPrevented).toBe(false);
    expect(panBy).toHaveBeenCalledTimes(1);
  });

  it("keeps independent views and rejects buffered work when the canvas becomes disabled", () => {
    const other = new SvgStub();
    const otherPan = vi.fn();
    const otherZoom = vi.fn();
    const otherNav = attachNavigation(other as unknown as SVGSVGElement, {
      panBy: otherPan,
      zoomBy: otherZoom,
    });
    try {
      svg.dispatchEvent(wheel({ deltaY: 2 }));
      enabled = false;
      other.dispatchEvent(wheel({ deltaX: 3 }));
      vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
      expect(panBy).not.toHaveBeenCalled();
      expect(zoomBy).not.toHaveBeenCalled();
      expect(otherPan).toHaveBeenCalledExactlyOnceWith(-3, -0, anchor);
      expect(otherZoom).not.toHaveBeenCalled();
    } finally {
      otherNav.dispose();
    }
  });

  it.each(["blur", "pagehide", "visibilitychange"])(
    "cancels pending work on %s and disposes listeners",
    (type) => {
      svg.dispatchEvent(wheel({ deltaY: 3 }));
      const target = type === "visibilitychange" ? doc : win;
      target.dispatchEvent(new Event(type));
      vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
      expect(zoomBy).not.toHaveBeenCalled();
      navigation.dispose();
      const afterDispose = wheel({ deltaX: 1.5 });
      svg.dispatchEvent(afterDispose);
      expect(afterDispose.defaultPrevented).toBe(false);
      expect(panBy).not.toHaveBeenCalled();
    },
  );

  it("keeps a wheel sequence independent of pointer capture and cancellation", () => {
    svg.dispatchEvent(wheel({ deltaX: 2, deltaY: 3 }));
    svg.dispatchEvent(new Event("lostpointercapture"));
    svg.dispatchEvent(new Event("pointercancel"));
    svg.dispatchEvent(wheel({ deltaY: 100, wheelDeltaY: -120 }));
    expect(panBy.mock.calls).toEqual([
      [-2, -3, anchor],
      [-0, -100, anchor],
    ]);
    expect(zoomBy).not.toHaveBeenCalled();
  });

  it("prioritizes a direct WebKit pinch and discards duplicate compatible wheels", () => {
    const preceding = wheel({ deltaY: 8, ctrlKey: true });
    svg.dispatchEvent(preceding);
    expect(zoomBy).not.toHaveBeenCalled();
    const start = gesture("gesturestart", 1);
    svg.dispatchEvent(start);
    const duplicate = wheel({ deltaY: -10, ctrlKey: true });
    svg.dispatchEvent(duplicate);
    const change = gesture("gesturechange", 1.25);
    svg.dispatchEvent(change);
    svg.dispatchEvent(gesture("gestureend", 1.25));
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect([preceding, start, duplicate, change].every((event) => event.defaultPrevented)).toBe(true);
    expect(zoomBy).toHaveBeenCalledExactlyOnceWith(1.25, { x: 180, y: 170 });
  });

  it("discards a late compatible WebKit duplicate, without suppressing a later independent gesture", () => {
    svg.dispatchEvent(timed(gesture("gesturestart", 1), 0));
    svg.dispatchEvent(timed(gesture("gesturechange", 1.25), 5));
    svg.dispatchEvent(timed(gesture("gestureend", 1.25), 10));
    const late = timed(wheel({ deltaY: -8, ctrlKey: true }), 11);
    svg.dispatchEvent(late);
    expect(late.defaultPrevented).toBe(true);
    win.dispatchEvent(Object.assign(new Event("keydown"), { key: "Control" }));
    svg.dispatchEvent(timed(wheel({ deltaY: 100, ctrlKey: true, wheelDeltaY: -120 }), 12));
    win.dispatchEvent(Object.assign(new Event("keyup"), { key: "Control" }));
    svg.dispatchEvent(timed(wheel({ deltaY: 100, wheelDeltaY: -120 }), 13));
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(zoomBy.mock.calls).toEqual([
      [1.25, { x: 180, y: 170 }],
      [1.0015 ** -100, anchor],
      [1.0015 ** -100, anchor],
    ]);
    svg.dispatchEvent(timed(wheel({ deltaY: -3, ctrlKey: true }), 40));
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(zoomBy).toHaveBeenLastCalledWith(Math.exp(0.03), anchor);
    expect(zoomBy).toHaveBeenCalledTimes(4);
  });

  it("accepts a physical Control-wheel and ordinary mouse wheel during a direct pinch", () => {
    svg.dispatchEvent(gesture("gesturestart", 1));
    win.dispatchEvent(Object.assign(new Event("keydown"), { key: "Control" }));
    svg.dispatchEvent(wheel({ deltaY: 100, ctrlKey: true, wheelDeltaY: -120 }));
    win.dispatchEvent(Object.assign(new Event("keyup"), { key: "Control" }));
    svg.dispatchEvent(wheel({ deltaY: 100, wheelDeltaY: -120 }));
    svg.dispatchEvent(gesture("gesturechange", 1.2));
    expect(zoomBy.mock.calls).toEqual([
      [1.0015 ** -100, anchor],
      [1.0015 ** -100, anchor],
      [1.2, { x: 180, y: 170 }],
    ]);
  });

  it("uses the compatible wheel route when no direct WebKit gesture arrives", () => {
    const ev = wheel({ deltaY: 3.25, ctrlKey: true });
    svg.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    vi.advanceTimersByTime(WHEEL_CLASSIFY_MS);
    expect(zoomBy).toHaveBeenCalledExactlyOnceWith(Math.exp(-0.0325), anchor);
  });
});
