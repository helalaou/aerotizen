export const LAUNCHER_APP_ID = "DclHome001.Home";
export const LOOPBACK_HOST = "127.0.0.1";
export const SAMSUNG_API_PORT = 8001;
export const SAMSUNG_INFO_PATH = "/api/v2/";
export const SAMSUNG_APPLICATIONS_PATH = "/api/v2/applications/";
export const PLATFORM_VERSION_CAPABILITY = "http://tizen.org/feature/platform.version";
export const WATCHER_PORT = 47790;
export const HOME_OVERLAY_QUERY_NAME = "overlay";
export const HOME_OVERLAY_QUERY_VALUE = "1";

const LEGACY_HOME_PLATFORM_VERSIONS = [5.0, 5.5];
export const legacyHomePlatform = (version: number) => LEGACY_HOME_PLATFORM_VERSIONS.indexOf(version) !== -1;
