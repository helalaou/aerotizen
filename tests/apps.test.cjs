const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { createAppsService } = loadTypeScript("launcher/src/services/createAppsService.ts");
const { appCatalog } = loadTypeScript("launcher/src/shared/apps/appCatalog.ts");
const { artworkSources } = loadTypeScript("launcher/src/shared/apps/appArtwork.ts");
const { createAppsPlatform } = loadTypeScript("launcher/src/platform/tizen/createAppsPlatform.ts");
const { createPreviewPlatforms } = loadTypeScript("launcher/src/dev/createPreviewPlatforms.ts");

const config = {
  DEFAULT_HOME_APPS: ["youtube", "video"],
  FIREPLACE_ID: "__fire",
  FIREPLACE_VIDEO: "fire-video",
  HBBTV_APP_ID: "hbbtv.host",
  HBBTV_LINK_METADATA: "hbbtv.link",
  HIDDEN_APPS: /service|launcher/i,
  STORE_APP_IDS: ["store.one", "store.two"],
  STORE_PACKAGE: /^[a-z0-9]{10}$/i,
};
const first = { id: "youtube", name: "YouTube", packageId: "abcdefghij", iconPath: "youtube.png" };
const second = { id: "video", name: "Video", packageId: "klmnopqrst", iconPath: "video.png" };

const MARKER = "http://tizenforge.github.io/metadata/apk.package";
const wrapped = {
  id: "org.example.player",
  packageId: "org.example.player",
  name: "Player",
  version: "1",
  installDate: new Date(1_000),
  show: true,
};
const native = { id: "org.example.native", packageId: "org.example.native", name: "Native", version: "1", show: true };
const marker = (id) => [{ key: MARKER, value: id }];

function harness(options = {}) {
  const data =
    options.data || new Map(Object.entries(options.cache === undefined ? {} : { "aerotizen.apps.v1": options.cache }));
  const metadata = options.metadata || {};
  const reads = [];
  const tasks = new Map();
  let nextTask = 1;
  const timers = {
    setTimeout: (callback) => {
      tasks.set(nextTask, callback);
      return nextTask++;
    },
    clearTimeout: (id) => tasks.delete(id),
  };
  const runTask = () => {
    const [id, callback] = tasks.entries().next().value;
    tasks.delete(id);
    callback();
  };
  const runTasks = () => {
    while (tasks.size) {
      runTask();
    }
  };
  const requests = [];
  const launches = [];
  const calls = { dispose: 0, store: 0, fireplace: [] };
  const platform = {
    cacheInventory: !options.preview,
    readInstalled(done) {
      const request = { done, cancelled: false };
      requests.push(request);
      return () => {
        request.cancelled = true;
      };
    },
    readMetadata(id) {
      reads.push(id);
      return id in metadata ? metadata[id] : [];
    },
    launch: (app, refresh) => launches.push({ app, refresh }),
    openStore: () => calls.store++,
    playFireplace: (apps) => calls.fireplace.push(apps),
    dispose: () => calls.dispose++,
  };
  const service = createAppsService({
    config,
    platform: options.preview ? createPreviewPlatforms(() => true).apps(platform) : platform,
    catalog: options.catalog || { preloadedStoreId: (id) => (id === "preloaded" ? "12345" : null) },
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) },
    timers,
  });
  const discover = (records) => {
    service.load();
    requests.at(-1).done(records);
    runTasks();
    return service.getSnapshot();
  };
  return { service, requests, launches, data, calls, metadata, reads, tasks, runTask, discover };
}

test("cached labels are validated without marking discovery ready or losing unknown saved favourites", () => {
  const h = harness({
    cache: JSON.stringify([{ id: "youtube", name: "Cached YouTube", icon: "" }, null, { id: "bad", name: "Bad" }]),
  });
  h.service.restore();
  const snapshot = h.service.getSnapshot();
  assert.equal(snapshot.ready, false);
  assert.deepEqual(snapshot.all, [{ id: "youtube", name: "Cached YouTube", icon: "" }]);
  assert.equal(h.service.byId("youtube").name, "Cached YouTube");
  assert.equal(h.service.byId("unread-favourite").id, "unread-favourite");
  h.service.load();
  h.requests[0].done(null);
  assert.equal(h.service.getSnapshot(), snapshot, "failed discovery retains the cached snapshot");
  for (const cache of [
    "{",
    "{}",
    JSON.stringify(Array.from({ length: 1001 }, () => ({ id: "x", name: "X", icon: "" }))),
  ]) {
    const invalid = harness({ cache });
    invalid.service.restore();
    assert.deepEqual(invalid.service.getSnapshot().all, []);
    assert.equal(invalid.service.getSnapshot().ready, false);
  }
});

