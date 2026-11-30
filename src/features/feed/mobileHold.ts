export const HOLD_DELAY_MS = 280;
export const DOUBLE_TAP_MS = 230;
export const TAP_JUMP_SECS = 10;
export const REWIND_SPEED = 3;
export const SIDE_ZONE_FRACTION = 0.30;
export type GestureZone = "left" | "center" | "right";
export type SpeedLockTarget = { x: number; y: number; width: number; height: number };
export type MobileGestureCue =
  | { kind: "jump"; zone: "left" | "right"; seconds: number }
  | { kind: "rewind"; target: number }
  | { kind: "fast"; rate: number; lock: SpeedLockTarget | null; armed: boolean };

export type HoldRotation = 0 | 90;
export type HoldRect = { left: number; top: number; width: number; height: number };

/** Invert the CSS-rotated landscape stage; native landscape is already in player coordinates. */
export function getHoldPoint(clientX: number, clientY: number, rect: HoldRect, rotation: HoldRotation = 0) {
  return rotation === 90
    ? { x: clientY - rect.top, y: rect.left + rect.width - clientX, width: rect.height, height: rect.width }
    : { x: clientX - rect.left, y: clientY - rect.top, width: rect.width, height: rect.height };
}

export function getGestureZone(x: number, width: number): GestureZone {
  if (!Number.isFinite(x) || !Number.isFinite(width) || width <= 0) return "center";
  const position = x / width;
  return position < SIDE_ZONE_FRACTION ? "left" : position > 1 - SIDE_ZONE_FRACTION ? "right" : "center";
}

export function clampGestureSeek(time: number, duration: number) {
  // The player treats the last 0.3s as an ended fallback; side taps must not directly trigger it.
  return Math.max(0, Math.min(duration - 0.4, time));
}

/** Keep the lock within thumb reach, above the starting point and inside the player. */
export function getSpeedLockTarget(x: number, y: number, width: number, height: number): SpeedLockTarget | null {
  const upper = Math.min(92, height * 0.23);
  if (y < upper + 36 || width < 220) return null;
  const size = Math.min(144, Math.max(100, width * .27));
  return {
    x: Math.min(width - size / 2 - 12, x),
    y: Math.max(upper, y - Math.min(120, Math.max(68, height * .20))),
    width: size,
    height: 52,
  };
}

export function hitSpeedLock(target: SpeedLockTarget | null, x: number, y: number, startY: number) {
  return !!target && startY - y >= 32
    && Math.abs(target.x - x) <= target.width / 2 && Math.abs(target.y - y) <= target.height / 2;
}
