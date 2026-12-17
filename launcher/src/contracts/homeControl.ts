// Trusted message port between the launcher UI and its own background service.
// Tizen only connects trusted ports between apps signed with the same certificate.
export const HOME_CONTROL_PORT_NAME = "AeroTizen.HomeControl";
export const HOME_CONTROL_REPLY_PORT_NAME = "AeroTizen.HomeControlReply";

export type HomeRoutingMode = "watcher" | "hold" | "native" | "blocked";

export interface HomeRoutingReceipt {
  readonly baseline_sha256: string | null;
  readonly mode: HomeRoutingMode;
  readonly transaction: string | null;
}

export type HomeControlCommand =
  { readonly action: "status" } | { readonly action: "reset"; readonly expected: HomeRoutingReceipt };

// "changed": the service no longer holds the receipt the launcher showed.
export type HomeControlStatus = "ok" | "changed" | "failed" | "unavailable";

export interface HomeControlReply {
  readonly homeControl?: HomeRoutingReceipt;
  readonly status: HomeControlStatus;
}

export interface HomeControlPlatform {
  dispose(): void;
  request(command: HomeControlCommand): Promise<unknown>;
}

const MODES: readonly string[] = ["watcher", "hold", "native", "blocked"];
const HASH_OR_NULL = (value: unknown) => value === null || (typeof value === "string" && value.length <= 64);

export const readHomeRoutingReceipt = (value: unknown): HomeRoutingReceipt | null => {
  if (value === null || typeof value !== "object") {
    return null;
  }
  const fields = value as Readonly<Record<string, unknown>>;
  if (
    typeof fields.mode !== "string" ||
    MODES.indexOf(fields.mode) < 0 ||
    !HASH_OR_NULL(fields.transaction) ||
    !HASH_OR_NULL(fields.baseline_sha256)
  ) {
    return null;
  }
  return {
    mode: fields.mode as HomeRoutingMode,
    transaction: fields.transaction as string | null,
    baseline_sha256: fields.baseline_sha256 as string | null,
  };
};

export const readHomeControlReply = (value: unknown): HomeControlReply => {
  if (value === null || typeof value !== "object") {
    return { status: "unavailable" };
  }
  const fields = value as Readonly<Record<string, unknown>>;
  const status = fields.status;
  if (status !== "ok" && status !== "changed" && status !== "failed" && status !== "unavailable") {
    return { status: "unavailable" };
  }
  const homeControl = readHomeRoutingReceipt(fields.homeControl);
  if (status === "ok" && !homeControl) {
    return { status: "unavailable" };
  }
  return homeControl ? { status, homeControl } : { status };
};
