import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction } from "react";
import type { PlaybackClock, VideoHandle } from "../playback";
import type { Toast } from "../../shared/model/store";
import {
  clampGestureSeek, getGestureZone, getHoldPoint, getSpeedLockTarget, hitSpeedLock,
  DOUBLE_TAP_MS, HOLD_DELAY_MS, REWIND_SPEED, TAP_JUMP_SECS,
  type GestureZone, type HoldRect, type HoldRotation, type MobileGestureCue, type SpeedLockTarget,
} from "./mobileHold";
import { resolveFullscreenEpisodeSwipe } from "./fullscreenEpisodeSwipe";
import type { FeedPanel, PinchState } from "./useFeedViewport";
import { triggerHaptic } from "../../shared/lib/haptics";
import { tr } from "../../shared/i18n";

type Args = {
  boxRef: RefObject<HTMLDivElement | null>;
  videoRef: RefObject<VideoHandle | null>;
  pinchRef: MutableRefObject<PinchState | null>;
  playbackClock: PlaybackClock;
  isDesktop: boolean;
  active: boolean;
  controlsLocked: boolean;
  showHoldGuide: boolean;
  rate: number;
  rotated: boolean;
  fs: boolean;
  clean: boolean;
  setClean: (v: boolean) => void;
  idle: boolean;
  autoIdle: boolean;
  setIdle: Dispatch<SetStateAction<boolean>>;
  arm: () => void;
  wake: () => void;
  swipeEp: boolean;
  kind: "video" | "post";
  curId: number;
  epMap: Record<number, number>;
  setEpMap: Dispatch<SetStateAction<Record<number, number>>>;
  episodesLength: number;
  effectiveLength: number;
  go: (dir: number) => void;
  duration: number;
  playUrl: string;
  playKey: string;
  setPanel: Dispatch<SetStateAction<FeedPanel>>;
  setTagMenu: Dispatch<SetStateAction<boolean>>;
  toast: (msg: string, icon?: Toast["icon"], tag?: string) => void;
  /** Episode changes in fullscreen wait for the incoming source's decoded size. */
  episodeToast: (msg: string, immediate?: boolean) => void;
};

