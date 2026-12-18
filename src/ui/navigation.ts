import type { Point } from "@/core/types";

// Keep the editor's existing line, page and mouse-zoom steps. Chromium's
// compatible pinch wheel expresses logarithmic scale changes in CSS pixels.
const LINE_PX = 16;
const PAGE_PX = 400;
const MOUSE_ZOOM = 1.0015;
const PINCH_SENSITIVITY = 0.01;
export const WHEEL_IDLE_MS = 150;
export const WHEEL_CLASSIFY_MS = 24;
const SMALL_SCROLL_PX = 40;
const TICK_SCROLL_PX = 60;
// In the observed macOS Chromium trackpad trace, the legacy values of small
// pixel deltas were about three times the motion, with the opposite sign.
// This is an engine behavior clue, not a physical device identifier.
const FINE_SCROLL_RATIO_MIN = 2.5;
const FINE_SCROLL_RATIO_MAX = 3.5;
const WEBKIT_DUPLICATE_MS = 24;

export interface WheelSample {
  dx: number;
  dy: number;
  mode: number;
  time: number;
  anchor: Point;
  legacyX?: number;
  legacyY?: number;
  ctrl?: boolean;
  physicalControl?: boolean;
  // Supply these only when the platform actually confirms them. A DOM wheel
  // event carries no reliable physical device identity or gesture phase.
  source?: "mouse" | "trackpad";
  streamId?: string;
  phase?: "begin" | "update" | "momentum" | "end" | "cancel";
  behavior?: "continuous" | "discrete";
  gesture?: "pinch" | "scroll";
  scale?: number;
}

type LegacyWheelEvent = Pick<
  WheelEvent,
  "deltaMode" | "deltaX" | "deltaY" | "timeStamp" | "clientX" | "clientY" | "ctrlKey"
> & {
  wheelDeltaX?: number;
  wheelDeltaY?: number;
};

/** Read deltaMode first: some engines adapt subsequent deltas for old clients. */
export function normalizeWheel(ev: LegacyWheelEvent, physicalControl = false): WheelSample {
  const mode = ev.deltaMode;
  const unit = mode === 1 ? LINE_PX : mode === 2 ? PAGE_PX : 1;
  return {
    dx: ev.deltaX * unit,
    dy: ev.deltaY * unit,
    mode,
    time: ev.timeStamp,
    anchor: { x: ev.clientX, y: ev.clientY },
    legacyX: ev.wheelDeltaX,
    legacyY: ev.wheelDeltaY,
    ctrl: ev.ctrlKey,
    physicalControl,
  };
}

type Operation =
  { kind: "pan"; dx: number; dy: number; anchor: Point } | { kind: "zoom"; factor: number; anchor: Point };

type Decision = {
  kind: "pan" | "zoom";
  evidence: "gesture" | "source" | "engine" | "heuristic" | "fallback";
  pinch?: boolean;
};

interface Stream {
  samples: WheelSample[];
  time: number;
  decision?: Decision;
  pending?: ReturnType<typeof setTimeout>;
  phase?: WheelSample["phase"];
  source?: WheelSample["source"];
  suppressed?: boolean;
}

function hasWheelSteps(sample: WheelSample): boolean {
  const steps = [sample.legacyX, sample.legacyY].filter(
    (value): value is number => value !== undefined && value !== 0,
  );
  return steps.length > 0 && steps.every((value) => Number.isInteger(value / 120));
}

function isDiscrete(sample: WheelSample): boolean {
  // A legacy tick can occur even during precise motion. Combine the raw unit,
  // vertical axis, magnitude and tick-to-pixel ratio before deciding early.
  if (sample.dx || !sample.dy) return false;
  if (sample.mode === 1 || sample.mode === 2) {
    return Number.isInteger(sample.dy / (sample.mode === 1 ? LINE_PX : PAGE_PX));
  }
  const ratio = Math.abs((sample.legacyY ?? 0) / sample.dy);
  return (
    Number.isInteger(sample.dy) &&
    Math.abs(sample.dy) >= TICK_SCROLL_PX &&
    hasWheelSteps(sample) &&
    ratio >= 0.75 &&
    ratio <= 2
  );
}

