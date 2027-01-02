import type { HomeControlCommand, HomeControlPlatform } from "../../contracts/homeControl";
import { HOME_RESET_FILENAME, HOME_RESET_PATH } from "../../contracts/homeControl";

const HTTP_OK = 200;
const REQUEST_TIMEOUT_MS = { status: 3_000, reset: 5_000 } as const;

interface RequestFile {
  close(): void;
  writeString(text: string): void;
}
export interface HomeControlTizen {
  filesystem?: { openFile?(path: string, mode: "w", makeParents: boolean): RequestFile };
}
interface HomeControlHost {
  AeroTizen: { config: { SERVICE_URL: string }; tizen?: HomeControlTizen | null };
  XMLHttpRequest: new () => Pick<
    XMLHttpRequest,
    "abort" | "onerror" | "onload" | "ontimeout" | "open" | "responseText" | "send" | "status" | "timeout"
  >;
}

// Reads the Home mode from the service status, and asks for a reset through the private folder.
// Every failure resolves with null.
export const createHomeControlPlatform = (host: HomeControlHost): HomeControlPlatform | undefined => {
  const { config, tizen } = host.AeroTizen;
  if (!tizen) {
    return;
  }
  const pending = new Set<() => void>();
  let disposed = false;
  const get = (path: string, timeoutMs: number) =>
    new Promise<unknown>((resolve) => {
      const request = new host.XMLHttpRequest();
      const finish = (value: unknown) => {
        pending.delete(cancel);
        resolve(value);
      };
      const cancel = () => {
        finish(null);
        request.abort();
      };
      pending.add(cancel);
      request.onload = () => {
        try {
          finish(request.status === HTTP_OK ? (JSON.parse(request.responseText) as unknown) : null);
        } catch {
          finish(null);
        }
      };
      request.onerror = request.ontimeout = () => finish(null);
      try {
        request.open("GET", config.SERVICE_URL + path);
        request.timeout = timeoutMs;
        request.send();
      } catch {
        finish(null);
      }
    });
  return {
    async request(command: HomeControlCommand) {
      if (disposed) {
        return null;
      }
      if (command.action === "status") {
        const state = (await get("/", REQUEST_TIMEOUT_MS.status)) as {
          homeControl?: unknown;
          homeReady?: unknown;
        } | null;
        // Until the saved mode is read, the service reports it as blocked.
        return state?.homeReady === true ? { status: "ok", homeControl: state.homeControl } : null;
      }
      try {
        const file = tizen.filesystem?.openFile?.("wgt-private/" + HOME_RESET_FILENAME, "w", true);
        if (!file) {
          return null;
        }
        try {
          file.writeString(JSON.stringify(command.expected));
        } finally {
          file.close();
        }
      } catch {
        return null;
      }
      return get(HOME_RESET_PATH, REQUEST_TIMEOUT_MS.reset);
    },
    dispose() {
      disposed = true;
      [...pending].forEach((cancel) => cancel());
    },
  };
};
