import type { ForegroundScreen } from "../contracts/homeWatcher";

const POLL_INTERVAL_MS = 500;
const REPORT_RETRY_MS = 5_000;

interface Dependencies {
  closed(): void;
  isHidden(): boolean;
  loadReader(ready: (read: () => ForegroundScreen | null) => void): () => void;
  now(): number;
  opened(): void;
  timers: Pick<Window, "clearTimeout" | "setTimeout">;
}

// Tizen 6.0 opens Samsung Home as a bar over the current screen. The app below still reports itself
// visible and the launcher below is never hidden, so neither shows that the bar opened or closed.
export const createSamsungBarMonitor = ({ closed, isHidden, loadReader, now, opened, timers }: Dependencies) => {
  let read: (() => ForegroundScreen | null) | undefined;
  let cancelLoad: (() => void) | undefined;
  let timer: number | undefined;
  let paused = false;
  // Seen since another screen last showed. Survives failed reads, so the pause can still end.
  let barOpen = false;
  let confirming = false;
  let reportedAt: number | null = null;
  let disposed = false;

  const needed = () => !disposed && (isHidden() || paused);
  const stopPolling = () => {
    if (timer !== undefined) {
      timers.clearTimeout(timer);
      timer = undefined;
    }
    barOpen = confirming = false;
    reportedAt = null;
  };
  const schedule = () => {
    timer = timers.setTimeout(poll, POLL_INTERVAL_MS);
  };
  function poll() {
    timer = undefined;
    if (!needed() || !read) {
      stopPolling();
      return;
    }
    const screen = read();
    if (screen === "samsungHome") {
      // Two reads in a row confirm the bar: it can pass by while another app opens.
      if (confirming && isHidden() && !paused && (reportedAt === null || now() - reportedAt >= REPORT_RETRY_MS)) {
        reportedAt = now();
        opened();
      }
      barOpen = confirming = true;
    } else {
      confirming = false;
    }
    if (screen && screen !== "samsungHome") {
      const returned = screen === "launcher" && barOpen && paused && !isHidden();
      barOpen = false;
      reportedAt = null;
      if (returned) {
        paused = false;
        closed();
      }
    }
    if (needed()) {
      schedule();
    }
  }
  const update = () => {
    if (!needed()) {
      stopPolling();
      return;
    }
    if (timer !== undefined) {
      return;
    }
    if (read) {
      schedule();
    } else if (!cancelLoad) {
      cancelLoad = loadReader((reader) => {
        read = reader;
        update();
      });
    }
  };
  return {
    update,
    // Paused while the user chose Samsung Home, Live TV or an input.
    setPaused(value: boolean) {
      paused = value;
      update();
    },
    dispose() {
      disposed = true;
      cancelLoad?.();
      stopPolling();
    },
  };
};
