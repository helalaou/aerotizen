import type { LauncherConfig, SettingsBridge } from "../contracts/launcher";
import type { InputScope } from "../contracts/remoteInput";

const DOUBLE_BACK_MS = 350;
const BACK_AFTER_IME_MS = 500;

interface Options {
  readonly document: Document;
  readonly holdMs: number;
  readonly keys: Pick<LauncherConfig["KEY"], "BACK" | "ESC" | "IME_CANCEL">;
  // The app's input roots in priority order, so a screen above Settings keeps its own Back.
  readonly scopes: readonly InputScope[];
  readonly settings: Pick<SettingsBridge, "close" | "inputScope">;
}

// Some TVs handle held Back themselves and only send a short press on release.
// The press itself still goes one step back. That step can replace the scope that received the press,
// so the hold is timed here. Bind this before the launcher keys to see the screen as it was pressed.
export const bindSettingsBackHold = ({ document, holdMs, keys, scopes, settings }: Options) => {
  const window = document.defaultView;
  let secondTap = false;
  let secondTapDeadline: number | undefined;
  let heldCode: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isSettingsOnTop = () => scopes.find((scope) => scope.getPath().length > 0) === settings.inputScope;
  const release = () => {
    clearTimeout(timer);
    timer = undefined;
    heldCode = undefined;
  };
  const cancel = () => {
    release();
    secondTapDeadline = undefined;
  };
  const stops = scopes.map((scope) =>
    scope.subscribe(() => {
      if (!isSettingsOnTop()) {
        cancel();
      }
    }),
  );
  const keydown = ({ keyCode, repeat, isComposing }: KeyboardEvent) => {
    if (keyCode === heldCode) {
      return;
    }
    // Tizen can consume the first Back to dismiss the on-screen keyboard.
    // Count the cancellation as a first tap only, without arming a hold.
    if (keyCode === keys.IME_CANCEL && !repeat && isSettingsOnTop()) {
      release();
      secondTapDeadline = performance.now() + BACK_AFTER_IME_MS;
      return;
    }
    if (repeat || isComposing || (keyCode !== keys.BACK && keyCode !== keys.ESC) || !isSettingsOnTop()) {
      cancel();
      return;
    }
    release();
    const now = performance.now();
    secondTap = keyCode === keys.BACK && secondTapDeadline !== undefined && now <= secondTapDeadline;
    secondTapDeadline = keyCode === keys.BACK ? now + DOUBLE_BACK_MS : undefined;
    heldCode = keyCode;
    timer = setTimeout(() => {
      if (isSettingsOnTop()) {
        settings.close();
      }
    }, holdMs);
  };
  const keyup = ({ keyCode }: KeyboardEvent) => {
    if (keyCode !== heldCode) {
      return;
    }
    release();
    // The dispatcher owns both presses before Settings closes, so neither can reach Home.
    if (secondTap && isSettingsOnTop()) {
      cancel();
      settings.close();
    }
  };
  const visibility = () => {
    if (document.hidden) {
      cancel();
    }
  };
  document.addEventListener("keydown", keydown);
  document.addEventListener("keyup", keyup);
  document.addEventListener("visibilitychange", visibility);
  window?.addEventListener("blur", cancel);
  return () => {
    cancel();
    stops.forEach((stop) => stop());
    document.removeEventListener("keydown", keydown);
    document.removeEventListener("keyup", keyup);
    document.removeEventListener("visibilitychange", visibility);
    window?.removeEventListener("blur", cancel);
  };
};
