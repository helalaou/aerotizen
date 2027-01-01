import { Cable, Clock, Download, History, Image, Languages, LayoutGrid, Palette, RefreshCw, Tv } from "lucide-preact";
import { useEffect } from "preact/hooks";

import type { HomeRoutingReceipt } from "../../../contracts/homeControl";
import type { LauncherComputerPart, LauncherInstallStatus, LauncherUpdateCheck } from "../../../contracts/updates";
import { Wordmark } from "../../../shared/components/Wordmark/Wordmark";
import { useStore } from "../../../shared/hooks/useStore";
import type { MessageKey } from "../../../shared/i18n/catalogues";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { Icon } from "../../../shared/icons/Icon/Icon";
import { ChoiceOption } from "../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../components/ControlGroup/ControlGroup";
import { SettingsHint } from "../../components/SettingsHint/SettingsHint";
import { useSettingsEnvironment } from "../../hooks/useSettingsEnvironment";
import { HomeButtonReset } from "../HomeButtonReset/HomeButtonReset";

import styles from "./AboutSettings.module.css";

const updateCommand = "aerotizen update launcher";
// The first version whose browser can unpack an update.
const MINIMUM_TIZEN_VERSION = "6.5";
const projectUrl = "github.com/helalaou/aerotizen";
const FEATURES = [
  { id: "themes", icon: Palette },
  { id: "wallpapers", icon: Image },
  { id: "apps", icon: LayoutGrid },
  { id: "continue", icon: History },
  { id: "inputs", icon: Cable },
  { id: "clock", icon: Clock },
  { id: "tv", icon: Tv },
  { id: "languages", icon: Languages },
] as const;
const CHECK_MESSAGES: Readonly<Record<LauncherUpdateCheck, MessageKey | null>> = {
  idle: null,
  checking: "settings.about.checking",
  current: "settings.about.upToDate",
  failed: "settings.about.checkFailed",
};
const INSTALL_MESSAGES: Readonly<Record<LauncherInstallStatus, MessageKey | null>> = {
  unsupported: "settings.about.cannotInstall",
  ready: null,
  installing: "settings.about.installing",
  needsComputer: "settings.about.needsComputer",
  failed: "settings.about.installFailed",
  reverted: "settings.about.updateReverted",
};
const COMPUTER_CHANGE_MESSAGES: Readonly<Record<LauncherComputerPart, MessageKey>> = {
  permissions: "settings.about.needsPermissions",
  service: "settings.about.needsService",
};
const TV_INSTALL_STATUSES: readonly LauncherInstallStatus[] = ["ready", "installing"];

interface Props {
  active: boolean;
  homeControl?: HomeRoutingReceipt;
}

export const AboutSettings = ({ active, homeControl }: Props) => {
  const { updates, drawer } = useSettingsEnvironment();
  const { t } = useTranslation();
  const { check, computerChanges, install, installedVersion, latestVersion, releaseNotes, unread } = useStore(updates);
  const checkMessage = CHECK_MESSAGES[check];
  const { tizenVersion } = updates;
  const isOlderTv =
    install === "unsupported" && tizenVersion !== null && parseFloat(tizenVersion) < parseFloat(MINIMUM_TIZEN_VERSION);
  const installMessage = isOlderTv ? "settings.about.needsNewerTizen" : INSTALL_MESSAGES[install];
  const installMessages = computerChanges.length
    ? computerChanges.map((part) => COMPUTER_CHANGE_MESSAGES[part])
    : [installMessage].filter((message) => message !== null);
  const state = useStore(drawer);
  useEffect(() => {
    // Reopening Settings can collapse the drawer before this effect runs.
    if (active && unread && state.category === "about" && state.expanded && drawer.getSnapshot() === state) {
      updates.acknowledge();
    }
  }, [active, drawer, state, unread, updates]);
  return (
    <>
      {homeControl && homeControl.mode !== "watcher" && <HomeButtonReset receipt={homeControl} />}
      <header class={styles.header}>
        <div>
          <Wordmark class={styles.wordmark} />
          <p class={styles.version}>{t("settings.about.installedVersion", { version: installedVersion })}</p>
        </div>
        <div class={styles.check} data-settings-field-controls>
          <ChoiceOption
            id="about:check-updates"
            inline
            busy={check === "checking"}
            disabled={check === "checking"}
            onSelect={updates.checkNow}
          >
            <span class={styles.actionLabel}>
              <Icon icon={RefreshCw} class={styles.actionIcon} />
              {t("settings.about.checkForUpdates")}
            </span>
          </ChoiceOption>
          <SettingsHint class={styles.checkStatus} role="status" data-update-check={check} aria-hidden={!checkMessage}>
            {checkMessage && t(checkMessage)}
          </SettingsHint>
        </div>
      </header>
      {latestVersion && (
        <div class={styles.update} data-launcher-update>
          <h4 class={styles.updateTitle}>{t("settings.about.updateVersion", { version: latestVersion })}</h4>
          {releaseNotes.length > 0 && (
            <div class={styles.releaseNotes} data-release-notes>
              <h5 class={styles.notesTitle}>{t("settings.about.whatsNew")}</h5>
              <ul class={styles.list}>
                {releaseNotes.map((note, index) => (
                  <li key={index} class={styles.listItem}>
                    {note}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {install !== "unsupported" && (
            <ControlGroup id="about-install-update">
              <ChoiceOption
                id="about:install-update"
                fill
                inline
                busy={install === "installing"}
                // It stays when the update needs a computer, so the remote keeps its place.
                disabled={install === "installing" || install === "needsComputer"}
                onSelect={updates.install}
              >
                <span class={styles.actionLabel}>
                  <Icon icon={Download} class={styles.actionIcon} />
                  {t("settings.about.installUpdate")}
                </span>
              </ChoiceOption>
            </ControlGroup>
          )}
          {installMessages.length > 0 && (
            <SettingsHint class={styles.installStatus} role="status" data-update-install={install}>
              {installMessages
                .map((message) => t(message, { required: MINIMUM_TIZEN_VERSION, version: tizenVersion ?? "" }))
                .join(" ")}
            </SettingsHint>
          )}
          {!TV_INSTALL_STATUSES.includes(install) && (
            <SettingsHint class={styles.command} data-update-command>
              {t("settings.about.runOnComputer")}
              <code>{updateCommand}</code>
            </SettingsHint>
          )}
        </div>
      )}
      <div class={styles.info}>
        <p class={styles.lead}>{t("settings.about.tagline")}</p>
        <ul class={styles.features} data-about-features>
          {FEATURES.map(({ id, icon }) => (
            <li key={id} class={styles.feature}>
              <Icon icon={icon} class={styles.featureIcon} />
              <span>{t(`settings.about.feature.${id}`)}</span>
            </li>
          ))}
        </ul>
        <dl class={styles.facts} data-about-facts>
          <dt class={styles.term}>{t("settings.about.licenseLabel")}</dt>
          <dd class={styles.definition}>{t("settings.about.licenseValue")}</dd>
          <dt class={styles.term}>{t("settings.about.madeByLabel")}</dt>
          <dd class={styles.definition}>{t("settings.about.madeByValue")}</dd>
          <dt class={styles.term}>{t("settings.about.project")}</dt>
          <dd class={styles.definition}>
            <code>{projectUrl}</code>
          </dd>
          <dt class={styles.term}>{t("settings.about.feedbackLabel")}</dt>
          <dd class={styles.definition}>{t("settings.about.feedbackValue")}</dd>
        </dl>
        <p class={styles.community}>{t("settings.about.community")}</p>
      </div>
    </>
  );
};