function hasFraction(sample: WheelSample): boolean {
  return !Number.isInteger(sample.dx) || !Number.isInteger(sample.dy);
}

function hasUntickedDelta(sample: WheelSample): boolean {
  return Boolean(sample.legacyX || sample.legacyY) && !hasWheelSteps(sample);
}

function finePixelScroll(sample: WheelSample): boolean {
  if (sample.mode !== 0 || Math.hypot(sample.dx, sample.dy) >= SMALL_SCROLL_PX || !hasUntickedDelta(sample)) {
    return false;
  }
  const matches = (delta: number, legacy = 0): boolean => {
    if (!delta) return legacy === 0;
    const ratio = -legacy / delta;
    return ratio >= FINE_SCROLL_RATIO_MIN && ratio <= FINE_SCROLL_RATIO_MAX;
  };
  return matches(sample.dx, sample.legacyX) && matches(sample.dy, sample.legacyY);
}

function horizontal(sample: WheelSample): boolean {
  return Math.abs(sample.dx) >= Math.abs(sample.dy) && sample.dx !== 0;
}

function classify(samples: WheelSample[]): Decision | undefined {
  const sample = samples[samples.length - 1]!;
  if (sample.gesture === "pinch") return { kind: "zoom", evidence: "gesture", pinch: true };
  if (sample.gesture === "scroll") return { kind: "pan", evidence: "gesture" };
  if (sample.ctrl) {
    // Control-wheel expresses a zoom intent. A held key or discrete wheel
    // evidence keeps the ordinary wheel sensitivity; lock it for the gesture.
    const pinch = !sample.physicalControl && sample.source !== "mouse" && !isDiscrete(sample);
    return { kind: "zoom", evidence: "gesture", pinch };
  }
  if (sample.source) return { kind: sample.source === "mouse" ? "zoom" : "pan", evidence: "source" };
  if (sample.behavior) {
    return { kind: sample.behavior === "continuous" ? "pan" : "zoom", evidence: "engine" };
  }
  // The actual Chromium trackpad trace begins with small, unticked deltas
  // matching this signed ratio. Apply that evidence immediately; scheduling
  // delays can otherwise commit the ambiguous zoom before the next sample.
  if (finePixelScroll(sample)) return { kind: "pan", evidence: "heuristic" };
  // A clearly horizontal intent is useful even if the device is ambiguous.
  if (horizontal(sample)) return { kind: "pan", evidence: "fallback" };
  if (samples.every(isDiscrete)) return { kind: "zoom", evidence: "heuristic" };
  if (sample.mode === 0 && sample.dx && sample.dy && !hasWheelSteps(sample)) {
    // Mixed axes with pixel units and either fractional or non-tick values
    // are a strong sign of a continuous two-dimensional gesture.
    if (
      hasFraction(sample) ||
      hasUntickedDelta(sample) ||
      Math.hypot(sample.dx, sample.dy) < SMALL_SCROLL_PX
    ) {
      return { kind: "pan", evidence: "heuristic" };
    }
  }
  if (samples.length < 2 || samples.some((entry) => entry.mode !== 0)) return undefined;
  // A small vertical delta alone is ambiguous. Look at a short sequence for
  // non-step values, its cadence and changes in magnitude before deciding.
  const quick = sample.time - samples[0]!.time <= WHEEL_CLASSIFY_MS;
  const variable = samples.some(({ dx, dy }) => dx !== sample.dx || dy !== sample.dy);
  const small = samples.every(({ dx, dy }) => Math.hypot(dx, dy) < SMALL_SCROLL_PX);
  const fine = samples.some((entry) => hasFraction(entry) || hasUntickedDelta(entry));
  const ticked = samples.every(hasWheelSteps);
  if (quick && !ticked && ((small && (variable || fine)) || (fine && variable))) {
    return { kind: "pan", evidence: "heuristic" };
  }
  return undefined;
}