test("watcher IDs add the store ID, also for a package installed under another app ID", () => {
  const h = harness({
    catalog: {
      preloadedStoreId: (id) => (id === "preloaded" ? "12345" : null),
      storeId: (id) => ({ video: "777", preloaded: "12345" })[id] || null,
      storeIdByName: (name) => (name === "YouTube" ? "999" : null),
    },
  });
  h.service.load();
  h.requests[0].done([{ ...first }, { ...second }, { id: "preloaded", name: "Native", packageId: "native" }]);
  assert.deepEqual(h.service.getSnapshot().realIds, ["youtube", "999", "video", "777", "12345"]);
  assert.deepEqual(
    ["youtube", "video", "preloaded", "not.listed"].map((id) => h.service.watcherIds(id)),
    [["youtube", "999"], ["video", "777"], ["12345"], ["not.listed"]],
  );
});

test("discovery keeps hidden provider records, resolves watcher IDs and saves only visible app labels", () => {
  const h = harness();
  const records = [
    { ...first },
    { ...second },
    { id: "hidden.service", name: "Helper", packageId: first.packageId, show: false },
    { id: "hbbtv.host", name: "Host", show: false },
    { id: "preloaded", name: "Native", packageId: "native" },
    { id: "firmware", name: "System", packageId: "firmware" },
  ];
  h.service.load();
  h.requests[0].done(records);
  const snapshot = h.service.getSnapshot();
  assert.equal(snapshot.ready, true);
  assert.equal("all" in h.service, false);
  assert.equal("ready" in h.service, false);
  assert.deepEqual(
    snapshot.all.map((app) => app.id),
    ["preloaded", "video", "youtube"],
  );
  assert.deepEqual(snapshot.realIds, ["youtube", "video", "hbbtv.host", "12345"]);
  assert.equal(snapshot.inventory.length, 6, "provider metadata retains hidden companions");
  assert.deepEqual(h.service.defaultHome(), ["__fire", "youtube", "video"]);
  assert.deepEqual(JSON.parse(h.data.get("aerotizen.apps.v1")), snapshot.all);
  assert.equal(h.service.byId("missing"), null);
  records[0].name = "Changed outside the service";
  assert.equal(snapshot.inventory[0].name, "YouTube");
  assert.equal(snapshot.all.find((app) => app.id === "youtube").name, "YouTube");
  for (const value of [
    snapshot,
    snapshot.all,
    snapshot.all[0],
    snapshot.inventory,
    snapshot.inventory[0],
    snapshot.realIds,
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }
});

test("verified native sideloaded apps appear and launch by their app ID without exposing other native packages", () => {
  const h = harness({ catalog: appCatalog });
  const app = {
    id: "io.github.viren070.aiostreams",
    packageId: "io.github.viren070.aiostreams",
    name: "AIOStreams",
    iconPath: "aiostreams.png",
    show: true,
  };
  const unrelated = { id: "unrelated.native", packageId: "unrelated.native", name: app.name, show: true };
  h.service.load();
  h.requests[0].done([app, unrelated]);
  const snapshot = h.service.getSnapshot();
  assert.deepEqual(snapshot.all, [{ id: app.id, name: app.name, icon: app.iconPath }]);
  assert.deepEqual(snapshot.realIds, [app.id]);
  assert.equal(snapshot.inventory.length, 2);
  h.service.launch(snapshot.all[0]);
  assert.equal(h.launches[0].app.id, app.id);

  h.service.load();
  h.requests[1].done([{ ...app, show: false }, unrelated]);
  assert.deepEqual(h.service.getSnapshot().all, []);
  assert.deepEqual(h.service.getSnapshot().realIds, []);
});

test("TizenForge apps join the grid and watcher IDs after startup, with one metadata read per task", () => {
  const h = harness({ metadata: { [wrapped.id]: marker(wrapped.id) } });
  const ignored = [
    { ...wrapped, id: "org.example.hidden", packageId: "org.example.hidden", show: false },
    { ...wrapped, id: "org.example.service", packageId: "org.example.service" },
    { ...wrapped, id: "org.example.suite.app", packageId: "org.example.suite" },
  ];
  const replies = [];
  h.service.load((success) => replies.push(success));
  h.requests[0].done([first, native, wrapped, ...ignored]);
  assert.deepEqual(replies, [true], "discovery does not wait for metadata");
  assert.deepEqual(h.reads, []);
  assert.deepEqual(h.service.getSnapshot().realIds, [first.id]);

  h.runTask();
  assert.deepEqual(h.reads, [native.id]);
  h.runTask();
  h.runTask();
  assert.deepEqual(h.reads, [native.id, wrapped.id], "known, hidden and system apps are not read");
  assert.equal(h.tasks.size, 0);
  const snapshot = h.service.getSnapshot();
  assert.deepEqual(
    snapshot.all.map((app) => app.id),
    [wrapped.id, first.id],
  );
  assert.deepEqual(snapshot.realIds, [first.id, wrapped.id]);
  assert.deepEqual(replies, [true]);
});

test("marker matches and non-matches are reused by later discoveries and after a restart", () => {
  const h = harness({ metadata: { [wrapped.id]: marker(wrapped.id) } });
  const snapshot = h.discover([native, wrapped]);
  assert.equal(h.discover([native, wrapped]), snapshot);
  assert.equal(h.reads.length, 2);

  const restarted = harness({ data: h.data });
  restarted.service.load();
  restarted.requests[0].done([native, wrapped]);
  assert.deepEqual(restarted.service.getSnapshot().realIds, [wrapped.id], "the first discovery already has the app");
  assert.equal(restarted.tasks.size, 0);

  for (const saved of ["{", "{}", JSON.stringify([null, [wrapped.id, 1, true]])]) {
    const invalid = harness({ data: new Map([["aerotizen.appMarkers.v1", saved]]), metadata: h.metadata });
    assert.deepEqual(invalid.discover([wrapped]).realIds, [wrapped.id]);
    assert.equal(invalid.reads.length, 1);
  }
});

test("updated, reinstalled and removed apps have their metadata read again", () => {
  const h = harness({ metadata: { [wrapped.id]: marker(wrapped.id) } });
  h.discover([native, wrapped]);
  h.reads.length = 0;

  const updated = { ...wrapped, version: "2" };
  h.service.load();
  h.requests.at(-1).done([native, updated]);
  assert.deepEqual(h.service.getSnapshot().realIds, [wrapped.id], "the card stays while the update is checked");
  h.discover([native, updated]);
  assert.deepEqual(h.reads, [wrapped.id]);

  const reinstalled = { ...updated, installDate: new Date(2_000) };
  h.metadata[wrapped.id] = [];
  assert.deepEqual(h.discover([native, reinstalled]).realIds, []);
  assert.deepEqual(h.reads, [wrapped.id, wrapped.id]);

  h.discover([wrapped]);
  h.reads.length = 0;
  h.metadata[native.id] = marker(native.id);
  assert.deepEqual(h.discover([native, wrapped]).realIds, [native.id], "removal forgets the earlier non-match");
  assert.deepEqual(h.reads, [native.id]);
});

test("a failed metadata read is retried by the next discovery", () => {
  const h = harness({ metadata: { [wrapped.id]: null } });
  assert.deepEqual(h.discover([native, wrapped]).realIds, []);
  h.metadata[wrapped.id] = marker(wrapped.id);
  assert.deepEqual(h.discover([native, wrapped]).realIds, [wrapped.id]);
  assert.deepEqual(h.reads, [native.id, wrapped.id, wrapped.id]);
});

test("an update whose metadata cannot be read loses its earlier match, also after a restart, until a read succeeds", () => {
  const h = harness({ metadata: { [wrapped.id]: marker(wrapped.id) } });
  h.discover([wrapped]);
  const updated = { ...wrapped, version: "2" };
  h.metadata[wrapped.id] = null;
  const failed = h.discover([updated]);
  assert.deepEqual([failed.all, failed.realIds], [[], []]);

  const restarted = harness({ data: h.data, metadata: h.metadata });
  restarted.service.load();
  restarted.requests[0].done([updated]);
  assert.deepEqual(restarted.service.getSnapshot().realIds, [], "the saved match is gone too");
  h.metadata[wrapped.id] = marker(wrapped.id);
  assert.deepEqual(restarted.discover([updated]).realIds, [wrapped.id]);
});

test("a TizenForge app does not take the store ID or artwork of a Samsung app with the same name", () => {
  const storeIcons = "/opt/share/webappservice/apps_icon/";
  const storeId = "3201606009684";
  const samsung = { id: "renamed.spotify", packageId: "abcdefghij", name: "Spotify", iconPath: "samsung.png" };
  const android = { ...wrapped, id: "com.spotify.tv.android", packageId: "com.spotify.tv.android", name: "Spotify" };
  android.iconPath = "android.png";
  const h = harness({ catalog: appCatalog, metadata: { [android.id]: marker(android.id) } });
  const artwork = (service, id) => artworkSources(service.byId(id), { tv: true });

  const snapshot = h.discover([samsung, android]);
  assert.deepEqual(snapshot.realIds, [samsung.id, storeId, android.id]);
  assert.deepEqual(h.service.watcherIds(android.id), [android.id]);
  assert.deepEqual(h.service.watcherIds(samsung.id), [samsung.id, storeId]);
  assert.deepEqual(artwork(h.service, android.id), ["android.png"]);
  assert.equal(artwork(h.service, samsung.id)[0], storeIcons + "all/" + storeId + "/304x304.png");

  const restarted = harness({ data: h.data, catalog: appCatalog });
  restarted.service.restore();
  assert.deepEqual(artwork(restarted.service, android.id), ["android.png"], "cached cards keep their own icon");
  assert.deepEqual(restarted.service.watcherIds(android.id), [android.id]);
});

test("a newer discovery continues an unfinished metadata scan and disposal stops it", () => {
  const h = harness({ metadata: { [wrapped.id]: marker(wrapped.id) } });
  h.service.load();
  h.requests[0].done([wrapped, native]);
  h.runTask();
  h.service.load();
  h.requests[1].done([wrapped, native]);
  assert.equal(h.tasks.size, 1);
  assert.deepEqual(h.service.getSnapshot().realIds, [wrapped.id], "finished reads are kept");
  h.discover([wrapped]);
  assert.deepEqual(h.reads, [wrapped.id]);
  assert.equal(harness({ data: h.data }).discover([wrapped]).realIds[0], wrapped.id, "kept reads are also saved");
  h.service.load();
  h.requests.at(-1).done([wrapped, native]);
  assert.equal(h.tasks.size, 1);
  h.service.dispose();
  assert.equal(h.tasks.size, 0);
  assert.deepEqual(h.reads, [wrapped.id]);
});

test("the TV adapter separates empty metadata from a failed read", () => {
  let read = () => [];
  const platform = createAppsPlatform({
    AeroTizen: { config, tizen: { application: { getAppMetaData: (id) => read(id) } } },
  });
  assert.deepEqual(platform.readMetadata(wrapped.id), []);
  read = (id) => [null, { key: MARKER }, ...marker(id)];
  assert.deepEqual(platform.readMetadata(wrapped.id), marker(wrapped.id));
  read = () => undefined;
  assert.equal(platform.readMetadata(wrapped.id), null);
  read = () => {
    throw new Error("Permission denied");
  };
  assert.equal(platform.readMetadata(wrapped.id), null);
});

test("unchanged discovery does not publish or replace arrays; one changed app retains the other card", () => {
  const h = harness();
  h.service.load();
  h.requests[0].done([first, second]);
  const original = h.service.getSnapshot();
  let updates = 0;
  let discoveries = 0;
  h.service.subscribe(() => updates++);
  h.service.subscribeDiscovery(() => discoveries++);
  h.service.load();
  h.requests[1].done([{ ...first }, { ...second }]);
  assert.equal(h.service.getSnapshot(), original);
  assert.equal(updates, 0);
  assert.equal(discoveries, 1, "successful discovery still refreshes feed providers on return");
  h.service.load();
  h.requests[2].done([{ ...first }, { ...second, name: "Video renamed" }]);
  const changed = h.service.getSnapshot();
  assert.equal(
    changed.all.find((app) => app.id === first.id),
    original.all.find((app) => app.id === first.id),
  );
  assert.equal(original.all.find((app) => app.id === second.id).name, "Video");
  assert.equal(changed.realIds, original.realIds);
  assert.equal(updates, 1);
  assert.equal(discoveries, 2);
});

test("app version and install time changes reach the inventory without replacing visible cards", () => {
  const h = harness();
  h.service.load();
  h.requests[0].done([{ ...first, version: "1", installDate: new Date(1_000) }, second]);
  const original = h.service.getSnapshot();
  h.service.load();
  h.requests[1].done([{ ...first, version: "2", installDate: new Date(1_000) }, second]);
  const updated = h.service.getSnapshot();
  assert.equal(updated.inventory[0].version, "2");
  assert.equal(updated.all, original.all);

  h.service.load();
  h.requests[2].done([
    { ...first, version: "2", installDate: new Date(2_000) },
    { ...second, installDate: new Date(NaN) },
  ]);
  const reinstalled = h.service.getSnapshot();
  assert.deepEqual(
    reinstalled.inventory.map((app) => app.installTimeMs),
    [2_000, undefined],
  );
  assert.equal(reinstalled.all, original.all);
});

test("superseded, malformed and late discovery replies cannot overwrite the latest inventory", () => {
  const h = harness();
  const replies = [];
  h.service.load((success) => replies.push(["old", success]));
  h.service.load((success) => replies.push(["new", success]));
  assert.equal(h.requests[0].cancelled, true);
  h.requests[0].done([first]);
  assert.equal(h.service.getSnapshot().ready, false);
  h.requests[1].done([second]);
  h.requests[1].done([first]);
  assert.deepEqual(replies, [
    ["old", false],
    ["new", true],
  ]);
  const snapshot = h.service.getSnapshot();
  h.service.load((success) => replies.push(["invalid", success]));
  h.requests[2].done({});
  assert.equal(h.service.getSnapshot(), snapshot);
  assert.deepEqual(replies.at(-1), ["invalid", false]);
});

test("disposal cancels discovery and blocks callbacks, cache writes and commands", () => {
  const h = harness();
  const replies = [];
  h.service.load((success) => replies.push(success));
  const snapshot = h.service.getSnapshot();
  h.service.dispose();
  h.service.dispose();
  assert.equal(h.requests[0].cancelled, true);
  h.requests[0].done([first]);
  h.service.restore();
  h.service.load();
  h.service.launch(first);
  h.service.openStore();
  h.service.playFireplace();
  assert.deepEqual(replies, [false]);
  assert.equal(h.service.getSnapshot(), snapshot);
  assert.equal(h.data.size, 0);
  assert.equal(h.calls.dispose, 1);
  assert.equal(h.requests.length, 1);
  assert.equal(h.launches.length, 0);
  assert.equal(h.calls.store, 0);
  assert.deepEqual(h.calls.fireplace, []);
});

test("preview IDs and sorted labels remain stable without native discovery", () => {
  const h = harness({ preview: true });
  h.service.load();
  assert.equal(h.service.byId("demo0").name, "YouTube");
  assert.equal(h.service.byId("demo4").name, "Spotify - Music and Podcasts");
  assert.equal(h.service.getSnapshot().all.length, 25);
  assert.equal(h.service.getSnapshot().ready, true);
  assert.equal(h.requests.length, 0);
  const snapshot = h.service.getSnapshot();
  h.service.load();
  assert.equal(h.service.getSnapshot(), snapshot);
});

test("disposing the TV adapter suppresses delayed handoff, native launch failure and discovery callbacks", () => {
  const calls = [];
  let ready, reply, failed;
  const host = {
    AeroTizen: {
      config,
      translate: (key) => key,
      toast: (message) => calls.push(message),
      tiles: { shortName: (name) => name },
      homewatch: {
        watch() {},
        prepareAppLaunch: (_, done) => {
          ready = done;
        },
      },
      tizen: {
        application: {
          getAppsInfo: (done) => {
            reply = done;
          },
          getAppMetaData: () => [],
          launch: (_, __, fail) => {
            failed = fail;
            calls.push("launch");
          },
        },
      },
    },
  };
  const platform = createAppsPlatform(host);
  platform.readInstalled(() => calls.push("discovery"));
  platform.launch(second, () => calls.push("refresh"));
  ready();
  platform.launch(second, () => calls.push("refresh"));
  platform.dispose();
  ready();
  reply([]);
  failed();
  platform.launch(second, () => {});
  platform.openStore();
  platform.playFireplace([]);
  platform.readInstalled(() => {});
  assert.deepEqual(calls, ["launch"]);
});

test("Fireplace keeps its local fallback when the TV application API is unavailable", () => {
  let opened = 0;
  const platform = createAppsPlatform({
    AeroTizen: {
      config,
      translate: (key) => key,
      toast() {},
      tiles: { shortName: (name) => name },
      homewatch: {
        watch() {
          throw new Error("No native handoff without application support");
        },
      },
      tizen: {},
    },
    Fireplace: { open: () => opened++ },
  });
  platform.playFireplace([{ id: "youtube", name: "YouTube" }]);
  assert.equal(opened, 1);
});
