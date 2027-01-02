import { act, render } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vitest";

import type { BackgroundScene } from "../../contracts/backgrounds";
import { createStore } from "../../shared/state/createStore";
import type { BackgroundState } from "../createBackgrounds";
import { SCENES } from "../scenes";
import { StageBackground } from "../StageBackground/StageBackground";
import * as stageRenderer from "../StageBackground/stageRenderer";
import { WebGLParticleCanvas } from "../WebGLParticleCanvas/WebGLParticleCanvas";
import * as particles from "../webglParticles";

import { BackgroundLayer } from "./BackgroundLayer";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.documentElement.style.background = "";
  document.body.style.background = "";
  document.documentElement.removeAttribute("data-light-background");
});

const stateFor = (scene: BackgroundScene, suspended = false): BackgroundState => ({
  current: scene,
  speed: 1,
  suspended,
});

test("floating Home text follows the visible wallpaper or Cinema backdrop", async () => {
  const cinemaBackdrop = createStore(false);
  const light: BackgroundScene = { id: "custom", category: "solid", base: "#ffffff" };
  const dark = SCENES.find(({ id }) => id === "black")!;
  const { rerender } = render(
    <BackgroundLayer cinemaBackdrop={cinemaBackdrop} document={document} state={stateFor(light)} />,
  );
  expect(document.documentElement.getAttribute("data-light-background")).toBe("true");
  expect(document.body.style.background).toBe("transparent");
  await act(() => cinemaBackdrop.set(true));
  expect(document.documentElement.getAttribute("data-light-background")).toBe("false");
  expect(document.documentElement.style.background).toBe("rgb(255, 255, 255)");
  await act(() => cinemaBackdrop.set(false));
  expect(document.documentElement.getAttribute("data-light-background")).toBe("true");
  rerender(<BackgroundLayer cinemaBackdrop={cinemaBackdrop} document={document} state={stateFor(dark)} />);
  expect(document.documentElement.style.background).toBe("rgb(0, 0, 0)");
  expect(document.documentElement.getAttribute("data-light-background")).toBe("false");
});

test("suspension removes the scene and preserves native transparency until the wallpaper resumes", () => {
  const cinemaBackdrop = createStore(false);
  const scene: BackgroundScene = { id: "custom", category: "solid", base: "#ffffff" };
  const view = (suspended: boolean) => (
    <BackgroundLayer cinemaBackdrop={cinemaBackdrop} document={document} state={stateFor(scene, suspended)}>
      <canvas />
    </BackgroundLayer>
  );
  const { container, rerender, unmount } = render(view(false));
  const layer = container.querySelector<HTMLElement>("[data-background-host]")!;
  expect(layer.hidden).toBe(false);
  expect(layer.querySelector("canvas")).not.toBeNull();
  expect(document.documentElement.getAttribute("data-light-background")).toBe("true");

  document.documentElement.style.background = "transparent";
  rerender(view(true));
  expect(layer.hidden).toBe(true);
  expect(layer.querySelector("canvas")).toBeNull();
  expect(document.documentElement.style.background).toBe("transparent");
  expect(document.documentElement.getAttribute("data-light-background")).toBe("false");

  rerender(view(false));
  expect(layer.hidden).toBe(false);
  expect(layer.querySelector("canvas")).not.toBeNull();
  expect(document.documentElement.style.background).toBe("rgb(255, 255, 255)");
  expect(document.documentElement.getAttribute("data-light-background")).toBe("true");
  unmount();
  expect(container.querySelector("[data-background-host]")).toBeNull();
});

test("a suspended mount cannot overwrite an active native video background", () => {
  document.documentElement.style.background = "transparent";
  const scene = SCENES.find(({ id }) => id === "pastel")!;
  const { container } = render(
    <BackgroundLayer cinemaBackdrop={createStore(false)} document={document} state={stateFor(scene, true)} />,
  );
  expect(container.querySelector<HTMLElement>("[data-background-host]")!.hidden).toBe(true);
  expect(document.documentElement.style.background).toBe("transparent");
  expect(document.documentElement.getAttribute("data-light-background")).toBe("false");
});

