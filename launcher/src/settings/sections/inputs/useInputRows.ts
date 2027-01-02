import { flushSync } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import type { InputOption } from "../../../contracts/launcher";
import { useStoreSelector } from "../../../shared/hooks/useStore";
import { useInputScope } from "../../../shared/input/useInputScope";
import { useSettingsEnvironment } from "../../hooks/useSettingsEnvironment";

const MENU_SCROLL_MARGIN_PX = 30;

export const INPUT_FOCUS = {
  manage: (port: string) => "input:" + port,
  name: (port: string) => "name:" + port,
} as const;

// View state for the input rows. One row at a time shows its settings.
export const useInputRows = (
  active: boolean,
  inputs: readonly InputOption[],
  names: Readonly<Record<string, string>>,
) => {
  const { categoryScroll, drawer, navigation } = useSettingsEnvironment();
  const open = useStoreSelector(drawer, (state) => active && state.expanded && state.category === "sources");
  const [selected, setSelected] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const listed = inputs.some((input) => input.port === selected);

  useLayoutEffect(() => {
    // Leaving the page, or an input disappearing, closes its settings.
    if (selected !== null && (!open || !listed)) {
      setSelected(null);
    }
  }, [open, selected, listed]);
  useLayoutEffect(() => {
    navigation.invalidate();
    // Do not move focus away from a name being typed.
    if (open && !(document.activeElement instanceof HTMLInputElement)) {
      navigation.focus();
    }
  }, [selected, names, open, navigation]);
  useLayoutEffect(() => {
    // Focus only brings the name into view, so scroll on to show the settings below it.
    const scroll = categoryScroll.current;
    if (selected !== null && scroll && menu.current) {
      const hidden = menu.current.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom;
      scroll.scrollTop += Math.max(0, hidden + MENU_SCROLL_MARGIN_PX);
    }
  }, [selected, categoryScroll]);

  const close = () => {
    const port = selected;
    flushSync(() => {
      setSelected(null);
      if (port) {
        navigation.select(INPUT_FOCUS.manage(port));
      }
    });
  };
  const inputScope = useInputScope({
    isActive: () => open && selected !== null,
    handle({ action, phase }) {
      if (phase !== "down" || action !== "back") {
        return "unhandled";
      }
      close();
      navigation.focus();
      return "handled";
    },
  });
  return {
    inputScope,
    menu,
    selected,
    toggle(port: string) {
      if (selected === port) {
        close();
        return;
      }
      flushSync(() => {
        setSelected(port);
        navigation.select(INPUT_FOCUS.name(port));
      });
    },
  };
};
