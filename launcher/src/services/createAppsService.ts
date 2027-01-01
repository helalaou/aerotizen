import type { AppRecord, AppsConfig, AppsPlatform, AppsService, AppsSnapshot } from "../contracts/apps";
import type { InstalledApp } from "../contracts/launcher";
import { hasTizenForgeMarker, isTizenForgeCandidate } from "../shared/apps/tizenForge";
import { createStore } from "../shared/state/createStore";
import { equalRecord } from "../shared/state/equalRecord";
import { snapshotList } from "../shared/state/snapshotList";

interface AppsDependencies {
  catalog: {
    isSideloaded?(id: string): boolean;
    preloadedStoreId(id: string): string | null;
    storeId?(id: string): string | null;
    storeIdByName?(name: string): string | null;
  };
  config: AppsConfig;
  platform: AppsPlatform;
  storage: Pick<Storage, "getItem" | "setItem">;
  timers: Pick<Window, "clearTimeout" | "setTimeout">;
}

interface MarkerResult {
  readonly marked: boolean;
  readonly revision: string;
}

const CACHE_KEY = "aerotizen.apps.v1";
const MARKER_CACHE_KEY = "aerotizen.appMarkers.v1";
const MAX_CACHED_APPS = 1000;

// An update changes the version; reinstalling the same version changes the install time.
const appRevision = (app: AppRecord) => [app.version ?? "", app.installTimeMs ?? ""].join("|");

const parseMarkerResults = (text: string | null): Map<string, MarkerResult> => {
  const results = new Map<string, MarkerResult>();
  const value: unknown = JSON.parse(text || "[]");
  if (!Array.isArray(value) || value.length > MAX_CACHED_APPS) {
    return results;
  }
  for (const entry of value as unknown[]) {
    if (!Array.isArray(entry)) {
      continue;
    }
    const [id, revision, marked] = entry as unknown[];
    if (typeof id === "string" && typeof revision === "string" && typeof marked === "boolean") {
      results.set(id, { marked, revision });
    }
  }
  return results;
};

const appRecords = (value: unknown): AppRecord[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const records: AppRecord[] = [];
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const app = entry as Record<string, unknown>;
    if (typeof app.id !== "string" || !app.id) {
      continue;
    }
    const installDate = app.installDate;
    const installTimeMs = installDate instanceof Date ? installDate.getTime() : NaN;
    records.push({
      id: app.id,
      ...(typeof app.name === "string" ? { name: app.name } : {}),
      ...(typeof app.packageId === "string" ? { packageId: app.packageId } : {}),
      ...(typeof app.iconPath === "string" ? { iconPath: app.iconPath } : {}),
      ...(typeof app.show === "boolean" ? { show: app.show } : {}),
      ...(typeof app.version === "string" ? { version: app.version } : {}),
      ...(Number.isFinite(installTimeMs) ? { installTimeMs } : {}),
    });
  }
  return records;
};

