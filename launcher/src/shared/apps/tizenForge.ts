import type { AppMetadata, AppRecord } from "../../contracts/apps";

// TizenForge wraps an Android app in a Tizen package and records the Android package name here.
const APK_PACKAGE_METADATA = "http://tizenforge.github.io/metadata/apk.package";

// A wrapper uses the Android package name for both its Tizen app ID and its package ID.
export const isTizenForgeCandidate = (app: AppRecord) => app.show !== false && app.packageId === app.id;

export const hasTizenForgeMarker = (app: AppRecord, metadata: readonly AppMetadata[]) =>
  metadata.some(({ key, value }) => key === APK_PACKAGE_METADATA && value === app.packageId);