function fallback(samples: WheelSample[]): Decision {
  const dx = samples.reduce((sum, sample) => sum + Math.abs(sample.dx), 0);
  const dy = samples.reduce((sum, sample) => sum + Math.abs(sample.dy), 0);
  return { kind: dx >= dy ? "pan" : "zoom", evidence: "fallback" };
}

let debug = false;

export function setNavigationDebug(enabled: boolean): void {
  debug = enabled;
}

/** One short-lived classifier per identifiable stream, never per installed device. */
export class NavigationRouter {
  private streams = new Map<string, Stream>();

  constructor(private apply: (operation: Operation) => void) {}

  private key(sample: WheelSample): string {
    // An explicit ID already identifies the stream even when the recognized
    // gesture or device is only described on its begin event.
    if (sample.streamId !== undefined) return `id:${sample.streamId}`;
    const stream = sample.source ?? "dom";
    const type =
      sample.gesture === "pinch"
        ? "pinch"
        : sample.ctrl && sample.gesture !== "scroll"
          ? sample.physicalControl
            ? "ctrl-wheel"
            : "pinch"
          : "wheel";
    return `${type}:${stream}`;
  }

  private remove(key: string, stream: Stream): void {
    clearTimeout(stream.pending);
    this.streams.delete(key);
  }

  reset(): void {
    for (const [key, stream] of this.streams) this.remove(key, stream);
  }

  private dispatch(sample: WheelSample, decision: Decision): void {
    if (debug) {
      // Explicitly enabled diagnostics stay local and contain only input characteristics.
      // eslint-disable-next-line no-console
      console.debug("[navigation]", {
        action: decision.kind,
        evidence: decision.evidence,
        confidence:
          decision.evidence === "fallback"
            ? "ambiguous"
            : decision.evidence === "heuristic"
              ? "inferred"
              : "direct",
        source: sample.source ?? "unknown",
        behavior: sample.behavior,
        phase: sample.phase,
        time: sample.time,
        ctrl: sample.ctrl,
        physicalControl: sample.physicalControl,
        pinch: decision.pinch,
        mode: sample.mode,
        dx: sample.dx,
        dy: sample.dy,
        legacyX: sample.legacyX,
        legacyY: sample.legacyY,
      });
    }
    if (decision.kind === "pan") {
      this.apply({ kind: "pan", dx: -sample.dx, dy: -sample.dy, anchor: sample.anchor });
    } else {
      const dy = sample.dy || sample.dx;
      const factor = decision.pinch ? Math.exp(-dy * PINCH_SENSITIVITY) : Math.pow(MOUSE_ZOOM, -dy);
      this.apply({
        kind: "zoom",
        factor: sample.scale ?? Math.min(5, Math.max(0.2, factor)),
        anchor: sample.anchor,
      });
    }
  }

  private commit(stream: Stream, decision: Decision): void {
    clearTimeout(stream.pending);
    stream.pending = undefined;
    stream.decision = decision;
    const samples = stream.samples;
    stream.samples = [];
    for (const sample of samples) this.dispatch(sample, decision);
  }

