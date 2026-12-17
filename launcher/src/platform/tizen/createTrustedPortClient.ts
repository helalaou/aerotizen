const STARTUP_TIMEOUT_MS = 30_000;

interface MessageItem {
  readonly key: string;
  readonly value: string;
}
interface LocalPort {
  addMessagePortListener(receive: (items: readonly MessageItem[]) => void): number;
  removeMessagePortListener(id: number): void;
}
export interface TrustedPortTizen {
  messageport?: {
    requestTrustedLocalMessagePort(name: string): LocalPort;
    requestTrustedRemoteMessagePort(
      appId: string,
      name: string,
    ): { sendMessage(items: readonly MessageItem[], replyPort: LocalPort): void };
  };
}
export interface TrustedPortHost {
  AeroTizen: {
    config: { SERVICE_ID: string };
    homewatch: { start?(ready: () => void, failed: () => void): void };
    tizen?: TrustedPortTizen | null;
  };
  clearTimeout(id: number): void;
  diagnostic?(event: string, data: unknown): void;
  setTimeout(callback: () => void, timeoutMs: number): number;
}
interface Options<Command extends { readonly action: string }> {
  readonly diagnosticEvent: string;
  readonly portName: string;
  readonly replyPortName: string;
  timeoutMs(command: Command): number;
}
export interface TrustedPortClient<Command> {
  dispose(): void;
  request(command: Command): Promise<unknown>;
}

// Starts the launcher's service, then sends one request over a trusted message port.
// Every failure resolves with null and records a diagnostic reason.
export const createTrustedPortClient = <Command extends { readonly action: string }>(
  host: TrustedPortHost,
  options: Options<Command>,
): TrustedPortClient<Command> | undefined => {
  const runtime = host.AeroTizen;
  const ports = runtime.tizen?.messageport;
  if (
    typeof ports?.requestTrustedLocalMessagePort !== "function" ||
    typeof ports.requestTrustedRemoteMessagePort !== "function"
  ) {
    return;
  }
  let disposed = false;
  let sequence = 0;
  const pending = new Set<() => void>();
  return {
    request(command: Command) {
      if (disposed) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        let active = true;
        let local: LocalPort | undefined;
        let listener: number | undefined;
        let timeout: number | undefined;
        const id = Date.now() + "-" + ++sequence;
        const finish = (value: unknown) => {
          if (!active) {
            return;
          }
          active = false;
          pending.delete(cancel);
          if (timeout !== undefined) {
            host.clearTimeout(timeout);
          }
          try {
            if (listener !== undefined) {
              local?.removeMessagePortListener(listener);
            }
          } catch {
            // A service restart can invalidate the message port.
          }
          resolve(value);
        };
        const cancel = () => finish(null);
        const fail = (reason: string, error?: unknown) => {
          if (!active) {
            return;
          }
          finish(null);
          const name = error && typeof error === "object" && "name" in error ? error.name : undefined;
          host.diagnostic?.(options.diagnosticEvent, { action: command.action, reason, error: name });
        };
        pending.add(cancel);
        timeout = host.setTimeout(() => fail("service_start_timeout"), STARTUP_TIMEOUT_MS);
        const send = () => {
          if (!active || disposed) {
            return;
          }
          host.clearTimeout(timeout!);
          timeout = host.setTimeout(() => fail("message_reply_timeout"), options.timeoutMs(command));
          let reason = "message_remote_port_failed";
          try {
            const remote = ports.requestTrustedRemoteMessagePort(runtime.config.SERVICE_ID, options.portName);
            reason = "message_port_registration_failed";
            local = ports.requestTrustedLocalMessagePort(options.replyPortName);
            listener = local.addMessagePortListener((items) => {
              const reply = items.find((item) => item.key === id);
              if (reply) {
                try {
                  finish(JSON.parse(reply.value) as unknown);
                } catch (error) {
                  fail("message_reply_invalid", error);
                }
              }
            });
            reason = "message_request_send_failed";
            remote.sendMessage([{ key: id, value: JSON.stringify(command) }], local);
          } catch (error) {
            fail(reason, error);
          }
        };
        try {
          if (runtime.homewatch.start) {
            runtime.homewatch.start(send, () => fail("service_start_rejected"));
          } else {
            send();
          }
        } catch (error) {
          fail("service_start_rejected", error);
        }
      });
    },
    dispose() {
      disposed = true;
      [...pending].forEach((cancel) => cancel());
    },
  };
};
