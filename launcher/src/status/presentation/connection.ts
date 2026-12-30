import type { ConnectionTestSnapshot, NetworkSnapshot } from "../../contracts/status";

// Netflix and YouTube recommend 15 to 20 Mbps for 4K and 5 Mbps for HD; 4K keeps some room for other devices.
const SPEED_FOR_4K_MBPS = 25;
const SPEED_FOR_HD_MBPS = 5;
const WHOLE_NUMBERS_FROM_MBPS = 10;

const SIGNAL_LABELS = {
  wifi: "connection.signalStrong",
  wifiHigh: "connection.signalFair",
  wifiLow: "connection.signalWeak",
} as const;

export const getInternetState = (
  { internet }: ConnectionTestSnapshot,
  { kind }: Pick<NetworkSnapshot, "kind">,
): ConnectionTestSnapshot["internet"] =>
  kind === "offline" && (internet === "checking" || internet === "unknown") ? "offline" : internet;

export const getSignalLabelKey = (symbol: string) =>
  symbol in SIGNAL_LABELS ? SIGNAL_LABELS[symbol as keyof typeof SIGNAL_LABELS] : undefined;

export const getSpeedVerdictKey = (speedMbps: number) => {
  if (speedMbps >= SPEED_FOR_4K_MBPS) {
    return "connection.goodFor4k";
  }
  return speedMbps >= SPEED_FOR_HD_MBPS ? "connection.goodForHd" : "connection.slow";
};

export const formatSpeed = (speedMbps: number, language: string) => {
  const maximumFractionDigits = speedMbps < WHOLE_NUMBERS_FROM_MBPS ? 1 : 0;
  return new Intl.NumberFormat(language + "-u-nu-latn", { maximumFractionDigits }).format(speedMbps);
};
