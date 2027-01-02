import { LAUNCHER_APP_ID } from "./protocol";

const HOME_ROUTING_KEY = "aerotizen.home-routing.v1";
const HOME_CONTROL_PROTOCOL = 1;
const TRANSACTION_PATTERN = /^[a-f0-9]{32}$/;
const BASELINE_HASH_PATTERN = /^[a-f0-9]{64}$/;

export interface HomePreference {
  exists(key: string): boolean;
  getValue(key: string): string;
  setValue(key: string, value: string): void;
}

interface HomeReceipt {
  readonly baseline_sha256: string | null;
  readonly mode: "watcher" | "hold" | "native" | "blocked";
  readonly transaction: string | null;
}

const fields = (value: unknown): Readonly<Record<string, unknown>> | null =>
  value !== null && typeof value === "object" ? (value as Readonly<Record<string, unknown>>) : null;

const validReceipt = (input: unknown): input is HomeReceipt => {
  const value = fields(input);
  if (!value) {
    return false;
  }
  if (value.mode === "watcher") {
    return value.transaction === null && value.baseline_sha256 === null;
  }
  return (
    (value.mode === "native" || value.mode === "hold") &&
    typeof value.transaction === "string" &&
    TRANSACTION_PATTERN.test(value.transaction) &&
    typeof value.baseline_sha256 === "string" &&
    BASELINE_HASH_PATTERN.test(value.baseline_sha256)
  );
};

// Null means the saved text is corrupt.
const parseReceipt = (text: string): HomeReceipt | null => {
  try {
    const value: unknown = JSON.parse(text);
    return validReceipt(value) ? value : null;
  } catch {
    return null;
  }
};

const BLOCKED: HomeReceipt = { mode: "blocked", transaction: null, baseline_sha256: null };

// Only native control changes this receipt. Ordinary launcher events cannot.
const createHomeMode = (preference: Partial<HomePreference> | null, changed: () => void, blocked = false) => {
  const storage =
    preference?.exists && preference.getValue && preference.setValue ? (preference as HomePreference) : null;
  let saved: HomeReceipt = blocked ? BLOCKED : { mode: "watcher", transaction: null, baseline_sha256: null };
  try {
    if (storage?.exists(HOME_ROUTING_KEY)) {
      saved = parseReceipt(storage.getValue(HOME_ROUTING_KEY)) ?? BLOCKED;
    }
  } catch {
    saved = BLOCKED;
  }
  const read = () => ({
    protocol: HOME_CONTROL_PROTOCOL,
    app_id: LAUNCHER_APP_ID,
    persistent: !!storage,
    mode: saved.mode,
    transaction: saved.transaction,
    baseline_sha256: saved.baseline_sha256,
  });
  const write = (store: HomePreference, next: HomeReceipt) => {
    const encoded = JSON.stringify(next);
    try {
      store.setValue(HOME_ROUTING_KEY, encoded);
      if (store.getValue(HOME_ROUTING_KEY) !== encoded) {
        throw new Error("Home mode readback failed");
      }
      saved = next;
    } catch (error) {
      saved = { mode: "blocked", transaction: saved.transaction, baseline_sha256: saved.baseline_sha256 };
      changed();
      throw error;
    }
    changed();
    return read();
  };
  const change = (input: unknown) => {
    if (!storage) {
      throw new Error("Persistent Home mode is unavailable");
    }
    const request = fields(input);
    if (
      !request ||
      request.expected_mode !== saved.mode ||
      request.expected_transaction !== saved.transaction ||
      request.expected_baseline_sha256 !== saved.baseline_sha256
    ) {
      throw new Error("Home mode changed; read it again");
    }
    const next = { mode: request.mode, transaction: request.transaction, baseline_sha256: request.baseline_sha256 };
    if (
      !validReceipt(next) ||
      saved.mode === "blocked" ||
      (next.mode === "hold"
        ? saved.mode !== "watcher" && next.baseline_sha256 !== saved.baseline_sha256
        : saved.mode !== "hold" ||
          (next.mode === "native" &&
            (next.transaction !== saved.transaction || next.baseline_sha256 !== saved.baseline_sha256)))
    ) {
      throw new Error("Invalid Home handoff transition");
    }
    return write(storage, next);
  };
  // The launcher's own Settings can return Home to the watcher when the saved mode is unreadable.
  // A receipt with a transaction or checksum belongs to a computer: `home restore` needs it to undo the startup
  // settings, and the CLI refuses to uninstall while Native Home is assigned.
  // The caller must name the receipt it showed, so a concurrent handoff is never overwritten.
  const reset = (expected: unknown) => {
    const request = fields(expected);
    if (
      !request ||
      request.mode !== saved.mode ||
      request.transaction !== saved.transaction ||
      request.baseline_sha256 !== saved.baseline_sha256
    ) {
      throw new Error("Home mode changed; read it again");
    }
    if (saved.mode === "watcher") {
      return read();
    }
    if (saved.mode !== "blocked" || saved.transaction !== null || saved.baseline_sha256 !== null) {
      throw new Error("Restore Home from the computer that set it up");
    }
    if (!storage) {
      throw new Error("Persistent Home mode is unavailable");
    }
    // The read at startup may have failed only once, so look again before overwriting. If it still fails, this throws.
    const stored = storage.exists(HOME_ROUTING_KEY) ? parseReceipt(storage.getValue(HOME_ROUTING_KEY)) : null;
    if (stored && stored.mode !== "watcher") {
      saved = stored;
      changed();
      throw new Error("Restore Home from the computer that set it up");
    }
    return write(storage, { mode: "watcher", transaction: null, baseline_sha256: null });
  };
  return { read, change, reset };
};

export default createHomeMode;
