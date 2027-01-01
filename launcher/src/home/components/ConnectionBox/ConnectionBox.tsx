import { CircleCheck, CircleX, LoaderCircle, Network } from "lucide-preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { FIXED_NAMES } from "../../../shared/fixedNames";
import { useStore } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { Icon } from "../../../shared/icons/Icon/Icon";
import { useInputScope } from "../../../shared/input/useInputScope";
import { focusControl } from "../../../shared/navigation/focusControl";
import {
  formatSpeed,
  getInternetState,
  getSignalLabelKey,
  getSpeedVerdictKey,
} from "../../../status/presentation/connection";
import { getNetworkPresentation } from "../../../status/presentation/network";
import { NETWORK_KEY } from "../../homeControls";
import type { HomeEnvironment } from "../../types";

import styles from "./ConnectionBox.module.css";

const TITLE_ID = "connection-title";
const BOX_WIDTH_PX = 490;
const ICON_GAP_PX = 14;
const SCREEN_MARGIN_PX = 24;
const TAB_KEY_CODE = 9;
const WAITING = "–";
const INTERNET_STATES = {
  checking: { icon: Network, labelKey: "connection.checking" },
  offline: { icon: CircleX, labelKey: "connection.offline" },
  online: { icon: CircleCheck, labelKey: "connection.online" },
  unknown: { icon: Network, labelKey: "connection.onNetwork" },
} as const;

export const ConnectionBox = ({ env }: { env: HomeEnvironment }) => {
  const { language, rtl, t } = useTranslation();
  const { connectionTest } = env.runtime;
  const network = useStore(env.status.network);
  const result = useStore(connectionTest);
  const { speedTestAutomatic } = useStore(env.settings);
  const [testing, setTesting] = useState(speedTestAutomatic);
  const testButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState({ left: "0px", top: "0px" });
  const internet = getInternetState(result, network);
  const signalKey =
    network.kind === "wifi" && network.strength !== null
      ? getSignalLabelKey(getNetworkPresentation(network).symbol)
      : undefined;
  const { downloadMbps, uploadMbps } = result;
  // Keep the download row busy while the test finds a server.
  const pendingSpeed = internet === "checking" ? "download" : result.measuring;
  const retry = testing && result.serversUnavailable && internet !== "offline";
  const showSpeed = testing && !retry && (internet === "checking" || internet === "online");
  const titleKey = retry && internet === "unknown" ? "connection.unverified" : INTERNET_STATES[internet].labelKey;

  const startTest = () => {
    if (testing) {
      focusControl(closeButton.current);
      connectionTest.start();
      return;
    }
    setTesting(true);
  };

  useInputScope({
    modal: true,
    handle({ action, code, phase }) {
      if (phase === "up") {
        return "native";
      }
      if (action === "confirm" && testButton.current && document.activeElement === testButton.current) {
        startTest();
        return "handled";
      }
      if (action === "confirm" || action === "back" || code === TAB_KEY_CODE) {
        env.dismiss();
        return "handled";
      }
      if (action === "up" || action === "down") {
        focusControl(action === "up" && testButton.current ? testButton.current : closeButton.current);
      }
      return action ? "handled" : "native";
    },
  });
  // A cable or Wi-Fi change while the box is open needs a new answer.
  useLayoutEffect(() => {
    if (testing) {
      connectionTest.start();
    } else {
      connectionTest.readTv();
    }
    return connectionTest.stop;
  }, [connectionTest, network.kind, testing]);
  useLayoutEffect(() => {
    focusControl(closeButton.current);
  }, [testing]);
  useLayoutEffect(() => {
    const icon = env.nodes.get(NETWORK_KEY)?.getBoundingClientRect();
    if (!icon) {
      return;
    }
    const left = rtl ? icon.right - BOX_WIDTH_PX : icon.left;
    const furthestLeft = window.innerWidth - BOX_WIDTH_PX - SCREEN_MARGIN_PX;
    setPosition({
      left: Math.max(SCREEN_MARGIN_PX, Math.min(furthestLeft, left)) + "px",
      top: icon.bottom + ICON_GAP_PX + "px",
    });
  }, [env, rtl]);

  const speedValue = (direction: "download" | "upload", megabits: number | null) => {
    if (pendingSpeed === direction) {
      return <Icon icon={LoaderCircle} class={styles.spinner} label={t("connection.measuring")} />;
    }
    if (megabits !== null) {
      return t("connection.mbps", { speed: formatSpeed(megabits, language) });
    }
    return t("settings.tv.notAvailable");
  };
  return (
    <>
      <div class={styles.outside} data-connection-outside aria-hidden="true" onClick={env.dismiss} />
      <section
        class={styles.box}
        style={{ ...position, width: BOX_WIDTH_PX + "px" }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        data-connection-box
        data-internet={internet}
      >
        <h2 id={TITLE_ID} class={styles.title} aria-live="polite">
          <Icon icon={INTERNET_STATES[internet].icon} class={styles.state} />
          <span>{t(titleKey)}</span>
        </h2>
        {internet === "offline" && (
          <p class={styles.advice}>
            {t(network.kind === "offline" ? "connection.connectTv" : "connection.checkRouter")}
          </p>
        )}
        {retry && (
          <p class={styles.advice} role="status">
            {t("connection.testUnavailable")}
          </p>
        )}
        <dl class={styles.facts}>
          {(network.kind === "wifi" || network.kind === "ethernet") && (
            <>
              <dt class={styles.term}>{t("settings.tv.connection")}</dt>
              <dd class={styles.value}>{network.kind === "wifi" ? FIXED_NAMES.wifi : t("network.ethernet")}</dd>
            </>
          )}
          {signalKey && (
            <>
              <dt class={styles.term}>{t("connection.signal")}</dt>
              <dd class={styles.value}>{t(signalKey)}</dd>
            </>
          )}
          {showSpeed && (
            <>
              <dt class={styles.term}>{t("connection.speed")}</dt>
              <dd class={styles.value} data-connection-speed="download">
                <bdi>{speedValue("download", downloadMbps)}</bdi>
              </dd>
              <dt class={styles.term}>{t("connection.uploadSpeed")}</dt>
              <dd class={styles.value} data-connection-speed="upload">
                <bdi>{pendingSpeed === "download" ? WAITING : speedValue("upload", uploadMbps)}</bdi>
              </dd>
            </>
          )}
        </dl>
        {showSpeed && (
          <p class={styles.verdict} data-connection-verdict>
            {pendingSpeed !== "download" && downloadMbps !== null && t(getSpeedVerdictKey(downloadMbps))}
          </p>
        )}
        {(!testing || retry) && network.kind !== "offline" && (
          <button ref={testButton} type="button" class={styles.button} onClick={startTest}>
            {t(retry ? "connection.retry" : "connection.speedTest")}
          </button>
        )}
        <button ref={closeButton} type="button" class={styles.button} onClick={env.dismiss}>
          {t("update.dismiss")}
        </button>
      </section>
    </>
  );
};
