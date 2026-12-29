import type { ConnectionTest, ConnectionTestPlatform, ConnectionTestSnapshot } from "../contracts/status";
import { createStore } from "../shared/state/createStore";

// Public LibreSpeed servers (https://librespeed.org), run by different hosts so one outage does not look like a lost connection.
const SERVERS = [
  "https://nyc.speedtest.clouvider.net/backend/",
  "https://la.speedtest.clouvider.net/backend/",
  "https://lon.speedtest.clouvider.net/backend/",
  "https://chispeed.sharktech.net/backend/",
  "https://amsspeed.sharktech.net/backend/",
  "https://mispeed.rackgenius.com/backend/",
  "https://speedtest.cesnet.cz/backend/",
  "https://speedtest.kamilszczepanski.com/",
] as const;
const BYTES_PER_MEBIBYTE = 1_048_576;
// Small pieces keep a long download out of the TV's memory.
const CHUNK_MEBIBYTES = 4;
const CHUNK_BYTES = CHUNK_MEBIBYTES * BYTES_PER_MEBIBYTE;
// One connection to a faraway server cannot fill a fast line.
const PARALLEL_DOWNLOADS = 4;
const SERVER_TIMEOUT_MS = 8_000;
const MEASURE_MS = 5_000;
// The first second is slower than the line, because connections start slowly.
const WARM_UP_MS = 1_000;
const REFRESH_MS = 500;
// The servers are donated, so a fast line stops early.
const MAX_BYTES = 60 * BYTES_PER_MEBIBYTE;
const BITS_PER_BYTE = 8;
const BITS_PER_MEGABIT = 1_000_000;
const MS_PER_SECOND = 1_000;

const CHECKING: ConnectionTestSnapshot = Object.freeze({ internet: "checking", measuring: false, speedMbps: null });

interface Sample {
  readonly at: number;
  readonly bytes: number;
}

const megabitsPerSecond = (from: Sample, to: Sample) =>
  to.at > from.at
    ? ((to.bytes - from.bytes) * BITS_PER_BYTE * MS_PER_SECOND) / BITS_PER_MEGABIT / (to.at - from.at)
    : 0;

export const createConnectionTest = ({
  platform,
  now,
  timers,
}: {
  platform: ConnectionTestPlatform;
  now(): number;
  timers: Pick<Window, "setInterval" | "clearInterval">;
}): ConnectionTest => {
  const store = createStore(CHECKING);
  let run = 0;
  let interval: number | undefined;
  let cancels: (() => void)[] = [];

  const release = () => {
    run++;
    if (interval !== undefined) {
      timers.clearInterval(interval);
    }
    interval = undefined;
    const pending = cancels;
    cancels = [];
    pending.forEach((cancel) => cancel());
  };

  const measure = (server: string) => {
    release();
    const current = run;
    const start: Sample = { at: now(), bytes: 0 };
    let baseline = start;
    let bytes = 0;
    let downloads = PARALLEL_DOWNLOADS;
    store.set({ internet: "online", measuring: true, speedMbps: null });

    const publish = (measuring: boolean) =>
      store.set({
        internet: "online",
        measuring,
        speedMbps: bytes > 0 ? megabitsPerSecond(baseline, { at: now(), bytes }) : null,
      });
    const finish = () => {
      release();
      publish(false);
    };
    const giveUp = () => {
      release();
      store.set({ internet: "online", measuring: false, speedMbps: null });
    };
    const download = (index: number) => {
      let loaded = 0;
      const cancel = platform.request({
        url: `${server}garbage.php?cors=true&ckSize=${CHUNK_MEBIBYTES}&r=${Math.random()}`,
        timeoutMs: MEASURE_MS * 2,
        progress(total) {
          if (current === run) {
            bytes += total - loaded;
            loaded = total;
          }
        },
        done(succeeded) {
          if (current !== run) {
            return;
          }
          if (succeeded && loaded >= CHUNK_BYTES) {
            download(index);
            return;
          }
          downloads--;
          if (downloads === 0) {
            giveUp();
          }
        },
      });
      if (current === run) {
        cancels[index] = cancel;
      }
    };
    interval = timers.setInterval(() => {
      const elapsed = now() - start.at;
      if (elapsed >= MEASURE_MS || bytes >= MAX_BYTES) {
        finish();
        return;
      }
      if (elapsed >= WARM_UP_MS && baseline === start) {
        baseline = { at: now(), bytes };
        return;
      }
      publish(true);
    }, REFRESH_MS);
    for (let index = 0; index < PARALLEL_DOWNLOADS && current === run; index++) {
      download(index);
    }
  };

  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    // Every server is asked at once: the first answer proves the internet works, and comes from a nearby server.
    start() {
      release();
      const current = run;
      let waiting = SERVERS.length;
      store.set(CHECKING);
      for (const server of SERVERS) {
        const cancel = platform.request({
          url: `${server}empty.php?cors=true&r=${Math.random()}`,
          timeoutMs: SERVER_TIMEOUT_MS,
          done(succeeded) {
            if (current !== run) {
              return;
            }
            if (succeeded) {
              measure(server);
              return;
            }
            waiting--;
            if (waiting === 0) {
              store.set({ internet: "offline", measuring: false, speedMbps: null });
            }
          },
        });
        if (current !== run) {
          return;
        }
        cancels.push(cancel);
      }
    },
    stop: release,
  };
};
