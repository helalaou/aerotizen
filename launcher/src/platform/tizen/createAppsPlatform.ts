import type { AppHandoff, AppMetadata, AppsConfig, AppsPlatform } from "../../contracts/apps";
import type { InstalledApp } from "../../contracts/launcher";
import { shortAppName } from "../../shared/apps/appNames";
import type { Translate } from "../../shared/i18n/createTranslations";

const VIEW_OPERATION = "http://tizen.org/appcontrol/operation/view";
const STORE_MAIN_CONTROL_DATA = [{ key: "Sub_Menu", values: ["main"] }] as const;

export interface AppsTizen {
  application?: {
    getAppMetaData?(id: string): unknown;
    getAppsInfo(done: (records: unknown) => void, failed: () => void): void;
    launch(id: string, done: (() => void) | null, failed: (error?: unknown) => void): void;
    launchAppControl(control: unknown, id: string, done: (() => void) | null, failed: (error?: unknown) => void): void;
  };
  ApplicationControl?: new (operation: string, uri?: null, mime?: null, category?: null, data?: unknown[]) => unknown;
  ApplicationControlData?: new (key: string, values: string[]) => unknown;
  systeminfo?: { getCapability(key: string): string };
}

interface AppsHost {
  AeroDiagnostics?: {
    captureError(event: string, error: unknown, data: Record<string, unknown>): void;
    flush?(): void;
    record(event: string, data: Record<string, unknown>): string | null;
  };
  AeroTizen: {
    config: AppsConfig;
    homewatch: AppHandoff;
    tizen?: AppsTizen | null;
    toast(message: string): void;
    translate: Translate;
  };
  Fireplace?: { open(): void };
}

const cancelled = (error: unknown) =>
  !!error && typeof error === "object" && "cancelled" in error && error.cancelled === true;

const isAppMetadata = (entry: unknown): entry is AppMetadata =>
  !!entry &&
  typeof entry === "object" &&
  "key" in entry &&
  "value" in entry &&
  typeof entry.key === "string" &&
  typeof entry.value === "string";

const isSamsungYouTube = (app: InstalledApp) => !app.sideloaded && /^youtube$/i.test(app.name.trim());

