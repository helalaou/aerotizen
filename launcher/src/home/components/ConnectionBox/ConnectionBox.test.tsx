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

const harness = (network: NetworkSnapshot, result: ConnectionTestSnapshot) => {
  const status = createTestStatus();
  status.network.set(network);
  const test = createStore(result);
  const start = vi.fn();
  const stop = vi.fn();
  const env: Pick<HomeEnvironment, "dismiss" | "nodes" | "status"> & { runtime: unknown } = {
    dismiss: vi.fn(),
    nodes: new Map(),
    runtime: { connectionTest: { ...test, start, stop } },
    status,
  };
  const view = renderWithEnglish(
    <InputScopeContext.Provider value={createInputScope({})}>
      <ConnectionBox env={env as HomeEnvironment} />
    </InputScopeContext.Provider>,
  );
  return { ...view, start, status, stop, test };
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

test("the verdict follows the download, without waiting for the upload", async () => {
  const h = harness(WIFI, { ...ONLINE, measuring: "download" });
  expect(screen.getByText("Measuring…")).toBeDefined();
  await act(() => h.test.set({ ...ONLINE, measuring: "download", downloadMbps: 40 }));
  expect(screen.getByText("40 Mbps")).toBeDefined();
  expect(screen.queryByText("Fast enough for 4K.")).toBeNull();
  await act(() => h.test.set({ ...ONLINE, measuring: "upload", downloadMbps: 40, uploadMbps: 7.5 }));
  expect(screen.getByText("7.5 Mbps")).toBeDefined();
  expect(screen.getByText("Fast enough for 4K.")).toBeDefined();
});

test("the signal shows for Wi-Fi only", async () => {
  const h = harness({ ...WIFI, strength: 0.2 }, CHECKING);
  expect(screen.getByText("Weak")).toBeDefined();
  await act(() => h.status.network.set({ kind: "ethernet", strength: null, visible: true }));
  expect(screen.getByText("Ethernet")).toBeDefined();
  expect(screen.queryByText("Signal")).toBeNull();
});

test("without internet, the advice depends on whether the TV is on a network", async () => {
  const h = harness(WIFI, { ...ONLINE, internet: "offline" });
  expect(screen.getByText(/Try restarting your router/)).toBeDefined();
  await act(() => h.status.network.set({ kind: "offline", strength: null, visible: true }));
  expect(screen.getByText("Connect your TV to Wi-Fi or plug in a network cable.")).toBeDefined();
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
