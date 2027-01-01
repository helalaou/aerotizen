import * as fs from "fs";

import { RELEASE_MANIFEST, RELEASE_SIGNATURE } from "../shared/serviceUpdate";
import { isNewerVersion, isVersion } from "../shared/versions";

// Lazy import keeps the installed Watcher usable on older runtimes without crypto.
export const verifyService = (folder: string, version: string, installed: string, key: string) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Optional on legacy TVs.
  const crypto = require("crypto") as typeof import("crypto");
  const data = fs.readFileSync(folder + RELEASE_MANIFEST);
  const signature = fs.readFileSync(folder + RELEASE_SIGNATURE);
  const verifier = crypto.createVerify("SHA256");
  verifier.update(data);
  if (!verifier.verify({ key, dsaEncoding: "ieee-p1363" }, signature)) {
    throw new Error("Invalid release signature");
  }
  const manifest = JSON.parse(data.toString("utf8")) as {
    schema_version?: number;
    version?: string;
    min_installed_version?: string;
    service_files?: Record<string, string>;
  };
  const files = manifest.service_files;
  if (
    manifest.schema_version !== 1 ||
    manifest.version !== version ||
    !isVersion(manifest.min_installed_version) ||
    isNewerVersion(manifest.min_installed_version, installed) ||
    !files ||
    !files["service/index.js"]
  ) {
    throw new Error("Incompatible Watcher");
  }
  // Check the directory too. An extra extensionless module would shadow a verified .js import.
  if (fs.existsSync(folder + "js/build-info")) {
    throw new Error("Unexpected build metadata");
  }
  const names = fs.readdirSync(folder + "service").map((name) => "service/" + name);
  names.push("js/build-info.js");
  if (names.length !== Object.keys(files).length) {
    throw new Error("Incomplete service");
  }
  for (const name of names) {
    if (name !== "js/build-info.js" && !/^service\/[a-z0-9-]+\.js$/.test(name)) {
      throw new Error("Unexpected module");
    }
    if (
      crypto
        .createHash("sha256")
        .update(fs.readFileSync(folder + name))
        .digest("hex") !== files[name]
    ) {
      throw new Error("Invalid service file");
    }
  }
};
