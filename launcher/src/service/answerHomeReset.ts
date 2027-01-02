import type { HomeControlReply, HomeRoutingReceipt } from "../contracts/homeControl";
import { HOME_RESET_FILENAME, readHomeRoutingReceipt } from "../contracts/homeControl";

import type { HomePreference } from "./createHomeMode";

interface HomeResetControls {
  read(): HomeRoutingReceipt;
  reset(expected: HomeRoutingReceipt): HomeRoutingReceipt;
}

const USED = "{}";
const receipt = (value: HomeRoutingReceipt): HomeRoutingReceipt => ({
  mode: value.mode,
  transaction: value.transaction,
  baseline_sha256: value.baseline_sha256,
});

// Any app can make this call, so only a request the launcher left in the private folder counts, and only once.
const answerHomeReset = (requests: HomePreference | null, controls: HomeResetControls): HomeControlReply => {
  let expected: HomeRoutingReceipt | null = null;
  try {
    if (requests?.exists(HOME_RESET_FILENAME)) {
      const text = requests.getValue(HOME_RESET_FILENAME);
      if (text !== USED) {
        requests.setValue(HOME_RESET_FILENAME, USED);
        expected = readHomeRoutingReceipt(JSON.parse(text));
      }
    }
  } catch {
    expected = null;
  }
  if (!expected) {
    return { status: "unavailable" };
  }
  const before = receipt(controls.read());
  if (
    before.mode !== expected.mode ||
    before.transaction !== expected.transaction ||
    before.baseline_sha256 !== expected.baseline_sha256
  ) {
    return { status: "changed", homeControl: before };
  }
  try {
    return { status: "ok", homeControl: receipt(controls.reset(expected)) };
  } catch {
    return { status: "failed", homeControl: receipt(controls.read()) };
  }
};

export default answerHomeReset;
