import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { createScreenScroll } from "./screenScroll";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const screen = () => {
  const viewport = document.createElement("div");
  document.body.append(viewport);
  onTestFinished(() => viewport.remove());
  viewport.style.setProperty("--motion-screen-scroll-ms", "200");
  return { viewport, ...createScreenScroll() };
};

test("refreshing the same destination does not postpone arrival", () => {
  const { viewport, move } = screen();
  move({ viewport, target: 900 });
  vi.advanceTimersByTime(100);
  expect(viewport.scrollTop).toBeGreaterThan(0);
  expect(viewport.scrollTop).toBeLessThan(900);
  move({ viewport, target: 900 });
  vi.advanceTimersByTime(120);
  expect(viewport.scrollTop).toBe(900);
});

test("reversing a move before its first frame keeps the original row visible", () => {
  const { viewport, move } = screen();
  move({ viewport, target: 900 });
  move({ viewport, target: 0 });
  vi.advanceTimersByTime(300);
  expect(viewport.scrollTop).toBe(0);
});

test("disabling motion completes a pending move immediately", () => {
  const { viewport, move } = screen();
  move({ viewport, target: 900 });
  vi.advanceTimersByTime(50);
  viewport.style.setProperty("--motion-screen-scroll-ms", "0");
  move({ viewport, target: 900 });
  expect(viewport.scrollTop).toBe(900);
  vi.advanceTimersByTime(20);
  expect(viewport.scrollTop).toBe(900);
});

test("cancelling on exit leaves the viewport available for the next page", () => {
  const { viewport, move, cancel } = screen();
  move({ viewport, target: 900 });
  vi.advanceTimersByTime(50);
  cancel();
  viewport.scrollTop = 0;
  vi.advanceTimersByTime(300);
  expect(viewport.scrollTop).toBe(0);
});
