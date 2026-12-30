import { useEffect, useRef, useState } from "preact/hooks";

import type { HomeControlReply, HomeRoutingReceipt } from "../../../contracts/homeControl";
import type { MessageKey } from "../../../shared/i18n/catalogues";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { ChoiceOption } from "../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../components/SettingsField/SettingsField";
import { SettingsHint } from "../../components/SettingsHint/SettingsHint";
import { useSettingsEnvironment } from "../../hooks/useSettingsEnvironment";

import styles from "./HomeButtonReset.module.css";

const restoreCommand = "aerotizen home restore";

type Phase = "ready" | "confirm" | "resetting" | "done" | "changed" | "failed" | "unavailable";
interface State {
  readonly phase: Phase;
  readonly receipt: HomeRoutingReceipt;
}

const STATUS_MESSAGES: Readonly<Partial<Record<Phase, MessageKey>>> = {
  confirm: "settings.homeButton.confirmHint",
  done: "settings.homeButton.done",
  changed: "settings.homeButton.changed",
  failed: "settings.homeButton.failed",
  unavailable: "settings.homeButton.unavailable",
};

// Native Home and an interrupted handoff carry a computer's transaction. The CLI needs it to restore
// the startup settings, so only that computer can turn them off.
const fromComputer = (receipt: HomeRoutingReceipt) =>
  receipt.mode !== "blocked" || receipt.transaction !== null || receipt.baseline_sha256 !== null;

// Shown only while the background service reports a mode other than the watcher.
export const HomeButtonReset = ({ active }: { active: boolean }) => {
  const { t } = useTranslation();
  const { services } = useSettingsEnvironment();
  const [state, setState] = useState<State | null>(null);
  const running = useRef(false);
  useEffect(() => {
    if (!active) {
      setState(null);
      return;
    }
    let current = true;
    void services.readHomeControl().then((reply) => {
      if (current && reply.status === "ok" && reply.homeControl && reply.homeControl.mode !== "watcher") {
        setState({ phase: "ready", receipt: reply.homeControl });
      }
    });
    return () => {
      current = false;
    };
  }, [active, services]);
  if (!state) {
    return null;
  }
  const finish = (reply: HomeControlReply, receipt: HomeRoutingReceipt) => {
    if (reply.status === "ok" && reply.homeControl?.mode === "watcher") {
      setState({ phase: "done", receipt: reply.homeControl });
    } else if (reply.status === "ok" || reply.status === "changed") {
      // Another change won the race; show the current mode and ask again.
      const next = reply.homeControl ?? receipt;
      setState({ phase: next.mode === "watcher" ? "done" : "changed", receipt: next });
    } else {
      setState({ phase: reply.status, receipt: reply.homeControl ?? receipt });
    }
  };
  const select = async () => {
    if (running.current || state.phase === "done" || state.phase === "resetting") {
      return;
    }
    if (state.phase !== "confirm") {
      setState({ ...state, phase: "confirm" });
      return;
    }
    running.current = true;
    const receipt = state.receipt;
    setState({ phase: "resetting", receipt });
    try {
      finish(await services.resetHomeControl(receipt), receipt);
    } finally {
      running.current = false;
    }
  };
  const message = STATUS_MESSAGES[state.phase];
  if (state.phase !== "done" && fromComputer(state.receipt)) {
    return (
      <SettingsField
        title={t("settings.homeButton.title")}
        details={
          <div data-home-mode={state.receipt.mode}>
            <SettingsHint class={styles.command} data-home-restore-command>
              {t("settings.homeButton.nativeNotice")}
              <code>{restoreCommand}</code>
            </SettingsHint>
          </div>
        }
      >
        {null}
      </SettingsField>
    );
  }
  return (
    <SettingsField
      title={t("settings.homeButton.title")}
      description={t("settings.homeButton.description")}
      details={
        <div data-home-button-reset={state.phase} data-home-mode={state.receipt.mode}>
          <SettingsHint role="status" hidden={!message}>
            {message && t(message)}
          </SettingsHint>
        </div>
      }
    >
      <ControlGroup id="home-button-reset-actions">
        <ChoiceOption
          id="home-button-reset"
          fill
          busy={state.phase === "resetting"}
          disabled={state.phase === "resetting" || state.phase === "done"}
          onSelect={() => void select()}
        >
          {t(state.phase === "confirm" ? "settings.homeButton.confirm" : "settings.homeButton.reset")}
        </ChoiceOption>
      </ControlGroup>
    </SettingsField>
  );
};