  /** True when a movement is accepted (including a briefly buffered sample). */
  push(sample: WheelSample): boolean {
    if (![sample.dx, sample.dy, sample.time, sample.anchor.x, sample.anchor.y].every(Number.isFinite)) {
      return false;
    }
    if (sample.scale !== undefined && (!Number.isFinite(sample.scale) || sample.scale <= 0)) return false;
    const key = this.key(sample);
    for (const [id, stream] of this.streams) {
      // The timeout is only a substitute for missing platform phases.
      // A phased stream remains active through pauses until end or cancel.
      if (!stream.phase && !(id === key && sample.phase) && sample.time - stream.time > WHEEL_IDLE_MS) {
        if (stream.samples.length) this.commit(stream, fallback(stream.samples));
        this.remove(id, stream);
      }
    }
    let stream = this.streams.get(key);
    if (stream && (sample.phase === "begin" || sample.phase === "cancel")) {
      this.remove(key, stream);
      stream = undefined;
    }
    if (sample.phase === "cancel") return false;
    const moves = Boolean(sample.dx || sample.dy || (sample.scale !== undefined && sample.scale !== 1));
    if (!stream && !moves && sample.phase !== "begin") return false;
    if (!stream) {
      stream = { samples: [], time: sample.time };
      this.streams.set(key, stream);
    }
    stream.time = sample.time;
    stream.phase = sample.phase ?? stream.phase;
    stream.source ??= sample.source;
    if (!moves && sample.phase === "begin") {
      // A zero-delta begin can still carry a confirmed gesture/source.
      stream.decision = classify([sample]);
    }
    if (stream.source === "mouse" && moves) {
      // Stop an identifiable inertial pan while a new mouse zoom takes over.
      // A fresh explicit begin restores the trackpad stream independently.
      for (const [id, other] of this.streams) {
        if (id !== key && other.phase === "momentum" && other.decision?.kind === "pan") {
          other.suppressed = true;
        }
      }
    }
    if (moves && !stream.suppressed) {
      const current = { ...sample, source: stream.source, phase: stream.phase };
      const firstPending = stream.samples[0];
      if (firstPending && sample.time - firstPending.time > WHEEL_CLASSIFY_MS) {
        this.commit(stream, fallback(stream.samples));
      }
      if (stream.decision) this.dispatch(current, stream.decision);
      else {
        stream.samples.push(current);
        const decision = classify(stream.samples);
        if (decision) this.commit(stream, decision);
        else if (stream.pending === undefined) {
          const pending = stream;
          stream.pending = setTimeout(
            () => this.commit(pending, fallback(pending.samples)),
            WHEEL_CLASSIFY_MS,
          );
        }
      }
    }
    if (sample.phase === "end") {
      if (stream.samples.length) this.commit(stream, fallback(stream.samples));
      this.remove(key, stream);
    }
    return moves;
  }
}

interface NavigationOptions {
  panBy: (dx: number, dy: number, anchor: Point) => void;
  zoomBy: (factor: number, anchor: Point) => void;
  enabled?: () => boolean;
}

