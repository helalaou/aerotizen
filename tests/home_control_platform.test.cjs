"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { createHomeControlPlatform } = loadTypeScript("launcher/src/platform/tizen/createHomeControlPlatform.ts");
const { readHomeControlReply, readHomeRoutingReceipt } = loadTypeScript("launcher/src/contracts/homeControl.ts");

const WATCHER = { mode: "watcher", transaction: null, baseline_sha256: null };
const NATIVE = { mode: "native", transaction: "a".repeat(32), baseline_sha256: "b".repeat(64) };

function harness() {
  const timers = new Map();
  const listeners = new Map();
  const messages = [];
  const diagnostics = [];
  let nextId = 0;
  const local = {
    addMessagePortListener(fn) {
      const id = ++nextId;
      listeners.set(id, fn);
      return id;
    },
    removeMessagePortListener(id) {
      listeners.delete(id);
    },
  };
  const platform = createHomeControlPlatform({
    diagnostic: (event, data) => diagnostics.push({ event, data }),
    setTimeout(fn, ms) {
      const id = ++nextId;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    AeroTizen: {
      config: { SERVICE_ID: "test.Service" },
      homewatch: {},
      tizen: {
        messageport: {
          requestTrustedLocalMessagePort(name) {
            assert.equal(name, "AeroTizen.HomeControlReply");
            return local;
          },
          requestTrustedRemoteMessagePort(id, name) {
            assert.equal(id, "test.Service");
            assert.equal(name, "AeroTizen.HomeControl");
            return { sendMessage: (items) => messages.push(items) };
          },
        },
      },
    },
  });
  return {
    platform,
    messages,
    diagnostics,
    listeners,
    timers,
    reply(value) {
      for (const fn of listeners.values()) fn([{ key: messages[0][0].key, value: JSON.stringify(value) }]);
    },
  };
}

test("the launcher asks its own service over the trusted Home control port", async () => {
  const h = harness();
  const request = h.platform.request({ action: "reset", expected: NATIVE });
  assert.deepEqual(JSON.parse(h.messages[0][0].value), { action: "reset", expected: NATIVE });
  assert.deepEqual(
    [...h.timers.values()].map(({ ms }) => ms),
    [5000],
  );
  h.reply({ status: "ok", homeControl: WATCHER });
  assert.deepEqual(await request, { status: "ok", homeControl: WATCHER });
  assert.equal(h.listeners.size, 0);
  assert.equal(h.timers.size, 0);
});

test("a missing reply settles with null and records the Home control reason", async () => {
  const h = harness();
  const request = h.platform.request({ action: "status" });
  for (const { fn } of h.timers.values()) fn();
  assert.equal(await request, null);
  assert.deepEqual(h.diagnostics, [
    {
      event: "home_control.message_failed",
      data: { action: "status", reason: "message_reply_timeout", error: undefined },
    },
  ]);
});

test("no trusted port API means no Home control platform", () => {
  assert.equal(
    createHomeControlPlatform({
      AeroTizen: { config: { SERVICE_ID: "x" }, homewatch: {}, tizen: null },
      setTimeout: () => 0,
      clearTimeout() {},
    }),
    undefined,
  );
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
