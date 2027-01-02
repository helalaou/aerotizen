// Native smooth scrolling sets its own duration for a full screen of travel.
// Keep the native viewport but bound remote moves by the shared motion policy.
export const createScreenScroll = () => {
  let pending: { viewport: HTMLElement; target: number; frame: number } | undefined;
  const cancel = () => {
    if (pending) {
      cancelAnimationFrame(pending.frame);
      pending = undefined;
    }
  };

  const move = (destination: { viewport: HTMLElement; target: number }) => {
    const { viewport, target } = destination;
    const start = viewport.scrollTop;
    if (!pending && start === target) {
      return;
    }
    const durationMs = Number(getComputedStyle(viewport).getPropertyValue("--motion-screen-scroll-ms"));
    if (durationMs > 0 && pending?.viewport === viewport && pending.target === target) {
      return;
    }
    cancel();
    if (!(durationMs > 0) || start === target) {
      viewport.scrollTop = target;
      return;
    }

    const started = performance.now();
    const animation = { viewport, target, frame: 0 };
    const tick = () => {
      const progress = Math.min(1, (performance.now() - started) / durationMs);
      viewport.scrollTop = start + (target - start) * (1 - (1 - progress) ** 3);
      if (progress < 1) {
        animation.frame = requestAnimationFrame(tick);
      } else {
        pending = undefined;
      }
    };
    animation.frame = requestAnimationFrame(tick);
    pending = animation;
  };

  return { move, cancel };
};