interface WebKitGestureEvent extends Event {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

/** Attach only to the SVG, leaving the rest of the UI's wheel scrolling alone. */
export function attachNavigation(
  svg: SVGSVGElement,
  options: NavigationOptions,
): { reset: () => void; dispose: () => void } {
  const enabled = () => options.enabled?.() ?? true;
  const router = new NavigationRouter((op) => {
    // A buffered operation must not reach a newly hidden/disabled canvas.
    if (!enabled()) return;
    if (op.kind === "pan") options.panBy(op.dx, op.dy, op.anchor);
    else options.zoomBy(op.factor, op.anchor);
  });
  let controlDown = false;
  let gestureScale: number | undefined;
  let gestureEnded = -Infinity;
  // WebKit can deliver a direct pinch gesture. Hold its potentially duplicate
  // compatible wheel briefly so the direct gesture is the single authority.
  const directGestureAvailable = "GestureEvent" in window;
  let heldPinch: WheelSample[] = [];
  let heldTimer: ReturnType<typeof setTimeout> | undefined;

  const discardHeld = () => {
    clearTimeout(heldTimer);
    heldTimer = undefined;
    heldPinch = [];
  };
  const reset = () => {
    router.reset();
    discardHeld();
    gestureScale = undefined;
    gestureEnded = -Infinity;
    controlDown = false;
  };
  const keyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Control") controlDown = true;
  };
  const keyUp = (ev: KeyboardEvent) => {
    if (ev.key === "Control") controlDown = false;
  };
  const wheel = (ev: WheelEvent) => {
    if (!enabled()) {
      reset();
      return;
    }
    if (!ev.ctrlKey) controlDown = false;
    const sample = normalizeWheel(ev, controlDown);
    if (!sample.dx && !sample.dy) return;
    if (sample.ctrl && !sample.physicalControl) {
      if (gestureScale !== undefined || ev.timeStamp <= gestureEnded + WEBKIT_DUPLICATE_MS) {
        ev.preventDefault();
        return;
      }
      if (directGestureAvailable) {
        if (![sample.dx, sample.dy, sample.time, sample.anchor.x, sample.anchor.y].every(Number.isFinite))
          return;
        ev.preventDefault();
        heldPinch.push(sample);
        if (heldTimer === undefined) {
          heldTimer = setTimeout(() => {
            const samples = heldPinch;
            discardHeld();
            if (enabled()) for (const held of samples) router.push(held);
          }, WHEEL_CLASSIFY_MS);
        }
        return;
      }
    }
    if (router.push(sample)) ev.preventDefault();
  };
  const gestureAnchor = (ev: WebKitGestureEvent): Point => {
    const rect = svg.getBoundingClientRect();
    return {
      x:
        typeof ev.clientX === "number" && Number.isFinite(ev.clientX)
          ? ev.clientX
          : rect.left + rect.width / 2,
      y:
        typeof ev.clientY === "number" && Number.isFinite(ev.clientY)
          ? ev.clientY
          : rect.top + rect.height / 2,
    };
  };
  const directPinch = (ev: WebKitGestureEvent, phase: WheelSample["phase"], scale = 1) =>
    router.push({
      dx: 0,
      dy: 0,
      mode: 0,
      time: ev.timeStamp,
      anchor: gestureAnchor(ev),
      streamId: "webkit-gesture",
      gesture: "pinch",
      phase,
      scale,
    });
  const gestureStart = (event: Event) => {
    if (!enabled()) return;
    const ev = event as WebKitGestureEvent;
    discardHeld();
    gestureScale = ev.scale && Number.isFinite(ev.scale) && ev.scale > 0 ? ev.scale : 1;
    directPinch(ev, "begin");
    ev.preventDefault();
  };
  const gestureChange = (event: Event) => {
    if (!enabled() || gestureScale === undefined) return;
    const ev = event as WebKitGestureEvent;
    if (typeof ev.scale !== "number" || !Number.isFinite(ev.scale) || ev.scale <= 0) return;
    const factor = ev.scale / gestureScale;
    gestureScale = ev.scale;
    ev.preventDefault();
    directPinch(ev, "update", factor);
  };
  const gestureEnd = (ev: Event) => {
    if (gestureScale === undefined) return;
    if (!enabled()) {
      reset();
      return;
    }
    gestureChange(ev);
    directPinch(ev, "end");
    gestureScale = undefined;
    gestureEnded = ev.timeStamp;
    ev.preventDefault();
  };

  svg.addEventListener("wheel", wheel, { passive: false });
  svg.addEventListener("gesturestart", gestureStart, { passive: false });
  svg.addEventListener("gesturechange", gestureChange, { passive: false });
  svg.addEventListener("gestureend", gestureEnd, { passive: false });
  // Pointer capture belongs to the canvas's separate mouse/touch interaction.
  // Releasing a pointer must not reset a concurrent wheel or trackpad stream.
  window.addEventListener("blur", reset);
  window.addEventListener("pagehide", reset);
  window.addEventListener("keydown", keyDown, true);
  window.addEventListener("keyup", keyUp, true);
  document.addEventListener("visibilitychange", reset);

  const dispose = () => {
    reset();
    svg.removeEventListener("wheel", wheel);
    svg.removeEventListener("gesturestart", gestureStart);
    svg.removeEventListener("gesturechange", gestureChange);
    svg.removeEventListener("gestureend", gestureEnd);
    window.removeEventListener("blur", reset);
    window.removeEventListener("pagehide", reset);
    window.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("keyup", keyUp, true);
    document.removeEventListener("visibilitychange", reset);
  };
  return { reset, dispose };
}