test("only wallpapers chosen for right-to-left mirroring carry the mark and their own base", () => {
  const cinemaBackdrop = createStore(false);
  const view = (id: string) => (
    <BackgroundLayer
      cinemaBackdrop={cinemaBackdrop}
      document={document}
      state={stateFor(SCENES.find((scene) => scene.id === id)!)}
    />
  );
  const { container, rerender } = render(view("aurora"));
  const layer = container.querySelector<HTMLElement>("[data-background-host]")!;
  expect(layer.dataset.mirrorRtl).toBe("true");
  expect(layer.style.getPropertyValue("--wallpaper-base")).toBe("#04060b");
  for (const id of ["afterglow", "stage", "midnight"]) {
    rerender(view(id));
    expect(layer.dataset.mirrorRtl).toBeUndefined();
    expect(layer.style.getPropertyValue("--wallpaper-base")).toBe("");
  }
});

test("switching wallpapers gives each particle renderer its drawing buffer size", () => {
  const reportWebGL = vi.fn();
  const sizes: number[][] = [];
  vi.spyOn(particles, "createWebGLParticles").mockImplementation((canvas) => {
    sizes.push([canvas.width, canvas.height]);
    return { draw: vi.fn(), release: vi.fn() };
  });
  const view = (kind: particles.WebGLParticleKind) => (
    <WebGLParticleCanvas kind={kind} speed={1} reportWebGL={reportWebGL} />
  );
  const { rerender } = render(view("snow"));
  rerender(view("fireflies"));
  rerender(view("rain"));
  rerender(view("stars"));
  rerender(view("nebula"));
  expect(sizes).toEqual([
    [1280, 720],
    [960, 540],
    [1920, 1080],
    [1280, 720],
    [1280, 720],
  ]);
});

test("Cinema pauses particle drawing and resumes the same renderer when the wallpaper returns", async () => {
  vi.useFakeTimers();
  const cinemaBackdrop = createStore(false);
  const draw = vi.fn();
  const release = vi.fn();
  const create = vi.spyOn(particles, "createWebGLParticles").mockReturnValue({ draw, release });
  const scene = SCENES.find(({ id }) => id === "snow")!;
  const { unmount } = render(
    <BackgroundLayer cinemaBackdrop={cinemaBackdrop} document={document} state={stateFor(scene)}>
      <WebGLParticleCanvas kind="snow" speed={1} reportWebGL={vi.fn()} />
    </BackgroundLayer>,
  );
  const sampleMs = 100;
  vi.advanceTimersByTime(sampleMs);
  expect(draw).toHaveBeenCalled();
  await act(() => cinemaBackdrop.set(true));
  draw.mockClear();
  vi.advanceTimersByTime(sampleMs);
  expect(draw).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
  await act(() => cinemaBackdrop.set(false));
  vi.advanceTimersByTime(sampleMs);
  expect(draw).toHaveBeenCalled();
  expect(create).toHaveBeenCalledTimes(1);
  unmount();
  expect(release).toHaveBeenCalledTimes(1);
});

test("Stage stays paused under Cinema artwork and resumes at the latest speed", async () => {
  const cinemaBackdrop = createStore(true);
  const setSpeed = vi.fn();
  const stop = vi.fn();
  vi.spyOn(stageRenderer, "startStage").mockReturnValue({ setSpeed, stop });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const scene = SCENES.find(({ id }) => id === "stage")!;
  const reportWebGL = vi.fn();
  const view = (speed: number) => (
    <BackgroundLayer cinemaBackdrop={cinemaBackdrop} document={document} state={stateFor(scene)}>
      <StageBackground speed={speed} reportWebGL={reportWebGL} />
    </BackgroundLayer>
  );
  const { rerender } = render(view(1));
  expect(setSpeed).toHaveBeenLastCalledWith(0);
  rerender(view(2));
  expect(setSpeed).toHaveBeenLastCalledWith(0);
  await act(() => cinemaBackdrop.set(false));
  expect(setSpeed).toHaveBeenLastCalledWith(2);
  expect(stop).not.toHaveBeenCalled();
});
