import { act, screen } from "@testing-library/preact";
import { expect, test, vi } from "vitest";

import type { ConnectionTestSnapshot, NetworkSnapshot } from "../../../contracts/status";
import { InputScopeContext } from "../../../shared/input/context";
import { createInputScope } from "../../../shared/input/createInputScope";
import { createStore } from "../../../shared/state/createStore";
import { createTestStatus } from "../../../test/createTestStatus";
import { renderWithEnglish } from "../../../test/renderWithEnglish";
import type { HomeEnvironment } from "../../types";

import { ConnectionBox } from "./ConnectionBox";

const CHECKING: ConnectionTestSnapshot = {
  downloadMbps: null,
  internet: "checking",
  measuring: null,
  uploadMbps: null,
};
const ONLINE: ConnectionTestSnapshot = { ...CHECKING, internet: "online" };
const WIFI: NetworkSnapshot = { kind: "wifi", strength: 1, visible: true };

const harness = (network: NetworkSnapshot, result: ConnectionTestSnapshot, speedTestAutomatic = true) => {
  const status = createTestStatus();
  status.network.set(network);
  const test = createStore(result);
  const readTv = vi.fn();
  const start = vi.fn();
  const stop = vi.fn();
  const env: Pick<HomeEnvironment, "dismiss" | "nodes" | "status"> & { runtime: unknown; settings: unknown } = {
    dismiss: vi.fn(),
    nodes: new Map(),
    runtime: { connectionTest: { ...test, readTv, start, stop } },
    settings: createStore({ speedTestAutomatic }),
    status,
  };
  const scope = createInputScope({});
  const view = renderWithEnglish(
    <InputScopeContext.Provider value={scope}>
      <ConnectionBox env={env as HomeEnvironment} />
    </InputScopeContext.Provider>,
  );
  return { ...view, readTv, start, status, stop, test };
};

test.each([
  { speedMbps: 93.6, speed: "94 Mbps", verdict: "Fast enough for 4K." },
  { speedMbps: 12, speed: "12 Mbps", verdict: "Good for HD. 4K may buffer." },
  { speedMbps: 2.44, speed: "2.4 Mbps", verdict: "Slow. Videos may buffer." },
])("$speedMbps Mbps reads as $speed with a plain verdict", ({ speedMbps, speed, verdict }) => {
  harness(WIFI, { ...ONLINE, downloadMbps: speedMbps });
  expect(screen.getByRole("dialog", { name: "Connected to the internet" })).toBeDefined();
  expect(screen.getByText(speed)).toBeDefined();
  expect(screen.getByText(verdict)).toBeDefined();
});

test("the spinner follows the active measurement and each completed speed stays visible", async () => {
  const h = harness(WIFI, CHECKING);
  const spinner = () => screen.queryByRole("img", { name: "Measuring…" });
  const download = h.container.querySelector('[data-connection-speed="download"]');
  const upload = h.container.querySelector('[data-connection-speed="upload"]');
  expect(screen.getByText("Download speed")).toBeDefined();
  expect(screen.getByText("Upload speed")).toBeDefined();
  expect(spinner()?.closest("dd")).toBe(download);
  expect(screen.getByText("–")).toBeDefined();

  await act(() => h.test.set({ ...ONLINE, measuring: "download" }));
  expect(spinner()?.closest("dd")).toBe(download);
  expect(screen.getByText("–")).toBeDefined();
  expect(screen.queryByText("Fast enough for 4K.")).toBeNull();

  await act(() => h.test.set({ ...ONLINE, measuring: "upload", downloadMbps: 40 }));
  expect(screen.getByText("40 Mbps")).toBeDefined();
  expect(screen.getByText("Fast enough for 4K.")).toBeDefined();
  expect(spinner()?.closest("dd")).toBe(upload);

  await act(() => h.test.set({ ...ONLINE, downloadMbps: 40, uploadMbps: 7.5 }));
  expect(spinner()).toBeNull();
  expect(screen.getByText("40 Mbps")).toBeDefined();
  expect(screen.getByText("7.5 Mbps")).toBeDefined();
});

test("the signal shows for Wi-Fi only", async () => {
  const h = harness({ ...WIFI, strength: 0.2 }, CHECKING);
  expect(screen.getByText("Weak")).toBeDefined();
  await act(() => h.status.network.set({ kind: "ethernet", strength: null, visible: true }));
  expect(screen.getByText("Ethernet")).toBeDefined();
  expect(screen.queryByText("Signal")).toBeNull();
});

test("without internet, the advice depends on whether the TV is on a network", async () => {
  const h = harness(WIFI, { ...ONLINE, internet: "offline", serversUnavailable: true });
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(screen.getByText(/Try restarting your router/)).toBeDefined();
  await act(() => h.status.network.set({ kind: "offline", strength: null, visible: true }));
  expect(screen.getByText("Connect your TV to Wi-Fi or plug in a network cable.")).toBeDefined();
});

test.each([
  { internet: "online", expectedHeading: "Connected to the internet" },
  { internet: "unknown", expectedHeading: "Unable to verify internet connection" },
] as const)("server failure leaves the TV status $internet and allows retry", async ({ internet, expectedHeading }) => {
  const h = harness(WIFI, CHECKING);
  await act(() => h.test.set({ ...CHECKING, internet, serversUnavailable: true }));
  expect(screen.getByRole("dialog", { name: expectedHeading })).toBeDefined();
  expect(screen.getByText("Speed test unavailable. Please try again later.")).toBeDefined();
  expect(screen.queryByText("Download speed")).toBeNull();
  const retry = screen.getByRole("button", { name: "Retry" });
  retry.focus();
  await act(() => retry.click());
  expect(h.start).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "OK" }));
  await act(() => h.test.set(CHECKING));
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

test("a new connection is checked again and closing the box stops the check", async () => {
  const h = harness(WIFI, CHECKING);
  expect(h.start).toHaveBeenCalledOnce();
  await act(() => h.status.network.set({ ...WIFI, strength: 0.5 }));
  expect(h.start).toHaveBeenCalledOnce();
  await act(() => h.status.network.set({ kind: "ethernet", strength: null, visible: true }));
  expect(h.start).toHaveBeenCalledTimes(2);
  h.unmount();
  expect(h.stop).toHaveBeenCalledTimes(2);
});

test("without the automatic test, only the Speed test button starts it", async () => {
  const h = harness(WIFI, ONLINE, false);
  expect(h.readTv).toHaveBeenCalledOnce();
  expect(h.start).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog", { name: "Connected to the internet" })).toBeDefined();
  expect(screen.queryByText("Download speed")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "OK" }));

  await act(() => screen.getByRole("button", { name: "Speed test" }).click());
  expect(h.start).toHaveBeenCalledOnce();
  expect(screen.getByText("Download speed")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Speed test" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "OK" }));
});

test("a TV that cannot say whether it has internet shows its network instead", async () => {
  const h = harness(WIFI, { ...CHECKING, internet: "unknown" }, false);
  expect(screen.getByRole("dialog", { name: "Connected to your network" })).toBeDefined();
  await act(() => h.status.network.set({ kind: "offline", strength: null, visible: true }));
  expect(screen.getByRole("dialog", { name: "No internet" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Speed test" })).toBeNull();
});
