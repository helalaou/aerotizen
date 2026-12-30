import type * as fs from "fs";

const KEY_TONE_PIPE = "/tmp/keytone";
const GPU_MEMORY_PATH = "/sys/kernel/debug/mali0/gpu_memory";
// Values observed on a TU7103. Require both signals and an idle keyboard.
const KEYBOARD_ACTIVE_KIB = 5400;
const OVERLAY_GROWTH_KIB = 200;
const SIGNAL_WINDOW_MS = 1500;

interface Sample {
  readonly at: number;
  readonly bar: number;
  readonly tone: number;
}

type OverlaySignal = "unavailable" | "ready" | "home";

export const createHomeOverlayDetector = (files: () => Pick<typeof fs, "readFileSync" | "statSync">) => {
  let previous: Sample | null = null;
  let risingBar: { readonly at: number; readonly minimum: number } | null = null;
  let toneAt: number | null = null;

  const reset = () => {
    previous = null;
    risingBar = null;
    toneAt = null;
  };

  return {
    reset,
    sample(now: number): OverlaySignal {
      try {
        const io = files();
        // Opening this pipe for reading can block the service. Only inspect its timestamp.
        const tone = io.statSync(KEY_TONE_PIPE).mtime.getTime();
        const memory = io.readFileSync(GPU_MEMORY_PATH, "utf8");
        const keyboard = /(?:^|\n)\s*ise-\S+\s+\d+\s+(\d+)/.exec(memory);
        const bar = /(?:^|\n)\s*\S*csfs\s+\d+\s+(\d+)/.exec(memory);
        if (!keyboard || !bar || !isFinite(tone)) {
          reset();
          return "unavailable";
        }
        if (Number(keyboard[1]) >= KEYBOARD_ACTIVE_KIB) {
          reset();
          return "ready";
        }
        const current = { at: now, bar: Number(bar[1]), tone };
        const last = previous;
        if (!last || now < last.at || now - last.at > SIGNAL_WINDOW_MS) {
          reset();
          previous = current;
          return "ready";
        }
        previous = current;
        if (current.tone !== last.tone) {
          toneAt = now;
        }
        const minimum = last.bar + OVERLAY_GROWTH_KIB;
        if (current.bar >= minimum) {
          risingBar = { at: now, minimum };
        }
        if (risingBar && (now - risingBar.at > SIGNAL_WINDOW_MS || current.bar < risingBar.minimum)) {
          risingBar = null;
        }
        if (risingBar && toneAt !== null && now - toneAt <= SIGNAL_WINDOW_MS) {
          reset();
          return "home";
        }
        return "ready";
      } catch {
        reset();
        return "unavailable";
      }
    },
  };
};
