const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { createConnectionTest } = loadTypeScript("launcher/src/services/createConnectionTest.ts");

const CHUNK_BYTES = 4 * 1_048_576;

const harness = ({ tvInternet = null } = {}) => {
  const requests = [];
  const intervals = new Map();
  let time = 0;
  let nextTimer = 0;
  const service = createConnectionTest({
    platform: {
      readInternet: () => tvInternet,
      request(options) {
        const request = { ...options, cancelled: false };
        requests.push(request);
        return () => {
          request.cancelled = true;
        };
      },
    },
    now: () => time,
    timers: {
      setInterval(callback, delay) {
        const id = nextTimer++;
        intervals.set(id, { callback, delay });
        return id;
      },
      clearInterval: (id) => intervals.delete(id),
    },
  });
  const pings = () => requests.filter(({ url, body }) => url.includes("empty.php") && !body);
  const uploads = () => requests.filter(({ body }) => body);
  const downloads = () => requests.filter(({ url }) => url.includes("garbage.php"));
  const tick = (ms) => {
    time += ms;
    [...intervals.values()].forEach(({ callback }) => callback());
  };
  return { service, requests, pings, downloads, uploads, intervals, tick };
};

for (const [tvInternet, internet] of [
  [true, "online"],
  [false, "offline"],
  [null, "unknown"],
]) {
  test(`the TV's own answer ${tvInternet} reads as ${internet} without sending anything`, () => {
    const h = harness({ tvInternet });
    h.service.readTv();
    assert.deepEqual(
      { ...h.service.getSnapshot() },
      { downloadMbps: null, internet, measuring: null, uploadMbps: null },
    );
    assert.equal(h.requests.length, 0);
    assert.equal(h.intervals.size, 0);
  });

  test(`when all servers fail, the TV reports ${internet} and a retry can recover`, () => {
    const h = harness({ tvInternet });
    h.service.start();
    const pings = h.pings();
    pings.slice(1).forEach(({ done }) => done(false));
    assert.equal(h.service.getSnapshot().internet, "checking");
    pings[0].done(false);
    assert.deepEqual(
      { ...h.service.getSnapshot() },
      { downloadMbps: null, internet, measuring: null, serversUnavailable: true, uploadMbps: null },
    );
    assert.equal(h.downloads().length, 0);
    h.service.start();
    assert.equal(h.service.getSnapshot().serversUnavailable, undefined);
    h.pings().at(-1).done(true);
    assert.equal(h.service.getSnapshot().measuring, "download");
  });
}

test("the first server to answer proves the internet works and runs the download", () => {
  const h = harness();
  h.service.start();
  assert.equal(h.service.getSnapshot().internet, "checking");
  const [first, second, third] = h.pings();
  first.done(false);
  assert.equal(h.service.getSnapshot().internet, "checking");
  second.done(true);
  assert.deepEqual(
    { ...h.service.getSnapshot() },
    { downloadMbps: null, internet: "online", measuring: "download", uploadMbps: null },
  );
  assert.equal(third.cancelled, true);
  third.done(true);
  const origin = second.url.split("empty.php")[0];
  assert.ok(h.downloads().length > 1);
  assert.ok(h.downloads().every(({ url }) => url.startsWith(origin)));
});

test("the download excludes warm-up and publishes only the final speed", () => {
  const h = harness();
  h.service.start();
  h.pings()[0].done(true);
  const [download] = h.downloads();
  download.progress(1_000);
  h.tick(1_000);
  download.progress(1_001_000);
  h.tick(1_000);
  assert.deepEqual(
    { ...h.service.getSnapshot() },
    { downloadMbps: null, internet: "online", measuring: "download", uploadMbps: null },
  );
  download.progress(3_001_000);
  h.tick(4_000);
  assert.deepEqual(
    { ...h.service.getSnapshot() },
    { downloadMbps: 4.8, internet: "online", measuring: "upload", uploadMbps: null },
  );
  assert.ok(h.downloads().every(({ cancelled }) => cancelled));
});

test("a finished piece starts the next one, and a server that sends no data stops the measurement", () => {
  const h = harness();
  h.service.start();
  h.pings()[0].done(true);
  const [first, ...others] = h.downloads();
  const started = h.downloads().length;
  first.progress(CHUNK_BYTES);
  first.done(true);
  assert.equal(h.downloads().length, started + 1);
  [...others, h.downloads()[started]].forEach(({ done }) => done(true));
  assert.equal(h.downloads().length, started + 1);
  assert.deepEqual(
    { ...h.service.getSnapshot() },
    { downloadMbps: null, internet: "online", measuring: "upload", uploadMbps: null },
  );
});

test("a very fast line stops at the data limit", () => {
  const h = harness();
  h.service.start();
  h.pings()[0].done(true);
  h.downloads()[0].progress(200 * 1_048_576);
  h.tick(500);
  assert.equal(h.service.getSnapshot().measuring, "upload");
  assert.ok(h.downloads().every(({ cancelled }) => cancelled));
});

test("the upload follows on the same server and ends the measurement", () => {
  const h = harness();
  h.service.start();
  h.pings()[0].done(true);
  h.downloads()[0].progress(1_000_000);
  assert.equal(h.uploads().length, 0);
  h.tick(5_000);
  const [upload] = h.uploads();
  assert.equal(new URL(upload.url).origin, new URL(h.downloads()[0].url).origin);
  upload.progress(100_000);
  h.tick(500);
  assert.equal(h.service.getSnapshot().uploadMbps, null);
  upload.progress(500_000);
  h.tick(3_500);
  assert.deepEqual(
    { ...h.service.getSnapshot() },
    { downloadMbps: 1.6, internet: "online", measuring: null, uploadMbps: 1 },
  );
  assert.equal(h.intervals.size, 0);
  assert.ok(h.uploads().every(({ cancelled }) => cancelled));
});

test("stopping cancels everything and late answers change nothing", () => {
  const h = harness();
  h.service.start();
  h.service.stop();
  assert.ok(h.pings().every(({ cancelled }) => cancelled));
  h.pings()[0].done(true);
  assert.equal(h.downloads().length, 0);
  h.service.start();
  h.pings()[h.pings().length / 2].done(true);
  const snapshot = h.service.getSnapshot();
  h.service.stop();
  h.downloads()[0].progress(CHUNK_BYTES);
  h.downloads()[0].done(true);
  h.tick(1_000);
  assert.equal(h.intervals.size, 0);
  assert.equal(h.service.getSnapshot(), snapshot);
});
