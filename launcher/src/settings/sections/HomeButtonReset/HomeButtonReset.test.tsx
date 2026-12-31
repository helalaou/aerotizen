import { act, fireEvent, screen, waitFor } from "@testing-library/preact";
import { beforeEach, expect, test, vi } from "vitest";

import type { HomeControlReply, HomeRoutingReceipt } from "../../../contracts/homeControl";
import { createNavigation } from "../../../shared/navigation/createNavigation";
import { renderWithEnglish } from "../../../test/renderWithEnglish";

import { HomeButtonReset } from "./HomeButtonReset";

const WATCHER: HomeRoutingReceipt = { mode: "watcher", transaction: null, baseline_sha256: null };
const HOLD: HomeRoutingReceipt = { mode: "hold", transaction: "a".repeat(32), baseline_sha256: "b".repeat(64) };
const NATIVE: HomeRoutingReceipt = { ...HOLD, mode: "native" };
const BLOCKED: HomeRoutingReceipt = { mode: "blocked", transaction: null, baseline_sha256: null };

const navigation = createNavigation(() => undefined);
const services = {
  readHomeControl: vi.fn<() => Promise<HomeControlReply>>(),
  resetHomeControl: vi.fn<(expected: HomeRoutingReceipt) => Promise<HomeControlReply>>(),
};

vi.mock("../../hooks/useSettingsEnvironment", () => ({
  useSettingsEnvironment: () => ({ navigation, services }),
}));

beforeEach(() => {
  services.readHomeControl.mockReset();
  services.resetHomeControl.mockReset();
});

const resetButton = () => screen.getByRole("button", { name: /Reset Home button|Confirm reset/ });

test("stays hidden while the watcher handles Home or the service does not answer", async () => {
  for (const reply of [
    { status: "ok", homeControl: WATCHER },
    { status: "unavailable" },
  ] satisfies HomeControlReply[]) {
    services.readHomeControl.mockResolvedValueOnce(reply);
    const { container, unmount } = renderWithEnglish(<HomeButtonReset active />);
    await act(async () => {});
    expect(container.innerHTML).toBe("");
    unmount();
  }
  const { container } = renderWithEnglish(<HomeButtonReset active={false} />);
  expect(container.innerHTML).toBe("");
  expect(services.readHomeControl).toHaveBeenCalledTimes(2);
});

test("a blocked mode resets to the watcher after a confirming second press", async () => {
  services.readHomeControl.mockResolvedValue({ status: "ok", homeControl: BLOCKED });
  services.resetHomeControl.mockResolvedValue({ status: "ok", homeControl: WATCHER });
  renderWithEnglish(<HomeButtonReset active />);
  await screen.findByText("Home button");
  expect(screen.queryByText("aerotizen home restore")).toBeNull();
  fireEvent.click(resetButton());
  expect(services.resetHomeControl).not.toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toBe("Press again to reset the Home button.");
  expect(resetButton().textContent).toBe("Confirm reset");
  fireEvent.click(resetButton());
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Home button reset."));
  expect(services.resetHomeControl).toHaveBeenCalledWith(BLOCKED);
  expect(resetButton().getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(resetButton());
  expect(services.resetHomeControl).toHaveBeenCalledTimes(1);
});

test("a Home setup from a computer shows the restore command and no reset button", async () => {
  for (const receipt of [
    NATIVE,
    HOLD,
    { ...HOLD, mode: "blocked" as const },
    { ...BLOCKED, baseline_sha256: "b".repeat(64) },
  ]) {
    services.readHomeControl.mockResolvedValueOnce({ status: "ok", homeControl: receipt });
    const { unmount } = renderWithEnglish(<HomeButtonReset active />);
    await screen.findByText("aerotizen home restore");
    expect(screen.getByText(/Native Home was set up from a computer/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
  }
});

test.each(["changed", "failed"] as const)(
  "a computer setup in a %s reply shows the restore command",
  async (status) => {
    services.readHomeControl.mockResolvedValue({ status: "ok", homeControl: BLOCKED });
    services.resetHomeControl.mockResolvedValueOnce({ status, homeControl: NATIVE });
    renderWithEnglish(<HomeButtonReset active />);
    await screen.findByText("Home button");
    fireEvent.click(resetButton());
    fireEvent.click(resetButton());
    await screen.findByText("aerotizen home restore");
    expect(screen.queryByRole("button")).toBeNull();
  },
);

test("a failed or unanswered reset can be tried again", async () => {
  services.readHomeControl.mockResolvedValue({ status: "ok", homeControl: BLOCKED });
  services.resetHomeControl.mockResolvedValueOnce({ status: "failed", homeControl: BLOCKED });
  services.resetHomeControl.mockResolvedValueOnce({ status: "unavailable" });
  renderWithEnglish(<HomeButtonReset active />);
  await screen.findByText("Home button");
  fireEvent.click(resetButton());
  fireEvent.click(resetButton());
  await screen.findByText("Couldn’t reset the Home button. Try again.");
  fireEvent.click(resetButton());
  fireEvent.click(resetButton());
  await screen.findByText("The TV background service did not respond.");
  expect(resetButton().getAttribute("aria-disabled")).not.toBe("true");
});
