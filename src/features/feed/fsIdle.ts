import { useCallback, useEffect, useRef, useState, type CSSProperties, type DOMAttributes, type RefObject } from "react";

type IdlePhase = "visible" | "faded" | "hidden";
const FADE_HOLD_MS = 3000;

/** One two-stage timer for ordinary and fullscreen Feed playback. */
export function useFsIdle(
  isDesktop: boolean,
  fs: boolean,
  delaySecs: number,
  transparency: number,
  rootRef: RefObject<HTMLDivElement | null>,
  suspended: boolean,
) {
  const [idle, setIdle] = useState(false); // User-requested clean screen, independent of automatic idle.
  const [timedPhase, setTimedPhase] = useState<IdlePhase>("visible");
  const enabled = delaySecs > 0 && !suspended;
  const phase = enabled ? timedPhase : "visible";
  const options = useRef({ enabled, delaySecs });
  options.current = { enabled, delaySecs };
  const timer = useRef<number | undefined>(undefined);
  const consumeSurfaceClick = useRef(false);

  const stop = useCallback(() => window.clearTimeout(timer.current), []);
  const arm = useCallback(() => {
    stop();
    setTimedPhase("visible");
    const canFade = () => {
      if (!options.current.enabled || document.hidden) return false;
      const focus = document.activeElement;
      if (!isDesktop || !focus || !rootRef.current?.contains(focus)) return true;
      try { return !focus.matches(":focus-visible"); }
      catch { return !focus.closest(".desktop-controls"); }
    };
    if (!canFade()) return;
    timer.current = window.setTimeout(() => {
      if (!canFade()) return;
      setTimedPhase("faded");
      timer.current = window.setTimeout(() => setTimedPhase(canFade() ? "hidden" : "visible"), FADE_HOLD_MS);
    }, options.current.delaySecs * 1000);
  }, [isDesktop, rootRef, stop]);
  const wake = useCallback(() => { setIdle(false); arm(); }, [arm]);

  useEffect(() => {
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => { stop(); document.removeEventListener("visibilitychange", arm); };
  }, [arm, stop, delaySecs, enabled, fs]);

  const activity: DOMAttributes<HTMLDivElement> = {
    onFocusCapture: arm,
    onBlurCapture: arm,
    onPointerMove: isDesktop ? arm : undefined,
    onWheelCapture: arm,
    onPointerDownCapture(event) {
      const surface = event.target instanceof Element && !!event.target.closest("[data-playback-surface]");
      if (!isDesktop && surface) return; // The gesture handler must first see the idle state.
      consumeSurfaceClick.current = isDesktop && phase === "hidden" && surface;
      arm();
    },
    onClickCapture(event) {
      if (!consumeSurfaceClick.current) return;
      consumeSurfaceClick.current = false;
      if (event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
  const stageProps = {
    ...activity,
    "data-idle-controls": phase,
    style: { "--idle-controls-opacity": (100 - transparency) / 100 } as CSSProperties,
  };
  return { idle, setIdle, wake, arm, phase, stageProps };
}
