import type { HomeControlCommand, HomeControlPlatform } from "../../contracts/homeControl";
import { HOME_CONTROL_PORT_NAME, HOME_CONTROL_REPLY_PORT_NAME } from "../../contracts/homeControl";

import type { TrustedPortHost } from "./createTrustedPortClient";
import { createTrustedPortClient } from "./createTrustedPortClient";

const REQUEST_TIMEOUT_MS = { status: 3_000, reset: 5_000 } as const;

export const createHomeControlPlatform = (host: TrustedPortHost): HomeControlPlatform | undefined =>
  createTrustedPortClient<HomeControlCommand>(host, {
    diagnosticEvent: "home_control.message_failed",
    portName: HOME_CONTROL_PORT_NAME,
    replyPortName: HOME_CONTROL_REPLY_PORT_NAME,
    timeoutMs: (command) => REQUEST_TIMEOUT_MS[command.action],
  });
