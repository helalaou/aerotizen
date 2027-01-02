import type { Ref } from "preact";

import type { InputOption } from "../../../../contracts/launcher";
import type { SettingsSnapshot } from "../../../../contracts/preferences";
import { useTranslation } from "../../../../shared/i18n/useTranslation";
import { hasRecognizedDevice } from "../../../../shared/inputs/inputSources";
import { ChoiceGroup } from "../../../components/ChoiceGroup";
import { ChoiceOption } from "../../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../../components/SettingsField/SettingsField";
import { SettingsTextInput } from "../../../components/SettingsTextInput/SettingsTextInput";
import type { SettingsActions } from "../../../types";
import { INPUT_FOCUS } from "../useInputRows";

import styles from "./InputRow.module.css";

const INPUT_NAME_MAX_LENGTH = 24;
const INPUT_ACTIONS_ID = "input-actions";
const HDMI_VISIBILITY_OPTIONS = [
  { value: "auto", labelKey: "common.automatic" },
  { value: "show", labelKey: "common.show" },
  { value: "hide", labelKey: "common.hide" },
] as const;

const VISIBILITY_STATUS = {
  auto: "common.automatic",
  show: "inputs.alwaysShown",
  hide: "inputs.hidden",
} as const;

const hdmiNumber = (port: string) => /^HDMI (\d+)$/.exec(port)?.[1];
const portVisibility = (settings: SettingsSnapshot, number: string) => {
  if (settings.hdmiHidden[number] === true) {
    return "hide";
  }
  return settings.hdmiKeepVisible[number] === true ? "show" : "auto";
};

interface Props {
  actions: SettingsActions;
  expanded: boolean;
  input: InputOption;
  menu: Ref<HTMLDivElement>;
  onToggle(): void;
  settings: SettingsSnapshot;
}

// One input as a Settings row: the port, then its name and visibility, with Manage on the right.
export const InputRow = ({ actions, expanded, input: { port, placeholder }, menu, onToggle, settings }: Props) => {
  const { t } = useTranslation();
  const number = hdmiNumber(port);
  const visibility = number ? portVisibility(settings, number) : "auto";
  const device =
    number && hasRecognizedDevice({ type: "HDMI", number: Number(number), editName: placeholder })
      ? placeholder
      : undefined;
  const customName = settings.inputNames[port];
  const name = customName || device;
  const facts = [...(name ? [name] : []), ...(number ? [t(VISIBILITY_STATUS[visibility])] : [])];
  return (
    <div class={styles.row} data-input-row={port}>
      <SettingsField
        title={port}
        description={facts.length ? facts.join(" · ") : undefined}
        detailsHidden={!expanded}
        details={
          expanded ? (
            <div class={styles.actions} id={INPUT_ACTIONS_ID} ref={menu}>
              <SettingsField title={t("settings.bluetooth.name")}>
                <SettingsTextInput
                  focusKey={INPUT_FOCUS.name(port)}
                  value={customName || ""}
                  maxLength={INPUT_NAME_MAX_LENGTH}
                  placeholder={placeholder || t("inputs.addName")}
                  label={t("inputs.nameLabel", { port })}
                  onCommit={(value) => actions.saveInputName(port, value)}
                />
              </SettingsField>
              {number && (
                <SettingsField title={t("inputs.visibility")}>
                  <ChoiceGroup
                    id={"hdmi-visibility:" + number}
                    label={t("inputs.visibility")}
                    value={visibility}
                    options={HDMI_VISIBILITY_OPTIONS}
                    onSelect={(value) => actions.setHdmiPortVisibility(number, value)}
                  />
                </SettingsField>
              )}
            </div>
          ) : undefined
        }
        fullWidthDetails
      >
        <ControlGroup id={"input-manage:" + port}>
          <ChoiceOption
            id={INPUT_FOCUS.manage(port)}
            fill
            ariaLabel={t("settings.bluetooth.manageLabel", { device: port })}
            controls={expanded ? INPUT_ACTIONS_ID : undefined}
            expanded={expanded}
            onSelect={onToggle}
          >
            {t(expanded ? "settings.bluetooth.done" : "settings.bluetooth.manage")}
          </ChoiceOption>
        </ControlGroup>
      </SettingsField>
    </div>
  );
};
