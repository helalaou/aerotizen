const assert = require("node:assert/strict");
const { test } = require("node:test");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");

const { AIO_APP_ID, createAioContinueWatchingProvider, decodeAioSnapshot } = loadTypeScript(
  "launcher/src/platform/tizen/createAioContinueWatchingProvider.ts",
);

const nonce = "a".repeat(32);
const movie = {
  id: "movie1",
  title: "Synthetic title",
  kind: "movie",
  duration: 100,
  playback: 20,
  imdb: "tt1234567",
};

test("AIOStreams accepts bounded resume records and ignores arbitrary URLs", () => {
  const [record] = decodeAioSnapshot(JSON.stringify([{ ...movie, image_url: "https://private.invalid/token" }]), nonce);
  assert.equal(record.app_id, AIO_APP_ID);
  assert.equal(record.playback, 20);
  assert.equal(record.image_url, "https://images.metahub.space/poster/small/tt1234567/img");
  assert.deepEqual(decodeAioSnapshot(JSON.stringify(Array(4).fill(movie)), nonce), []);
  assert.deepEqual(decodeAioSnapshot(JSON.stringify([movie]), "invalid"), []);
});

test("AIOStreams rejects replies from other apps and cancelled requests", () => {
  let listener;
  let sent;
  const local = {
    addMessagePortListener(fn) {
      listener = fn;
      return 1;
    },
    removeMessagePortListener() {},
  };
  const host = {
    crypto: { getRandomValues: (array) => array.fill(1) },
    setTimeout,
    clearTimeout,
    tizen: {
      messageport: {
        requestLocalMessagePort: () => local,
        requestRemoteMessagePort: () => ({
          sendMessage(data) {
            sent = data;
          },
        }),
      },
    },
  };
  const provider = createAioContinueWatchingProvider({}, host);
  try {
    const [source] = provider.discover([{ id: AIO_APP_ID }]);
    let result;
    provider.read(source, (failed, records) => {
      result = { failed, records };
    });
    const data = [
      { key: "type", value: "result" },
      sent.find((pair) => pair.key === "nonce"),
      { key: "records", value: JSON.stringify([movie]) },
    ];
    listener(data, { appId: "other.app", messagePortName: "aio.app.resume.v1" });
    assert.equal(result, undefined);
    provider.cancel();
    listener(data, { appId: AIO_APP_ID, messagePortName: "aio.app.resume.v1" });
    assert.equal(result.failed, true);
    assert.equal(result.records, undefined);
  } finally {
    provider.dispose();
  }
});


test("local feed uses its own ID and respects Samsung multi-store sources", () => {
  const { normalizeContinueItems } = loadTypeScript(
    "launcher/src/services/continueWatching/normalizeItems.ts",
  );
  const records = decodeAioSnapshot(JSON.stringify([movie]), nonce);
  const source = { id: AIO_APP_ID, name: "AIOStreams", storeIds: [], localFeedId: AIO_APP_ID };
  const items = normalizeContinueItems(source, records, Date.now());
  assert.equal(items.length, 1);
  assert.equal(items[0].imdbId, movie.imdb);
  assert.equal(normalizeContinueItems(source, [{ ...records[0], app_id: "other" }], Date.now()).length, 0);
  const samsung = { id: "samsung.app", name: "Samsung", storeIds: ["123", "456"] };
  assert.equal(normalizeContinueItems(samsung, records, Date.now()).length, 0);
  assert.equal(normalizeContinueItems(samsung, [{ ...records[0], app_id: "456" }], Date.now()).length, 1);
});