export const createAppsService = ({ catalog, config, platform, storage, timers }: AppsDependencies): AppsService => {
  const store = createStore<AppsSnapshot>(
    Object.freeze({
      all: Object.freeze([]),
      inventory: Object.freeze([]),
      realIds: Object.freeze([]),
      ready: false,
    }),
  );
  let disposed = false;
  const discoveryListeners = new Set<() => void>();
  let pending: (() => void) | undefined;
  let markerResults: Map<string, MarkerResult> | undefined;
  let markerResultsChanged = false;
  let markerTimer: number | undefined;

  const publish = (
    all: readonly InstalledApp[],
    inventory: readonly AppRecord[],
    realIds: readonly string[],
    ready: boolean,
  ) => {
    const previous = store.getSnapshot();
    const byId = new Map(previous.all.map((app) => [app.id, app]));
    const records = all.map((app) => {
      const old = byId.get(app.id);
      return old && equalRecord(old, app) ? old : Object.freeze({ ...app });
    });
    const nextApps =
      records.length === previous.all.length && records.every((app, index) => app === previous.all[index])
        ? previous.all
        : Object.freeze(records);
    const nextInventory = snapshotList(inventory, previous.inventory);
    const nextIds =
      realIds.length === previous.realIds.length && realIds.every((id, index) => id === previous.realIds[index])
        ? previous.realIds
        : Object.freeze([...realIds]);
    if (
      nextApps !== previous.all ||
      nextInventory !== previous.inventory ||
      nextIds !== previous.realIds ||
      ready !== previous.ready
    ) {
      store.set(Object.freeze({ all: nextApps, inventory: nextInventory, realIds: nextIds, ready }));
    }
  };
  // The watcher also gets each app's store ID, found by name when the installed package differs
  // from the catalogue's. Some TVs report an app as visible only under its store ID.
  // A sideloaded app can share a store app's name without being that app.
  const watcherIds = (app: Pick<InstalledApp, "id" | "sideloaded"> & { readonly name?: string }) => {
    const id = catalog.preloadedStoreId(app.id) || app.id;
    const storeId = catalog.storeId?.(app.id) || (app.sideloaded ? null : catalog.storeIdByName?.(app.name || ""));
    return storeId && storeId !== id ? [id, storeId] : [id];
  };
  const isRealApp = (app: AppRecord) =>
    app.show !== false &&
    (config.STORE_PACKAGE.test(app.packageId || "") ||
      !!catalog.preloadedStoreId(app.id) ||
      !!catalog.isSideloaded?.(app.id));
  const isHiddenApp = (app: AppRecord) => config.HIDDEN_APPS.test(app.id) || config.HIDDEN_APPS.test(app.name || "");
  const isMarkerCandidate = (app: AppRecord) =>
    !!app.name && !isRealApp(app) && !isHiddenApp(app) && isTizenForgeCandidate(app);

  const loadMarkerResults = () => {
    if (!markerResults) {
      try {
        markerResults = parseMarkerResults(storage.getItem(MARKER_CACHE_KEY));
      } catch {
        // Without saved results, each candidate is read once more.
        markerResults = new Map();
      }
    }
    return markerResults;
  };
  const saveMarkerResults = (results: ReadonlyMap<string, MarkerResult>) => {
    if (!markerResultsChanged || !platform.cacheInventory) {
      return;
    }
    markerResultsChanged = false;
    try {
      storage.setItem(
        MARKER_CACHE_KEY,
        JSON.stringify([...results].map(([id, { marked, revision }]) => [id, revision, marked])),
      );
    } catch {
      // A full or unavailable cache only costs the same reads after a restart.
    }
  };

  const publishInventory = (inventory: readonly AppRecord[]) => {
    const results = loadMarkerResults();
    // An updated app keeps its last result until its metadata is read again, so its card stays in place.
    const isMarked = (app: AppRecord) => isMarkerCandidate(app) && !!results.get(app.id)?.marked;
    const isUserApp = (app: AppRecord) => isRealApp(app) || isMarked(app);
    const realIds = inventory
      .filter((app) => (isUserApp(app) || app.id === config.HBBTV_APP_ID) && !/service|DclHome001/i.test(app.id))
      .reduce<string[]>(
        (ids, app) => ids.concat(watcherIds({ id: app.id, name: app.name, sideloaded: isMarked(app) })),
        [],
      )
      .filter((id, index, ids) => ids.indexOf(id) === index);
    const all = inventory
      .filter((app) => isUserApp(app) && app.name && !isHiddenApp(app))
      .map((app) => ({
        id: app.id,
        name: app.name || "",
        icon: app.iconPath || "",
        ...(isMarked(app) ? { sideloaded: true } : {}),
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
    publish(all, inventory, realIds, true);
    try {
      if (platform.cacheInventory) {
        storage.setItem(CACHE_KEY, JSON.stringify(store.getSnapshot().all));
      }
    } catch {
      // A full or unavailable cache does not fail package discovery.
    }
  };

  // Each metadata read blocks the UI thread, so one timer task reads one app and input can run between them.
  const scanMarkers = (inventory: readonly AppRecord[]) => {
    timers.clearTimeout(markerTimer);
    const results = loadMarkerResults();
    const candidates = inventory.filter(isMarkerCandidate);
    const candidateIds = new Set(candidates.map(({ id }) => id));
    const removedIds = [...results.keys()].filter((id) => !candidateIds.has(id));
    removedIds.forEach((id) => results.delete(id));
    const unread = candidates.filter((app) => results.get(app.id)?.revision !== appRevision(app));
    markerResultsChanged = markerResultsChanged || removedIds.length > 0;
    let appsChanged = false;
    const readNext = (index: number) => {
      const app = unread[index];
      if (!app) {
        saveMarkerResults(results);
        if (appsChanged) {
          publishInventory(inventory);
        }
        return;
      }
      const metadata = platform.readMetadata(app.id);
      const previous = results.get(app.id);
      const marked = !!metadata && hasTizenForgeMarker(app, metadata);
      appsChanged = appsChanged || marked !== !!previous?.marked;
      if (metadata) {
        markerResultsChanged = true;
        results.set(app.id, { marked, revision: appRevision(app) });
      } else if (previous) {
        // The saved result is for another revision. Without a result, the next discovery tries again.
        markerResultsChanged = true;
        results.delete(app.id);
      }
      markerTimer = timers.setTimeout(() => readNext(index + 1), 0);
    };
    if (unread.length) {
      markerTimer = timers.setTimeout(() => readNext(0), 0);
    } else {
      saveMarkerResults(results);
    }
  };
  const service: AppsService = {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    subscribeDiscovery(listener) {
      discoveryListeners.add(listener);
      return () => {
        discoveryListeners.delete(listener);
      };
    },
    restore() {
      if (disposed || store.getSnapshot().ready) {
        return;
      }
      try {
        const value: unknown = JSON.parse(storage.getItem(CACHE_KEY) || "[]");
        if (!Array.isArray(value) || value.length > MAX_CACHED_APPS) {
          return;
        }
        const cached = (value as unknown[])
          .filter(
            (app): app is Required<Pick<InstalledApp, "id" | "name" | "icon">> & Pick<InstalledApp, "sideloaded"> =>
              !!app &&
              typeof app === "object" &&
              typeof (app as InstalledApp).id === "string" &&
              !!(app as InstalledApp).id &&
              typeof (app as InstalledApp).name === "string" &&
              !!(app as InstalledApp).name &&
              typeof (app as InstalledApp).icon === "string",
          )
          .map(({ id, name, icon, sideloaded }) => ({
            id,
            name,
            icon,
            ...(sideloaded === true ? { sideloaded } : {}),
          }));
        const previous = store.getSnapshot();
        publish(cached, previous.inventory, previous.realIds, false);
      } catch {
        // Cached labels are optional. Discovery failure must not remove favourites.
      }
    },
    load(done) {
      if (disposed) {
        done?.(false);
        return;
      }
      pending?.();
      let active = true;
      let cancelRead = () => {};
      const cancel = () => {
        if (!active) {
          return;
        }
        active = false;
        cancelRead();
        done?.(false);
      };
      pending = cancel;
      const finish = (records: unknown) => {
        if (!active || disposed) {
          return;
        }
        active = false;
        if (pending === cancel) {
          pending = undefined;
        }
        const inventory = appRecords(records);
        if (!inventory) {
          done?.(false);
          return;
        }
        publishInventory(inventory);
        // Returning from another app can carry new playback data without an inventory change.
        if (!disposed) {
          [...discoveryListeners].forEach((listener) => listener());
        }
        if (!disposed) {
          scanMarkers(inventory);
        }
        done?.(!disposed);
      };
      cancelRead = platform.readInstalled(finish);
      if (!active) {
        cancelRead();
      }
    },
    byId(id) {
      const snapshot = store.getSnapshot();
      const found = snapshot.all.find((app) => app.id === id);
      return found || (snapshot.ready ? null : Object.freeze({ id, name: id, icon: "" }));
    },
    watcherIds: (id) => watcherIds(store.getSnapshot().all.find((app) => app.id === id) || { id }),
    defaultHome() {
      const picked = new Set<string>();
      config.DEFAULT_HOME_APPS.forEach((prefix) => {
        store.getSnapshot().all.forEach((app) => {
          if (app.name.toLowerCase().startsWith(prefix)) {
            picked.add(app.id);
          }
        });
      });
      return [config.FIREPLACE_ID, ...picked];
    },
    launch(app) {
      if (!disposed) {
        platform.launch(app, () => service.load());
      }
    },
    openStore() {
      if (!disposed) {
        platform.openStore();
      }
    },
    playFireplace() {
      if (!disposed) {
        platform.playFireplace(store.getSnapshot().all);
      }
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        pending?.();
        pending = undefined;
        timers.clearTimeout(markerTimer);
        discoveryListeners.clear();
        platform.dispose();
      }
    },
  };
  return service;
};
