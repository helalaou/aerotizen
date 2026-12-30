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
const SERVER_TIMEOUT_MS = 8_000;
// One connection to a faraway server cannot fill a fast line.
const PARALLEL_TRANSFERS = 4;
// The first second is slower than the line, because connections start slowly.
const WARM_UP_MS = 1_000;
const REFRESH_MS = 500;
// Small pieces keep a long transfer out of the TV's memory. The servers are donated, so a fast line stops early.
const DOWNLOAD_PIECE_MEBIBYTES = 4;
const DOWNLOAD = {
  speed: "downloadMbps",
  page: `garbage.php?cors=true&ckSize=${DOWNLOAD_PIECE_MEBIBYTES}`,
  pieceBytes: DOWNLOAD_PIECE_MEBIBYTES * BYTES_PER_MEBIBYTE,
  durationMs: 5_000,
  maxBytes: 60 * BYTES_PER_MEBIBYTE,
} as const;
const UPLOAD = {
  speed: "uploadMbps",
  page: "empty.php?cors=true",
  pieceBytes: BYTES_PER_MEBIBYTE,
  durationMs: 4_000,
  maxBytes: 30 * BYTES_PER_MEBIBYTE,
} as const;
const BITS_PER_BYTE = 8;
const BITS_PER_MEGABIT = 1_000_000;
const MS_PER_SECOND = 1_000;

const CHECKING: ConnectionTestSnapshot = Object.freeze({
  downloadMbps: null,
  internet: "checking",
  measuring: null,
  uploadMbps: null,
});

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

  const readTvInternet = () => {
    const connected = platform.readInternet();
    if (connected === null) {
      return "unknown";
    }
    return connected ? "online" : "offline";
  };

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

  const measure = (
    server: string,
    { speed, page, pieceBytes, durationMs, maxBytes }: typeof DOWNLOAD | typeof UPLOAD,
    body: ArrayBuffer | undefined,
    next: () => void,
  ) => {
    release();
    const current = run;
    const start: Sample = { at: now(), bytes: 0 };
    let baseline = start;
    let bytes = 0;
    let transfers = PARALLEL_TRANSFERS;
    const publish = (megabits: number | null) => store.set({ ...store.getSnapshot(), [speed]: megabits });
    const finish = (megabits: number | null) => {
      release();
      publish(megabits);
      next();
    };
    const currentSpeed = () => (bytes > 0 ? megabitsPerSecond(baseline, { at: now(), bytes }) : null);
    const transfer = (index: number) => {
      let moved = 0;
      const cancel = platform.request({
        body,
        url: `${server}${page}&r=${Math.random()}`,
        timeoutMs: durationMs * 2,
        progress(total) {
          if (current === run) {
            bytes += total - moved;
            moved = total;
          }
        },
        done(succeeded) {
          if (current !== run) {
            return;
          }
          if (succeeded && moved >= pieceBytes) {
            transfer(index);
            return;
          }
          transfers--;
          if (transfers === 0) {
            finish(null);
          }
        },
      });
      if (current === run) {
        cancels[index] = cancel;
      }
    };
    interval = timers.setInterval(() => {
      const elapsed = now() - start.at;
      if (elapsed >= durationMs || bytes >= maxBytes) {
        finish(currentSpeed());
        return;
      }
      if (elapsed >= WARM_UP_MS && baseline === start) {
        baseline = { at: now(), bytes };
        return;
      }
      publish(currentSpeed());
    }, REFRESH_MS);
    for (let index = 0; index < PARALLEL_TRANSFERS && current === run; index++) {
      transfer(index);
    }
  };

  const measureUpload = (server: string) => {
    store.set({ ...store.getSnapshot(), measuring: "upload" });
    measure(server, UPLOAD, new ArrayBuffer(UPLOAD.pieceBytes), () =>
      store.set({ ...store.getSnapshot(), measuring: null }),
    );
  };

  const measureDownload = (server: string) => {
    store.set({ ...CHECKING, internet: "online", measuring: "download" });
    measure(server, DOWNLOAD, undefined, () => measureUpload(server));
  };

  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    readTv() {
      release();
      store.set({ ...CHECKING, internet: readTvInternet() });
    },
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
              measureDownload(server);
              return;
            }
            waiting--;
            if (waiting === 0) {
              store.set({ ...CHECKING, internet: readTvInternet(), serversUnavailable: true });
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
