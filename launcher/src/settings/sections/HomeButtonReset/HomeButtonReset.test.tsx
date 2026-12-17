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

test("Native Home and a held handoff point to the computer restore before a reset", async () => {
  for (const receipt of [NATIVE, HOLD]) {
    services.readHomeControl.mockResolvedValueOnce({ status: "ok", homeControl: receipt });
    const { unmount } = renderWithEnglish(<HomeButtonReset active />);
    await screen.findByText("aerotizen home restore");
    expect(screen.getByText(/Native Home was set up from a computer/)).toBeTruthy();
    unmount();
  }
});

test("a newer handoff is shown instead of being overwritten", async () => {
  services.readHomeControl.mockResolvedValue({ status: "ok", homeControl: HOLD });
  services.resetHomeControl.mockResolvedValueOnce({ status: "changed", homeControl: NATIVE });
  const { container } = renderWithEnglish(<HomeButtonReset active />);
  await screen.findByText("Home button");
  fireEvent.click(resetButton());
  fireEvent.click(resetButton());
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("The Home settings just changed."));
  expect(container.querySelector("[data-home-mode]")?.getAttribute("data-home-mode")).toBe("native");
  services.resetHomeControl.mockResolvedValueOnce({ status: "ok", homeControl: WATCHER });
  fireEvent.click(resetButton());
  fireEvent.click(resetButton());
  await waitFor(() => expect(services.resetHomeControl).toHaveBeenLastCalledWith(NATIVE));
});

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
