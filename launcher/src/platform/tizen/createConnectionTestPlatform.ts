import type { ConnectionTestPlatform } from "../../contracts/status";

export const createConnectionTestPlatform = (host: {
  XMLHttpRequest: typeof XMLHttpRequest;
}): ConnectionTestPlatform => ({
  request({ url, timeoutMs, done, progress, body }) {
    const request = new host.XMLHttpRequest();
    let finished = false;
    const finish = (succeeded: boolean) => {
      if (!finished) {
        finished = true;
        done(succeeded);
      }
    };
    (body ? request.upload : request).onprogress = (event: ProgressEvent) => {
      if (!finished) {
        progress?.(event.loaded);
      }
    };
    request.onload = () => finish(request.status === 200);
    request.onerror = request.ontimeout = request.onabort = () => finish(false);
    try {
      request.open(body ? "POST" : "GET", url);
      request.responseType = "arraybuffer";
      request.timeout = timeoutMs;
      request.send(body);
    } catch {
      finish(false);
    }
    return () => {
      if (finished) {
        return;
      }
      finished = true;
      try {
        request.abort();
      } catch {
        // An already-closed TV transport still stays cancelled.
      }
    };
  },
});
