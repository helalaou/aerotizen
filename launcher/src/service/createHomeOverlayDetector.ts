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
  let samples: Sample[] = [];
  let risingAt: number | null = null;
  let toneAt: number | null = null;

  const reset = () => {
    samples = [];
    risingAt = null;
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
        if (!bar || !isFinite(tone)) {
          reset();
          return "unavailable";
        }
        // Some TVs list the keyboard only while it holds graphics memory. No row means it is not shown.
        if (keyboard && Number(keyboard[1]) >= KEYBOARD_ACTIVE_KIB) {
          reset();
          return "ready";
        }
        const current = { at: now, bar: Number(bar[1]), tone };
        const last = samples[samples.length - 1];
        if (!last || now < last.at || now - last.at > SIGNAL_WINDOW_MS) {
          reset();
          samples.push(current);
          return "ready";
        }
        if (current.tone !== last.tone) {
          toneAt = now;
        }
        // The bar can grow over several samples, so compare with the lowest recent value.
        samples = samples.filter((sample) => now - sample.at <= SIGNAL_WINDOW_MS);
        const lowest = samples.reduce((low, sample) => Math.min(low, sample.bar), Infinity);
        samples.push(current);
        if (current.bar >= lowest + OVERLAY_GROWTH_KIB) {
          risingAt = now;
        } else if (risingAt !== null && now - risingAt > SIGNAL_WINDOW_MS) {
          risingAt = null;
        }
        if (risingAt !== null && toneAt !== null && now - toneAt <= SIGNAL_WINDOW_MS) {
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
