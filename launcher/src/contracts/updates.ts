import type { Store } from "../shared/state/createStore";

export type LauncherUpdateCheck = "idle" | "checking" | "current" | "failed";

// "reverted" means the update was installed but didn't start, so the TV went back to the installed launcher.
export type LauncherInstallStatus = "unsupported" | "ready" | "installing" | "needsComputer" | "failed" | "reverted";

// Parts of the launcher that only a computer can install.
export type LauncherComputerPart = "permissions" | "service";

export type LauncherInstallResult =
  | { readonly status: "restarting" }
  // An empty list means the reason has no message of its own.
  | { readonly status: "needsComputer"; readonly changes: readonly LauncherComputerPart[] };

export interface LauncherInstaller {
  // The last version that didn't start on this TV.
  readonly failedVersion: string | null;
  install(version: string): Promise<LauncherInstallResult>;
}

export interface LauncherUpdateSnapshot {
  // Result of the last check started from Settings. Background checks stay silent.
  readonly check: LauncherUpdateCheck;
  // Why the update needs a computer.
  readonly computerChanges: readonly LauncherComputerPart[];
  readonly install: LauncherInstallStatus;
  readonly installedVersion: string;
  readonly latestVersion: string | null;
  readonly releaseNotes: readonly string[];
  readonly unread: boolean;
}

export interface LauncherUpdateNotice extends Store<LauncherUpdateSnapshot> {
  acknowledge(): void;
  checkNow(): void;
  install(): void;
  // Tells people with an older TV why it can't install updates itself.
  readonly tizenVersion: string | null;
}