export function useFeedTouchGestures({
  boxRef, videoRef, pinchRef, playbackClock, isDesktop, active, controlsLocked, showHoldGuide, rate,
  rotated, fs, clean, setClean, idle, autoIdle, setIdle, arm, wake, swipeEp, kind, curId, epMap, setEpMap,
  episodesLength, effectiveLength, go, duration, playUrl, playKey, setPanel, setTagMenu, toast, episodeToast,
}: Args) {
  const [holdSpeed, setHoldSpeed] = useState(0);
  const holdRef = useRef(false);
  const [locked, setLocked] = useState<{ playKey: string; rate: number } | null>(null);
  const lockedRate = active && locked?.playKey === playKey ? locked.rate : 0;
  const [cue, setCue] = useState<MobileGestureCue | null>(null);
  const cueTimer = useRef<number | undefined>(undefined);
  const rewind = useRef<{ handle: VideoHandle; video: HTMLVideoElement; origin: number; target: number; timer: number } | null>(null);
  const [scrub, setScrub] = useState<{ pct: number; target: number } | null>(null);
  const scrubTarget = useRef<number | null>(null);
  /* 进度条拖动 */
  const barRef = useRef<HTMLDivElement>(null);
  const barScrub = useRef(false);
  const [barPct, setBarPct] = useState<number | null>(null);
  const gesture = useRef<{
    x: number; y: number; startY: number; t: number; timer: number | null;
    mode: "idle" | "hold" | "scrub" | "pan"; base: number; width: number; playing: boolean;
    revealOnly: boolean;
    zone: GestureZone; rate: number; lock: SpeedLockTarget | null; armed: boolean; rect: HoldRect; rotation: HoldRotation;
  } | null>(null);
  const lastTapRef = useRef<{ timer: number; clean: boolean; idle: boolean; x: number; y: number; zone: GestureZone } | null>(null);
  const clearTap = () => {
    window.clearTimeout(lastTapRef.current?.timer);
    lastTapRef.current = null;
  };
  /* 双指缩放：scale 1~4，平移跟手指 */
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0, g: false });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());

  useEffect(() => {
    setZoom({ s: 1, x: 0, y: 0, g: false });
    pinchRef.current = null;
    pointersRef.current.clear();
  }, [playUrl, pinchRef]);

  const stopRewind = (commit: boolean) => {
    const current = rewind.current;
    if (!current) return;
    rewind.current = null;
    window.clearInterval(current.timer);
    const sameVideo = videoRef.current?.el() === current.video;
    if (commit && sameVideo && !document.hidden && current.handle.isActive() && current.target < current.origin) {
      try {
        current.handle.seek(current.target, "mobile_hold_rewind");
        playbackClock.publish(current.target);
      } catch { /* Native seeking can be rejected during a source change. */ }
    }
    current.handle.endSeekPreview();
    setScrub(null);
  };

  const stopHold = (commitRewind = false) => {
    holdRef.current = false;
    setHoldSpeed(0);
    stopRewind(commitRewind);
    setCue(previous => previous?.kind === "fast" || previous?.kind === "rewind" ? null : previous);
  };

  const jump = (zone: "left" | "right") => {
    const handle = videoRef.current;
    const video = handle?.el();
    if (!handle || !video || !handle.isActive() || document.hidden || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const time = video.currentTime;
    const target = clampGestureSeek(time + (zone === "left" ? -TAP_JUMP_SECS : TAP_JUMP_SECS), video.duration);
    const delta = zone === "left" ? time - target : target - time;
    if (delta > 0.05) {
      try { handle.seek(target, "mobile_double_tap"); }
      catch { return; }
      playbackClock.publish(target);
      triggerHaptic("tick");
    }
    const seconds = delta > 0.05 ? Math.max(1, Math.round(delta)) : 0;
    setCue(previous => ({
      kind: "jump", zone, seconds: previous?.kind === "jump" && previous.zone === zone
        ? previous.seconds + seconds : seconds,
    }));
    window.clearTimeout(cueTimer.current);
    cueTimer.current = window.setTimeout(() => setCue(null), 760);
  };

  const unlockSpeed = () => {
    setLocked(null);
    wake();
  };

  /* —— 左右快进/回退，中间暂停；保持原有拖动、换集与缩放 —— */
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isDesktop || controlsLocked || !active || showHoldGuide || document.hidden || e.button !== 0) return;
    if (e.pointerType === "touch" && e.isPrimary && !pinchRef.current && !gesture.current && pointersRef.current.size > 0) {
      pointersRef.current.clear();
    }
    if (!pointersRef.current.has(e.pointerId) && pointersRef.current.size >= 2) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const rotation: HoldRotation = rotated ? 90 : 0;
    const point = getHoldPoint(e.clientX, e.clientY, rect, rotation);
    pointersRef.current.set(e.pointerId, { x: point.x, y: point.y });
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      pinchRef.current = {
        d0: d,
        mx0: (pts[0].x + pts[1].x) / 2,
        my0: (pts[0].y + pts[1].y) / 2,
        s0: zoom.s,
        x0: zoom.x,
        y0: zoom.y,
      };
      if (gesture.current?.timer) window.clearTimeout(gesture.current.timer);
      if (gesture.current?.mode === "scrub") {
        setScrub(null); scrubTarget.current = null;
        if (gesture.current.playing && active) videoRef.current?.play();
      }
      gesture.current = null;
      clearTap();
      if (holdRef.current) stopHold();
      setZoom((z) => ({ ...z, g: true }));
      return;
    }
    if (gesture.current || e.button !== 0) return;
    const revealOnly = autoIdle && !clean && !idle;
    if (revealOnly) wake();
    else arm();
    const width = point.width || 1;
    const zone = getGestureZone(point.x, point.width);
    const g = {
      x: point.x, y: point.y, startY: point.y, t: Date.now(), base: videoRef.current?.el()?.currentTime ?? playbackClock.getSnapshot(), width,
      mode: "idle" as "idle" | "hold" | "scrub" | "pan",
      zone, rate: 0, lock: null as SpeedLockTarget | null, armed: false, rect, rotation,
      playing: videoRef.current?.el()?.paused === false,
      revealOnly,
      timer: window.setTimeout(() => {
        const cur = gesture.current;
        if (!cur || cur.mode !== "idle") return;
        cur.mode = "hold";
        clearTap();
        const handle = videoRef.current;
        const video = handle?.el();
        if (!handle || !video || !handle.isActive() || document.hidden) return;
        if (cur.zone === "right" && !lockedRate && !video.paused) {
          holdRef.current = true;
          cur.rate = rate >= 2 ? 3 : 2;
          cur.lock = getSpeedLockTarget(cur.x, cur.y, point.width, point.height);
          window.clearTimeout(cueTimer.current);
          setHoldSpeed(cur.rate);
          setCue({ kind: "fast", rate: cur.rate, lock: cur.lock, armed: false });
          triggerHaptic("medium");
        } else if (cur.zone === "left" && Number.isFinite(video.duration) && video.duration > 0 && handle.beginSeekPreview()) {
          holdRef.current = true;
          window.clearTimeout(cueTimer.current);
          const started = performance.now(), origin = video.currentTime, total = video.duration;
          const tick = () => {
            const state = rewind.current;
            if (!state || document.hidden || videoRef.current?.el() !== state.video) return;
            state.target = Math.max(0, origin - REWIND_SPEED * (0.34 + (performance.now() - started) / 1000));
            setScrub({ pct: state.target / total * 100, target: state.target });
            setCue({ kind: "rewind", target: state.target });
            if (state.target === 0) window.clearInterval(state.timer);
          };
          rewind.current = { handle, video, origin, target: origin, timer: window.setInterval(tick, 125) };
          tick();
          triggerHaptic("medium");
        }
      }, HOLD_DELAY_MS),
    };
    gesture.current = g;
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const point = getHoldPoint(e.clientX, e.clientY, g?.rect ?? e.currentTarget.getBoundingClientRect(), g?.rotation ?? (rotated ? 90 : 0));
    if (pointersRef.current.has(e.pointerId)) {
      arm();
      pointersRef.current.set(e.pointerId, { x: point.x, y: point.y });
    }
    const p = pinchRef.current;
    if (p && pointersRef.current.size >= 2) {
      const pts = [...pointersRef.current.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const mx = (pts[0].x + pts[1].x) / 2;
      const my = (pts[0].y + pts[1].y) / 2;
      const s = Math.min(4, Math.max(1, p.s0 * (d / p.d0)));
      setZoom({ s, x: p.x0 + (mx - p.mx0), y: p.y0 + (my - p.my0), g: true });
      return;
    }
    if (!g || isDesktop) return;
    const dx = point.x - g.x, dy = point.y - g.y;

    if (g.mode === "hold") {
      if (g.zone === "right" && g.rate > 0) {
        const armed = hitSpeedLock(g.lock, point.x, point.y, g.startY);
        if (armed !== g.armed) {
          g.armed = armed;
          setCue({ kind: "fast", rate: g.rate, lock: g.lock, armed });
          if (armed) triggerHaptic("tick");
        }
      }
      return;
    }

    if (g.mode === "idle") {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) {
        if (g.timer) window.clearTimeout(g.timer);
        g.mode = "scrub";
        clearTap();
        wake();
        videoRef.current?.pause();
      } else {
        if (Math.abs(dy) > 14) {
          if (g.timer) window.clearTimeout(g.timer);
          g.mode = "pan";
          clearTap();
        }
        return;
      }
    }

    if (g.mode === "scrub") {
      const rawTotal = duration || videoRef.current?.el()?.duration || 0;
      const total = Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : 0;
      if (!total) return;
      const target = Math.max(0, Math.min(total, g.base + (dx / g.width) * total));
      scrubTarget.current = target;
      setScrub({ pct: (target / total) * 100, target });
    }
  };

  const onUp = (cancelled = false, e?: ReactPointerEvent<HTMLDivElement>) => {
    if (e) {
      // A normal pointerup is followed by lostpointercapture; do not cancel its pending double tap.
      if (!pointersRef.current.delete(e.pointerId)) return;
      arm();
    }
    if (pointersRef.current.size < 2 && pinchRef.current) {
      pinchRef.current = null;
      // 松手后小于 1.05x 就归位，避免残留"歪着"的画面
      setZoom((z) => (z.s < 1.05 ? { s: 1, x: 0, y: 0, g: false } : { s: z.s, x: z.x, y: z.y, g: false }));
    }
    const g = gesture.current;
    gesture.current = null;
    if (!g) {
      if (holdRef.current) stopHold();
      if (cancelled) clearTap();
      return;
    }
    window.clearTimeout(g.timer ?? undefined);
    if (cancelled) clearTap();
    if (g.mode === "hold") {
      if (!cancelled && e && g.zone === "right" && g.rate > 0 && active && !controlsLocked && !document.hidden && videoRef.current?.isActive()) {
        const point = getHoldPoint(e.clientX, e.clientY, g.rect, g.rotation);
        if (hitSpeedLock(g.lock, point.x, point.y, g.startY)) {
          setLocked({ playKey, rate: g.rate });
          triggerHaptic("medium");
        }
      }
      stopHold(!cancelled);
      return;
    }
    if (g.mode === "scrub") {
      const target = scrubTarget.current;
      if (!cancelled && target != null) {
        videoRef.current?.seek(target, "mobile_gesture");
        playbackClock.publish(target);
      }
      setScrub(null);
      scrubTarget.current = null;
      if (g.playing && active) videoRef.current?.play();
      return;
    }
    /* 上下划手势（swipeEp 开启时 overlay 是 touch-action:none，
       原生滚动不参与，这里抬手一次性判定；关着时走原生滚动切剧） */
    if (!cancelled && e && g.mode === "pan") {
      const point = getHoldPoint(e.clientX, e.clientY, g.rect, g.rotation);
      const dy = point.y - g.startY;
      const dx2 = point.x - g.x;
      if (Math.abs(dy) > 56 && Math.abs(dy) > Math.abs(dx2)) {
        const ep = epMap[curId] || 1;
        const total = episodesLength;
        if (fs && kind === "video") {
          const result = resolveFullscreenEpisodeSwipe(ep, total, dy);
          if (result && "message" in result) {
            /* Reuse the playback hint slot so repeated boundary swipes replace instead of stack. */
            episodeToast(result.message, true);
            return;
          }
          if (result) {
            const want = result.target;
            setEpMap((m) => ({ ...m, [curId]: want }));
            episodeToast(tr("第 {0}集{1}", want, total ? ` / ${total}` : ""));
            triggerHaptic("tick");
            return;
          }
        }
        const dir = dy < 0 ? 1 : -1;
        const want = dir === 1 ? (total > 1 && ep < total ? ep + 1 : 0) : (ep > 1 ? ep - 1 : 0);
        if (swipeEp && kind === "video" && want) {
          setEpMap((m) => ({ ...m, [curId]: want }));
          episodeToast(tr("第 {0}集{1}", want, total ? ` / ${total}` : ""));
          triggerHaptic("tick");
          return;
        }
        if (swipeEp) { go(dir); return; }
      }
    }
    if (!cancelled && g.mode === "idle" && Date.now() - g.t < HOLD_DELAY_MS) {
      const first = lastTapRef.current;
      clearTap();
      if (first && first.zone === g.zone && Math.hypot(first.x - g.x, first.y - g.y) <= 48) {
        setClean(first.clean);
        if (fs) setIdle(first.idle);
        arm();
        if (g.zone === "center") videoRef.current?.toggle();
        else jump(g.zone);
      } else {
        lastTapRef.current = {
          clean, idle, x: g.x, y: g.y, zone: g.zone,
          timer: window.setTimeout(() => { lastTapRef.current = null; }, DOUBLE_TAP_MS),
        };
        if (!g.revealOnly) {
          setClean(!clean);
          if (fs) setIdle(!idle);
        }
      }
    }
  };

  useEffect(() => {
    const cancel = () => {
      onUp(true);
      pointersRef.current.clear();
      pinchRef.current = null;
      clearTap();
      window.clearTimeout(cueTimer.current);
      setCue(null);
    };
    if (!active) { setPanel(null); setTagMenu(false); }
    const onVisibility = () => {
      if (!document.hidden) return;
      cancel();
      setLocked(null);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("orientationchange", cancel);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("orientationchange", cancel);
    };
    // Cancel in-flight touches when their player or geometry becomes stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, controlsLocked, showHoldGuide, playKey, rotated, fs]);

  useEffect(() => { setLocked(null); }, [playKey, active]);

  /* 长按倍速期间禁止原生滚动，否则上滑会被列表吃掉、中断长按倍速 */
  useEffect(() => {
    if (isDesktop) return undefined;
    const el = boxRef.current;
    if (!el) return undefined;
    const fn = (e: TouchEvent) => { if (e.cancelable && holdRef.current && gesture.current?.mode === "hold") e.preventDefault(); };
    el.addEventListener("touchmove", fn, { passive: false, capture: true });
    return () => el.removeEventListener("touchmove", fn, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop, effectiveLength]);

  /* —— 进度条拖动（旋转舞台下按 Y 轴换算） —— */
  const barPctAt = (clientX: number, clientY: number) => {
    const r = barRef.current?.getBoundingClientRect();
    if (!r) return null;
    const span = rotated ? r.height : r.width;
    if (!span) return null;
    const raw = rotated ? (clientY - r.top) / span : (clientX - r.left) / span;
    return Math.max(0, Math.min(1, raw));
  };
  const barSeekTo = (clientX: number, clientY: number) => {
    const pct = barPctAt(clientX, clientY);
    if (pct == null) return null;
    setBarPct(pct);
    return pct;
  };
  useEffect(() => {
    barScrub.current = false;
    setBarPct(null);
  }, [active, fs, clean, playKey]);

  const onBarDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    barRef.current = e.currentTarget;
    videoRef.current?.trace("seek.input.down", { input: "mobile_bar" });
    barScrub.current = true;
    wake();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    barSeekTo(e.clientX, e.clientY);
  };
  const onBarMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!barScrub.current) return;
    e.stopPropagation();
    wake();
    videoRef.current?.trace("seek.input.move", { input: "mobile_bar" });
    barSeekTo(e.clientX, e.clientY);
  };
  const onBarUp = (e: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    if (!barScrub.current) return;
    barScrub.current = false;
    e.stopPropagation();
    wake();
    const pct = !cancelled ? barPctAt(e.clientX, e.clientY) : null;
    if (pct != null && duration) {
      const target = pct * duration;
      videoRef.current?.trace("seek.input.up", { input: "mobile_bar", target });
      videoRef.current?.seek(target, "mobile_bar");
      playbackClock.publish(target);
    }
    setBarPct(null);
  };

  return {
    zoom,
    setZoom,
    holdSpeed, lockedRate, cue, unlockSpeed,
    scrub,
    barRef,
    barPct,
    onDown,
    onMove,
    onUp,
    onBarDown,
    onBarMove,
    onBarUp,
  };
}
