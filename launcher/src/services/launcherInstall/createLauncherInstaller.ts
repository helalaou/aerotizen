import type { LauncherInstallPlatform } from "../../contracts/launcherInstall";
import type { LauncherComputerPart, LauncherInstaller } from "../../contracts/updates";
import { RELEASE_MANIFEST as MANIFEST, RELEASE_SIGNATURE as SIGNATURE } from "../../shared/serviceUpdate";
import type { StoredLauncher } from "../../shared/storedLauncher";
import { isNewerVersion, isVersion } from "../../shared/versions";

import { readPackage } from "./readPackage";

const RELEASES = "https://github.com/helalaou/aerotizen/releases/download/launcher-v";
const MANIFEST_SCHEMA = 1;
const COMPUTER_PARTS: readonly LauncherComputerPart[] = ["permissions", "service"];
const START_PAGE = "index.html";
const SHA256 = /^[0-9a-f]{64}$/;

const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

const readManifest = (data: ArrayBuffer, version: string) => {
  const manifest = JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>;
  const { min_installed: minInstalled, min_installed_version: minInstalledVersion, sha256 } = manifest;
  if (
    manifest.schema_version !== MANIFEST_SCHEMA ||
    manifest.version !== version ||
    typeof sha256 !== "string" ||
    !SHA256.test(sha256)
  ) {
    throw new Error("The release manifest is invalid");
  }
  const partVersions = (minInstalled ?? {}) as Partial<Record<LauncherComputerPart, unknown>>;
  return { minInstalledVersion, partVersions, sha256, service: !!manifest.service_files };
};

export const createLauncherInstaller = (
  platform: LauncherInstallPlatform,
  runningVersion: string,
): LauncherInstaller => {
  const storedAtStartup = platform.readStored();
  let starting: Promise<void> | undefined;
  // Without a record, a stored copy may still be in use: the TV can fail to read the record.
  if (storedAtStartup?.service) {
    // The TV can start the two processes in either order. A service failure at boot
    // must also send an already running stored page back to the installed pair.
    const storedPage = platform.page === storedAtStartup.page;
    const expected = storedAtStartup.failed ? null : storedAtStartup.version;
    starting = platform
      .waitForService()
      .then(() => platform.activateService(expected))
      .then(
        () => {
          if (platform.readStored()?.version === storedAtStartup.version) {
            platform.files.removeOthers(expected);
          }
        },
        () => {
          const latest = platform.readStored();
          if (storedPage && latest?.version === storedAtStartup.version && latest.failed) {
            platform.openPage(storedAtStartup.installedPage);
          }
        },
      );
  } else if (storedAtStartup) {
    platform.files.removeOthers(storedAtStartup.failed ? null : storedAtStartup.version);
  }

  return {
    failedVersion: storedAtStartup?.failed ? storedAtStartup.version : null,
    async install(version) {
      await starting;
      const stored = platform.readStored();
      const runsStored = stored !== null && platform.page === stored.page;
      if (!runsStored && !platform.isInstalledPage()) {
        throw new Error("Could not identify the installed launcher");
      }
      // The installed page opens the stored copy, and still owns the permissions and the service loader.
      const installedVersion = runsStored ? stored.installedVersion : runningVersion;
      const installedPage = runsStored ? stored.installedPage : platform.page;
      const installedAt = platform.installedAt();
      if (Number.isNaN(installedAt)) {
        throw new Error("The TV does not say when the launcher was installed");
      }
      const release = RELEASES + version + "/";
      const [manifestData, signature] = await Promise.all([
        platform.download(release + MANIFEST),
        platform.download(release + SIGNATURE),
      ]);
      // Nothing in the manifest can be trusted before this, including the checksum.
      if (!(await platform.verify(manifestData, signature))) {
        throw new Error("The release manifest has the wrong signature");
      }
      const manifest = readManifest(manifestData, version);
      const isMissing = (required: unknown) => isVersion(required) && isNewerVersion(required, installedVersion);
      const changes = COMPUTER_PARTS.filter((part) => isMissing(manifest.partVersions[part]));
      // A release without this field was not made for updating from the TV.
      if (changes.length || !isVersion(manifest.minInstalledVersion) || isMissing(manifest.minInstalledVersion)) {
        return { status: "needsComputer", changes };
      }
      const data = await platform.download(release + "aerotizen-launcher-" + version + ".wgt");
      if (toHex(await platform.digest(data)) !== manifest.sha256) {
        throw new Error("The download does not match its checksum");
      }
      const files = await readPackage(data, platform.decompress);
      if (!files.some(({ name }) => name === START_PAGE)) {
        throw new Error("The package has no start page");
      }
      const payload = manifest.service
        ? [
            ...files,
            { name: MANIFEST, data: new Uint8Array(manifestData) },
            { name: SIGNATURE, data: new Uint8Array(signature) },
          ]
        : files;
      const { folder, uri } = await platform.files.save(version, payload);
      const next: StoredLauncher = {
        ...(manifest.service ? { service: true } : {}),
        version,
        page: uri + "/" + START_PAGE,
        pageFile: folder + "/" + START_PAGE,
        installedAt,
        installedVersion,
        installedPage,
        failed: false,
        unconfirmedStarts: 0,
        updatedFrom: runningVersion,
      };
      if (manifest.service) {
        try {
          await platform.waitForService();
        } catch {
          return { status: "needsComputer", changes: ["service"] };
        }
        await platform.whenVisible();
      }
      platform.saveStored(next);
      if (manifest.service) {
        try {
          await platform.activateService(version);
        } catch {
          // A lost acknowledgement can mean the new Watcher is already running.
          platform.saveStored(runsStored ? stored : { ...next, failed: true });
          await platform.activateService(runsStored && stored.service ? stored.version : null);
          return { status: "needsComputer", changes: ["service"] };
        }
      }
      platform.openPage(installedPage);
      return { status: "restarting" };
    },
  };
};
