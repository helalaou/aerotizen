import type { HomeControlReply, HomeRoutingReceipt } from "../contracts/homeControl";
import { HOME_CONTROL_PORT_NAME, readHomeRoutingReceipt } from "../contracts/homeControl";

import { LAUNCHER_APP_ID } from "./protocol";

interface MessageItem {
  readonly key: string;
  readonly value: string;
}
interface RemotePort {
  readonly appId: string;
  sendMessage(items: readonly MessageItem[]): void;
}
interface LocalPort {
  addMessagePortListener(listener: (data: readonly MessageItem[], remote?: RemotePort) => void): number;
  removeMessagePortListener(id: number): void;
}
export interface HomeControlPortHost {
  messageport?: {
    requestTrustedLocalMessagePort(name: string): LocalPort;
  };
}
export interface HomeControlPortControls {
  read(): HomeRoutingReceipt;
  reset(expected: HomeRoutingReceipt): HomeRoutingReceipt;
}

const fields = (value: unknown): Readonly<Record<string, unknown>> | null =>
  value !== null && typeof value === "object" ? (value as Readonly<Record<string, unknown>>) : null;
const sameReceipt = (left: HomeRoutingReceipt, right: HomeRoutingReceipt) =>
  left.mode === right.mode && left.transaction === right.transaction && left.baseline_sha256 === right.baseline_sha256;
const receipt = (value: HomeRoutingReceipt): HomeRoutingReceipt => ({
  mode: value.mode,
  transaction: value.transaction,
  baseline_sha256: value.baseline_sha256,
});

// Only the launcher UI, signed with the same certificate, can reach this trusted port.
// It reads the Home mode and returns Home to the watcher; CLI handoffs stay on HTTP.
const startHomeControlPort = (
  host: HomeControlPortHost | null,
  controls: HomeControlPortControls,
  diagnostic: (event: string, data?: unknown) => void,
): (() => void) | undefined => {
  if (!host || typeof host.messageport?.requestTrustedLocalMessagePort !== "function") {
    diagnostic("home_control.start_failed", { reason: "message_port_unavailable" });
    return;
  }
  let disposed = false;
  const answer = (command: Readonly<Record<string, unknown>> | null): HomeControlReply => {
    if (command?.action === "status") {
      return { status: "ok", homeControl: receipt(controls.read()) };
    }
    const expected = command?.action === "reset" ? readHomeRoutingReceipt(command.expected) : null;
    if (!expected) {
      return { status: "unavailable" };
    }
    const before = receipt(controls.read());
    if (!sameReceipt(before, expected)) {
      return { status: "changed", homeControl: before };
    }
    try {
      return { status: "ok", homeControl: receipt(controls.reset(expected)) };
    } catch {
      return { status: "failed", homeControl: receipt(controls.read()) };
    }
  };
  const receive = (data: readonly MessageItem[], remote?: RemotePort) => {
    const message = data[0];
    if (disposed || !message) {
      return;
    }
    if (!remote) {
      diagnostic("home_control.message_failed", { reason: "message_reply_port_missing" });
      return;
    }
    if (remote.appId !== LAUNCHER_APP_ID) {
      return;
    }
    let reason = "message_request_failed";
    try {
      let command: Readonly<Record<string, unknown>> | null = null;
      try {
        command = fields(JSON.parse(message.value) as unknown);
      } catch {
        command = null;
      }
      const reply = answer(command);
      reason = "message_reply_send_failed";
      remote.sendMessage([{ key: message.key, value: JSON.stringify(reply) }]);
    } catch (error) {
      diagnostic("home_control.message_failed", { reason, error: fields(error)?.name });
    }
  };
  let local: LocalPort;
  let listener: number;
  try {
    local = host.messageport.requestTrustedLocalMessagePort(HOME_CONTROL_PORT_NAME);
    listener = local.addMessagePortListener(receive);
  } catch (error) {
    diagnostic("home_control.start_failed", {
      reason: "message_port_registration_failed",
      error: fields(error)?.name,
    });
    return;
  }
  return () => {
    disposed = true;
    try {
      local.removeMessagePortListener(listener);
    } catch {
      // Other service resources must still be released after a port restart.
    }
  };
};

export default startHomeControlPort;
