import { useContext, useLayoutEffect, useRef } from "preact/hooks";

import { CinemaCovered } from "../BackgroundLayer/BackgroundLayer";
import { H, runParticleLoop, W } from "../particleAnimation";
import type { WebGLParticleKind } from "../webglParticles";
import { createWebGLParticles } from "../webglParticles";

import styles from "./WebGLParticleCanvas.module.css";

interface Props {
  kind: WebGLParticleKind;
  reportWebGL(available: boolean): void;
  speed: number;
}

export const WebGLParticleCanvas = ({ kind, speed, reportWebGL }: Props) => {
  const covered = useContext(CinemaCovered);
  const renderer = useRef<ReturnType<typeof createWebGLParticles>>();
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) {
      return;
    }
    const particles = createWebGLParticles(element, kind);
    if (!particles) {
      reportWebGL(false);
      return;
    }
    renderer.current = particles;
    const onLoss = () => reportWebGL(false);
    element.addEventListener("webglcontextlost", onLoss);
    reportWebGL(true);
    return () => {
      element.removeEventListener("webglcontextlost", onLoss);
      renderer.current = undefined;
      particles.release();
    };
  }, [kind, reportWebGL]);
  // Keep the canvas and particle positions while Cinema covers the wallpaper.
  useLayoutEffect(() => {
    if (!covered && canvas.current && renderer.current) {
      return runParticleLoop(canvas.current.ownerDocument, speed, renderer.current.draw);
    }
  }, [covered, kind, speed, reportWebGL]);
  return <canvas class={styles.canvas} data-renderer="webgl" ref={canvas} width={W} height={H} />;
};
