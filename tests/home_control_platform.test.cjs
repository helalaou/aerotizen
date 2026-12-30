"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { createHomeControlPlatform } = loadTypeScript("launcher/src/platform/tizen/createHomeControlPlatform.ts");
const { readHomeControlReply, readHomeRoutingReceipt } = loadTypeScript("launcher/src/contracts/homeControl.ts");

const WATCHER = { mode: "watcher", transaction: null, baseline_sha256: null };
const NATIVE = { mode: "native", transaction: "a".repeat(32), baseline_sha256: "b".repeat(64) };

function harness({ openFile } = {}) {
  const files = [];
  const requests = [];
  class Request {
    constructor() {
      requests.push(this);
    }
    open(method, url) {
      this.target = method + " " + url;
    }
    send() {
      this.filesWhenSent = files.length;
    }
    abort() {
      this.aborted = true;
    }
    answer(value, status = 200) {
      this.status = status;
      this.responseText = typeof value === "string" ? value : JSON.stringify(value);
      this.onload();
    }
  }
  const open = (path, mode, parents) => {
    const file = { path, mode, parents, text: "", closed: false };
    files.push(file);
    return { writeString: (text) => (file.text += text), close: () => (file.closed = true) };
  };
  const platform = createHomeControlPlatform({
    AeroTizen: {
      config: { SERVICE_URL: "http://127.0.0.1:47790" },
      tizen: { filesystem: { openFile: openFile || open } },
    },
    XMLHttpRequest: Request,
  });
  return { platform, files, requests };
}

test("the Home mode comes from the service status once it is read", async () => {
  const h = harness();
  const status = h.platform.request({ action: "status" });
  assert.equal(h.requests[0].target, "GET http://127.0.0.1:47790/");
  assert.equal(h.requests[0].timeout, 3000);
  h.requests[0].answer({ homeReady: true, homeControl: NATIVE, apps: [] });
  assert.deepEqual(await status, { status: "ok", homeControl: NATIVE });
  assert.equal(h.files.length, 0);
  const early = h.platform.request({ action: "status" });
  h.requests[1].answer({ homeReady: false, homeControl: { ...WATCHER, mode: "blocked" } });
  assert.equal(await early, null, "a mode that isn't read yet is never shown as blocked");
});

test("a reset leaves its request in the private folder before it calls the service", async () => {
  const h = harness();
  const reset = h.platform.request({ action: "reset", expected: NATIVE });
  assert.deepEqual(h.files, [
    {
      path: "wgt-private/aerotizen-home-reset-v1.json",
      mode: "w",
      parents: true,
      text: JSON.stringify(NATIVE),
      closed: true,
    },
  ]);
  assert.equal(h.requests[0].target, "GET http://127.0.0.1:47790/control/home-reset");
  assert.equal(h.requests[0].filesWhenSent, 1);
  h.requests[0].answer({ status: "ok", homeControl: WATCHER });
  assert.deepEqual(await reset, { status: "ok", homeControl: WATCHER });
});

test("Home control failures settle with null", async () => {
  const h = harness();
  const failures = [
    (request) => request.onerror(),
    (request) => request.ontimeout(),
    (request) => request.answer("{broken"),
    (request) => request.answer({}, 500),
  ];
  for (const fail of failures) {
    const status = h.platform.request({ action: "status" });
    fail(h.requests[h.requests.length - 1]);
    assert.equal(await status, null);
  }
  const waiting = h.platform.request({ action: "status" });
  h.platform.dispose();
  assert.equal(await waiting, null);
  assert.equal(h.requests[h.requests.length - 1].aborted, true);
  assert.equal(await h.platform.request({ action: "status" }), null);
  const locked = harness({
    openFile() {
      throw new Error("denied");
    },
  });
  assert.equal(await locked.platform.request({ action: "reset", expected: NATIVE }), null);
  assert.equal(locked.requests.length, 0, "without a request file there is nothing to ask");
});

test("a file API that is missing or throws never stops the launcher from starting", async () => {
  assert.equal(createHomeControlPlatform({ AeroTizen: { config: {}, tizen: null } }), undefined);
  const throwing = Object.defineProperty({}, "filesystem", {
    get() {
      throw new Error("denied");
    },
  });
  for (const tizen of [{}, throwing]) {
    const platform = createHomeControlPlatform({ AeroTizen: { config: {}, tizen } });
    assert.equal(await platform.request({ action: "reset", expected: NATIVE }), null);
  }
});

test("service replies are validated before Settings uses them", () => {
  assert.deepEqual(readHomeControlReply({ status: "ok", homeControl: NATIVE }), { status: "ok", homeControl: NATIVE });
  assert.deepEqual(readHomeControlReply({ status: "failed" }), { status: "failed" });
  assert.deepEqual(readHomeControlReply({ status: "ok" }), { status: "unavailable" });
  assert.deepEqual(readHomeControlReply({ status: "ok", homeControl: { mode: "other" } }), { status: "unavailable" });
  assert.deepEqual(readHomeControlReply({ status: "weird", homeControl: WATCHER }), { status: "unavailable" });
  assert.deepEqual(readHomeControlReply(null), { status: "unavailable" });
  assert.equal(readHomeRoutingReceipt({ ...NATIVE, transaction: 5 }), null);
  assert.equal(readHomeRoutingReceipt({ ...NATIVE, transaction: "x".repeat(65) }), null);
  assert.deepEqual(readHomeRoutingReceipt({ ...WATCHER, extra: true }), WATCHER);
});
