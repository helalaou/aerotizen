import { EthernetPort, Globe, Wifi, WifiHigh, WifiLow, WifiOff } from "lucide-preact";

import type { StatusStores } from "../../contracts/status";
import { useStore } from "../../shared/hooks/useStore";
import { useTranslation } from "../../shared/i18n/useTranslation";
import { Icon } from "../../shared/icons/Icon/Icon";
import { getNetworkLabel, getNetworkPresentation } from "../presentation/network";

import styles from "./NetworkStatus.module.css";

const NETWORK_ICONS = {
  ethernet: EthernetPort,
  offline: WifiOff,
  unknown: Globe,
  wifi: Wifi,
  wifiHigh: WifiHigh,
  wifiLow: WifiLow,
} as const;

export const NetworkStatus = ({ status }: { status: StatusStores }) => {
  const { t } = useTranslation();
  const reading = useStore(status.network);
  const { kind, strength } = reading;
  return (
    <Icon
      icon={NETWORK_ICONS[getNetworkPresentation(reading).symbol]}
      class={styles.icon}
      label={getNetworkLabel(reading, t)}
      data-net-kind={kind}
      data-net-level={strength === null ? "unknown" : String(strength)}
    />
  );
};
