import type { IpControlCommand, IpControlPlatform } from "../../contracts/ipControl";
import { IP_CONTROL_PORT_NAME, IP_CONTROL_REPLY_PORT_NAME } from "../../contracts/ipControl";

import type { TrustedPortHost, TrustedPortTizen } from "./createTrustedPortClient";
import { createTrustedPortClient } from "./createTrustedPortClient";

const REQUEST_TIMEOUT_MS = { list: 3_000, learn: 40_000, switch: 5_000 } as const;

export type IpControlTizen = TrustedPortTizen;

export const createIpControlPlatform = (host: TrustedPortHost): IpControlPlatform | undefined =>
  createTrustedPortClient<IpControlCommand>(host, {
    diagnosticEvent: "ip_control.message_failed",
    portName: IP_CONTROL_PORT_NAME,
    replyPortName: IP_CONTROL_REPLY_PORT_NAME,
    timeoutMs: (command) => REQUEST_TIMEOUT_MS[command.action],
  });