export const createAppsPlatform = (host: AppsHost): AppsPlatform => {
  const runtime = host.AeroTizen;
  const config = runtime.config;
  const tizen = runtime.tizen;
  const application = tizen?.application;
  let disposed = false;
  let handoffPending = false;
  const openFireplace = () => host.Fireplace?.open();
  const notify: Translate = (key, values) => {
    const message = runtime.translate(key, values);
    runtime.toast(message);
    return message;
  };
  const prepareWatch = (id: string, ready: () => void, failed: (error?: unknown) => void) => {
    if (disposed) {
      return;
    }
    if (!runtime.homewatch.prepareAppLaunch) {
      runtime.homewatch.watch(id);
      ready();
      return;
    }
    if (handoffPending) {
      return;
    }
    handoffPending = true;
    runtime.homewatch.prepareAppLaunch(
      id,
      () => {
        handoffPending = false;
        if (!disposed) {
          ready();
        }
      },
      (error) => {
        handoffPending = false;
        if (!disposed && !cancelled(error)) {
          failed(error);
        }
      },
    );
  };
  const readMetadata = (id: string): readonly AppMetadata[] | null => {
    try {
      const metadata = application?.getAppMetaData?.(id);
      return Array.isArray(metadata) ? (metadata as unknown[]).filter(isAppMetadata) : null;
    } catch {
      // Older TVs may deny metadata reads for another app.
      return null;
    }
  };
  const hbbtvLink = (id: string) =>
    readMetadata(id)?.find(({ key, value }) => key === config.HBBTV_LINK_METADATA && value.trim())?.value || "";
  const reportsYouTubeVisibility = () => {
    try {
      const version = parseFloat(tizen?.systeminfo?.getCapability("http://tizen.org/feature/platform.version") || "");
      // Measured on a Tizen 5.5 TU8079: YouTube reports itself visible under its store ID.
      return version === 5.5 || version >= 10;
    } catch {
      return false;
    }
  };
  const control = (operation: string, data: readonly { key: string; values: readonly string[] }[]) => {
    if (!tizen?.ApplicationControl || !tizen.ApplicationControlData) {
      throw new Error("AppControl is unavailable");
    }
    const Data = tizen.ApplicationControlData;
    return new tizen.ApplicationControl(
      operation,
      null,
      null,
      null,
      data.map((entry) => new Data(entry.key, [...entry.values])),
    );
  };
  return {
    cacheInventory: !!application,
    readInstalled(done) {
      if (disposed) {
        return () => {};
      }
      let active = true;
      const finish = (records: unknown) => {
        if (active && !disposed) {
          active = false;
          done(records);
        }
      };
      try {
        if (application?.getAppsInfo) {
          application.getAppsInfo(finish, () => finish(null));
        } else {
          finish(null);
        }
      } catch {
        finish(null);
      }
      return () => {
        active = false;
      };
    },
    readMetadata: (id) => (disposed ? null : readMetadata(id)),
    launch(app: InstalledApp, refresh) {
      if (disposed) {
        return;
      }
      const log = host.AeroDiagnostics;
      const operation = log?.record("app.launch_requested", { app_id: app.id }) || null;
      const outcome = (status: string, error?: unknown) => {
        if (!log || disposed) {
          return;
        }
        const data = { app_id: app.id, operation_id: operation, status };
        if (error) {
          log.captureError("app.launch_failed", error, data);
        } else {
          log.record("app.launch_" + status, data);
        }
        log.flush?.();
      };
      const label = shortAppName(app.name);
      const accepted = () => outcome("accepted");
      const failed = (error?: unknown) => {
        if (disposed) {
          return;
        }
        outcome("failed", error || { name: "LaunchError", message: "Launch denied" });
        notify("apps.openFailed", { name: label });
        refresh();
      };
      if (!application) {
        outcome("unavailable");
        notify("apps.wouldOpen", { name: label });
        return;
      }
      const link = hbbtvLink(app.id);
      if (link) {
        try {
          const request = control("http://tizen.org/appcontrol/operation/default", [
            { key: "tizenid", values: [app.id] },
            { key: "hbbtv", values: [link] },
            { key: "deeplink", values: ["true"] },
          ]);
          prepareWatch(
            config.HBBTV_APP_ID,
            () => {
              try {
                application.launchAppControl(request, config.HBBTV_APP_ID, accepted, failed);
              } catch (error) {
                failed(error);
              }
            },
            failed,
          );
        } catch (error) {
          failed(error);
        }
        return;
      }
      if (isSamsungYouTube(app) && runtime.homewatch.suspendForExternal && !reportsYouTubeVisibility()) {
        const youtubeFailed = (reason?: unknown, detail?: string, error?: unknown) => {
          if (disposed || cancelled(reason)) {
            return;
          }
          outcome("failed", error || { name: "HandoffError", message: reason || "Launch failed" });
          runtime.homewatch.resume?.();
          notify("apps.openFailedDetail", { name: label, reason: detail || "" });
          refresh();
        };
        runtime.homewatch.suspendForExternal(() => {
          if (disposed) {
            return;
          }
          try {
            application.launch(app.id, accepted, (error) =>
              youtubeFailed("launch denied", runtime.translate("handoff.launchDenied"), error),
            );
          } catch (error) {
            youtubeFailed("launch failed", runtime.translate("handoff.launchFailed"), error);
          }
        }, youtubeFailed);
        return;
      }
      prepareWatch(
        app.id,
        () => {
          try {
            application.launch(app.id, accepted, failed);
          } catch (error) {
            failed(error);
          }
        },
        failed,
      );
    },
    openStore() {
      if (disposed) {
        return;
      }
      if (!application) {
        notify("apps.wouldOpenStore");
        return;
      }
      const ids = [...config.STORE_APP_IDS];
      const next = () => {
        if (disposed) {
          return;
        }
        const id = ids.shift();
        if (!id) {
          notify("apps.storeFailed");
          return;
        }
        prepareWatch(
          id,
          () => {
            try {
              application.launchAppControl(control(VIEW_OPERATION, STORE_MAIN_CONTROL_DATA), id, null, next);
            } catch {
              next();
            }
          },
          next,
        );
      };
      next();
    },
    playFireplace(apps) {
      if (disposed) {
        return;
      }
      const youtube = apps.find(isSamsungYouTube);
      if (!application || !youtube) {
        openFireplace();
        return;
      }
      const fallback = () => {
        if (!disposed) {
          openFireplace();
        }
      };
      prepareWatch(
        youtube.id,
        () => {
          try {
            const request = control(VIEW_OPERATION, [
              { key: "PAYLOAD", values: [JSON.stringify({ values: "v=" + config.FIREPLACE_VIDEO })] },
            ]);
            application.launchAppControl(request, youtube.id, null, fallback);
          } catch {
            fallback();
          }
        },
        fallback,
      );
    },
    dispose() {
      disposed = true;
      handoffPending = false;
    },
  };
};
