import type { InputOption } from "../../../contracts/launcher";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { InputScopeContext } from "../../../shared/input/context";
import { SettingsField } from "../../components/SettingsField/SettingsField";
import { SettingsSection } from "../../components/SettingsSection/SettingsSection";
import { SettingsToggle } from "../../components/SettingsToggle/SettingsToggle";
import { useSettingsEnvironment } from "../../hooks/useSettingsEnvironment";
import type { SettingsSectionProps } from "../../types";

import { InputRow } from "./InputRow/InputRow";
import { IpControlProbe } from "./IpControlProbe";
import { useInputRows } from "./useInputRows";

interface Props extends SettingsSectionProps {
  active: boolean;
  inputs: readonly InputOption[];
}

export const InputSettings = ({ active, settings, actions, inputs }: Props) => {
  const { t } = useTranslation();
  const { services } = useSettingsEnvironment();
  const rows = useInputRows(active, inputs, settings.inputNames);
  return (
    <>
      <SettingsField title={t("inputs.liveTv")} description={t("inputs.liveTvHint")}>
        <SettingsToggle
          focusKey="live-tv-visibility"
          label={t("inputs.liveTvVisibility")}
          checked={settings.showLiveTv}
          onChange={actions.setLiveTvVisible}
        />
      </SettingsField>
      <SettingsField title={t("inputs.showHeading")}>
        <SettingsToggle
          focusKey="inputs-heading-visibility"
          label={t("inputs.showHeading")}
          checked={settings.showInputsHeading}
          onChange={actions.setInputsHeadingVisible}
        />
      </SettingsField>
      <SettingsField title={t("inputs.hideDisconnected")} description={t("inputs.hdmiHint")}>
        <SettingsToggle
          focusKey="input-visibility"
          label={t("inputs.hideDisconnected")}
          checked={settings.hideDisconnectedHdmi}
          onChange={actions.setHdmiVisibility}
        />
      </SettingsField>
      {inputs.length > 0 && (
        <SettingsSection title={t("inputs.management")}>
          <InputScopeContext.Provider value={rows.inputScope}>
            {inputs.map((input) => (
              <InputRow
                key={input.port}
                input={input}
                menu={rows.menu}
                settings={settings}
                actions={actions}
                expanded={rows.selected === input.port}
                onToggle={() => rows.toggle(input.port)}
              />
            ))}
          </InputScopeContext.Provider>
        </SettingsSection>
      )}
      {services.canLearnIpControlInput() && <IpControlProbe />}
    </>
  );
};
