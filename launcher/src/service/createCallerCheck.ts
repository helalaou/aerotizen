import * as fs from "fs";

import { findSocketOwner } from "./procNetTcp";
import { LOOPBACK_HOST, WATCHER_PORT } from "./protocol";

// The CLI runs the Home helper over SDB as the SDK user. Store apps and the launcher
// itself run as the TV owner user, so only this uid may change the persistent Home mode.
const HOME_HELPER_UID = 901;
const PROC_TABLES = ["/proc/net/tcp", "/proc/net/tcp6"] as const;
const MAX_PORT = 65535;

export type ReadProcTable = (path: string) => string;
export type CallerVerdict =
  | { readonly allowed: true; readonly uid: number }
  | {
      readonly allowed: false;
      readonly reason:
        | "caller_not_helper"
        | "socket_owner_unreadable"
        | "socket_owner_not_found"
        | "socket_owner_ambiguous"
        | "socket_port_unknown";
      readonly uid?: number;
      // True when the owner could not be established rather than being the wrong user.
      readonly unverified: boolean;
    };

const readProcTable: ReadProcTable = (path) => fs.readFileSync(path, "utf8");

// Fail closed: an unreadable table, a missing row or an unknown port never allows a change.
const createCallerCheck = (options: { read?: ReadProcTable; helperUid?: number } = {}) => {
  const read = options.read || readProcTable;
  const helperUid = options.helperUid === undefined ? HOME_HELPER_UID : options.helperUid;
  return (clientPort: unknown): CallerVerdict => {
    if (typeof clientPort !== "number" || clientPort % 1 !== 0 || clientPort <= 0 || clientPort > MAX_PORT) {
      return { allowed: false, reason: "socket_port_unknown", unverified: true };
    }
    const tables: string[] = [];
    for (const path of PROC_TABLES) {
      try {
        const text = read(path);
        if (typeof text === "string") {
          tables.push(text);
        }
      } catch {
        // tcp6 is optional; the check below refuses if neither table can be read.
      }
    }
    if (!tables.length) {
      return { allowed: false, reason: "socket_owner_unreadable", unverified: true };
    }
    const owner = findSocketOwner(
      tables,
      { address: LOOPBACK_HOST, port: clientPort },
      { address: LOOPBACK_HOST, port: WATCHER_PORT },
    );
    if (!owner.found) {
      return { allowed: false, reason: owner.reason, unverified: true };
    }
    if (owner.uid !== helperUid) {
      return { allowed: false, reason: "caller_not_helper", uid: owner.uid, unverified: false };
    }
    return { allowed: true, uid: owner.uid };
  };
};

export default createCallerCheck;
