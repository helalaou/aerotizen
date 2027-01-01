import * as fs from "fs";
import * as http from "http";

import releaseKey from "../../../tools/launcher-release-public-key.pem?raw";
import { LAUNCHER_RECORD, SERVICE_UPDATE_PATH } from "../shared/serviceUpdate";
import type { StoredLauncher } from "../shared/storedLauncher";
import { readStoredLauncher } from "../shared/storedLauncher";
import { isVersion } from "../shared/versions";

import * as installed from "./index";
import openHomeStore from "./openHomeStore";
import { LAUNCHER_APP_ID, LOOPBACK_HOST, WATCHER_PORT } from "./protocol";
import { verifyService } from "./verifyService";

type Stores = Parameters<Parameters<typeof openHomeStore>[1]>;
type Running = ReturnType<typeof installed.startHosted>;
declare const tizen: NonNullable<Parameters<typeof openHomeStore>[0]> & {
  application: { getAppInfo(id: string): { installDate: Date; version: string } };
};

const UNAVAILABLE = 503;
const OK = 200;
const STORE_TIMEOUT_MS = 5000;
const START_CHECK_MS = 1000;
let server: http.Server | undefined;
let stop: (() => void) | undefined;

const loadUpdate = (root: string, stored: StoredLauncher) => {
  const info = tizen.application.getAppInfo(LAUNCHER_APP_ID);
  if (Number(info.installDate) !== stored.installedAt || !isVersion(info.version)) {
    throw new Error("The installed launcher has changed");
  }
  const folder = root + "/launcher/" + stored.version + "/";
  verifyService(folder, stored.version, info.version, releaseKey);
  // A crash during module evaluation must not loop at the next boot.
  const marker = folder + "service-starting";
  fs.writeFileSync(marker, stored.version, { flag: "wx" });
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Only load the verified versioned module.
  const watcher = require(folder + "service/index.js") as typeof installed;
  if (typeof watcher.startHosted !== "function" || typeof watcher.onExit !== "function") {
    throw new Error("Missing service entry");
  }
  return { watcher, confirm: () => fs.unlinkSync(marker) };
};

const createHost = (stores: Stores) => {
  const [, , open, root] = stores;
  const record = open?.(LAUNCHER_RECORD);
  const read = () => record && readStoredLauncher({ getItem: () => record.getValue("") });
  let active: Running | undefined;
  let current = installed;
  let version: string | null = null;
  let checking: ReturnType<typeof setTimeout> | undefined;
  let cancelStart: (() => void) | undefined;
  let waiting: ((ok: boolean) => void) | undefined;

  // Only the private record selects code. The HTTP caller cannot supply a version or a path.
  const sync = (done: (ok: boolean) => void) => {
    if (checking) {
      if (waiting) {
        done(false);
      } else {
        waiting = done;
      }
      return;
    }
    const saved = read();
    // A concurrent record write can leave a short read. Never drop a running update for that.
    if (active && !saved) {
      done(false);
      return;
    }
    const stored = saved?.service && !saved.failed ? saved : null;
    const target = stored?.version ?? null;
    if (active && version === target) {
      done(true);
      return;
    }
    const previous = current;
    const session = active?.snapshot();
    const reject = () => {
      // During a live install the UI still owns the previous record. At boot only the
      // installed pair is guaranteed to be present.
      if (!session && stored && record) {
        try {
          record.setValue("", JSON.stringify({ ...stored, failed: true }));
        } catch {
          /* An interrupted start still leaves its marker. */
        }
      }
      if (!active) {
        active = previous.startHosted(stores, session);
      }
      done(false);
    };
    try {
      if (stored && !root) {
        throw new Error("Private storage unavailable");
      }
      const update = stored && root ? loadUpdate(root, stored) : null;
      const next = update?.watcher ?? installed;
      active?.stop();
      active = undefined;
      const rollback = () => {
        const latest = active?.snapshot() ?? session;
        next.onExit();
        active = previous.startHosted(stores, latest);
        reject();
      };
      try {
        active = next.startHosted(stores, session);
      } catch {
        rollback();
        return;
      }
      if (!update) {
        current = installed;
        version = null;
        done(true);
        return;
      }
      // Continue serving requests while checking that the new Watcher actually runs.
      const complete = (failed: boolean) => {
        if (!checking) {
          return;
        }
        clearTimeout(checking);
        checking = undefined;
        cancelStart = undefined;
        const queued = waiting;
        waiting = undefined;
        try {
          if (failed || !active?.ready()) {
            throw new Error("Watcher did not start");
          }
          update.confirm();
        } catch {
          rollback();
          queued?.(false);
          return;
        }
        version = target;
        current = next;
        done(true);
        queued?.(true);
      };
      cancelStart = () => complete(true);
      checking = setTimeout(() => complete(false), START_CHECK_MS);
    } catch {
      reject();
    }
  };
  sync(() => {});
  return {
    handle(req: http.IncomingMessage, res: http.ServerResponse) {
      if (req.url === SERVICE_UPDATE_PATH && req.method === "POST") {
        sync((ok) => {
          res.writeHead(ok ? OK : UNAVAILABLE, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ version }));
        });
        return;
      }
      try {
        active?.handleRequest(req, res);
      } catch (error) {
        if (!cancelStart) {
          throw error;
        }
        // Do not replay a request that could already have launched an app.
        cancelStart();
        if (!res.headersSent) {
          res.writeHead(UNAVAILABLE);
        }
        res.end();
      }
    },
    stop() {
      clearTimeout(checking);
      checking = undefined;
      cancelStart = undefined;
      waiting = undefined;
      active?.stop();
    },
  };
};

export const onStart = () => {
  if (server) {
    return;
  }
  let host: ReturnType<typeof createHost> | undefined;
  const listener = http.createServer((req, res) => {
    if (host) {
      return host.handle(req, res);
    }
    res.writeHead(UNAVAILABLE);
    res.end();
  });
  server = listener;
  listener.on("error", () => {
    if (server === listener) {
      onExit();
    }
  });
  listener.on("listening", () => {
    const ready = (...stores: Stores) => {
      if (server !== listener || host) {
        return;
      }
      clearTimeout(timeout);
      host = createHost(stores);
      stop = host.stop;
    };
    const timeout = setTimeout(() => ready(null, true), STORE_TIMEOUT_MS);
    openHomeStore(typeof tizen === "undefined" ? null : tizen, ready);
  });
  listener.listen(WATCHER_PORT, LOOPBACK_HOST);
};
export const onRequest = () => {};
export const onExit = () => {
  stop?.();
  stop = undefined;
  server?.close();
  server = undefined;
};
