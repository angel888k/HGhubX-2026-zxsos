export const HOLD_DELAY_MS = 280;
export const DOUBLE_TAP_MS = 230;
export const TAP_JUMP_SECS = 10;
export const HOLD_SPEED_STEPS = [1.5, 2, 2.5, 3] as const;
const HOLD_SPEED_NOTCH_PX = 28;
const SPEED_REVERSAL_SLOP_PX = 6;
const LOCK_APPROACH_PX = 22;
const LOCK_RETREAT_PX = 14;
const LOCK_UP_PX = 32;
export const SIDE_ZONE_FRACTION = 0.30;
export type GestureZone = "left" | "center" | "right";
export type SpeedLockTarget = { x: number; y: number; width: number; height: number };
export type MobileGestureCue =
  | { kind: "jump"; zone: "left" | "right"; seconds: number }
  | { kind: "fast"; rate: number; lock: SpeedLockTarget | null; armed: boolean };
export type SpeedHold = {
  step: number;
  anchorX: number;
  extremeX: number;
  direction: -1 | 0 | 1;
  laneX: number;
  laneY: number;
  lock: SpeedLockTarget | null;
  approachingLock: boolean;
  armed: boolean;
};

export type HoldRotation = 0 | 90;
export type HoldRect = { left: number; top: number; width: number; height: number };

/** Invert the CSS-rotated landscape stage; native landscape is already in player coordinates. */
export type HoldPoint = { x: number; y: number; width: number; height: number };

export function getHoldPoint(clientX: number, clientY: number, rect: HoldRect, rotation: HoldRotation = 0): HoldPoint {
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

/** Keep the lock above the thumb and fully inside the visible stage. */
function getSpeedLockTarget(x: number, y: number, width: number, height: number): SpeedLockTarget | null {
  const halfHeight = 24;
  const minY = Math.min(72, height * .18, y - LOCK_UP_PX);
  if (minY < halfHeight + 4 || width < 180) return null;
  const size = Math.min(144, Math.max(108, width * .30));
  const inset = size / 2 + 10;
  return {
    x: Math.max(inset, Math.min(width - inset, x)),
    y: Math.max(minY, y - Math.min(82, Math.max(56, height * .13))),
    width: size,
    height: halfHeight * 2,
  };
}

function hitSpeedLock(target: SpeedLockTarget | null, x: number, y: number, startY: number) {
  return !!target && startY - y >= LOCK_UP_PX
    && Math.abs(target.x - x) <= target.width / 2 && Math.abs(target.y - y) <= target.height / 2;
}

export function startSpeedHold(point: HoldPoint, baseRate: number): SpeedHold {
  return {
    step: baseRate >= 2 ? 2 : 1,
    anchorX: point.x,
    extremeX: point.x,
    direction: 0,
    laneX: point.x,
    laneY: point.y,
    lock: getSpeedLockTarget(point.x, point.y, point.width, point.height),
    approachingLock: false,
    armed: false,
  };
}

function trackSpeedDetent(hold: SpeedHold, x: number) {
  let { anchorX, extremeX, direction } = hold;
  const fromExtreme = x - extremeX;
  // Small jitter keeps the current direction; a real turn counts from the peak, not the old detent.
  if (Math.abs(fromExtreme) >= SPEED_REVERSAL_SLOP_PX && Math.sign(fromExtreme) !== direction) {
    anchorX = extremeX;
    direction = fromExtreme > 0 ? 1 : -1;
  }
  if ((x - extremeX) * direction > 0) extremeX = x;
  const notches = Math.trunc((x - anchorX) / HOLD_SPEED_NOTCH_PX);
  const maxStep = HOLD_SPEED_STEPS.length - 1;
  const step = Math.max(0, Math.min(maxStep, hold.step + notches));
  const atEnd = direction === 1 && step === maxStep || direction === -1 && step === 0;
  return { step, anchorX: atEnd ? extremeX : anchorX + (step - hold.step) * HOLD_SPEED_NOTCH_PX, extremeX, direction };
}

export function moveSpeedHold(hold: SpeedHold, point: HoldPoint): SpeedHold {
  const dx = point.x - hold.laneX;
  const rise = hold.laneY - point.y;
  const lock = hold.lock;
  const insideLock = hitSpeedLock(lock, point.x, point.y, hold.laneY);
  const approachingLock = !!lock && (hold.approachingLock
    ? rise >= LOCK_RETREAT_PX && Math.abs(point.x - lock.x) <= lock.width / 2 + 28
    : rise >= LOCK_APPROACH_PX && (rise >= Math.abs(dx) * 1.2 || insideLock));
  if (approachingLock) {
    // Once an upward approach has won, leave both the target and rate still until the user retreats.
    return hold.approachingLock && insideLock === hold.armed
      ? hold : { ...hold, approachingLock: true, armed: insideLock };
  }

  // Thumb arcs can tune at a different height. After leaving the lock approach, start a fresh horizontal move.
  const tuning = hold.approachingLock
    ? { step: hold.step, anchorX: point.x, extremeX: point.x, direction: 0 as const }
    : trackSpeedDetent(hold, point.x);
  const steer = hold.approachingLock || (Math.abs(dx) >= 12 && (rise <= 0 || Math.abs(dx) >= rise * .84));
  if (!steer && tuning.step === hold.step && tuning.anchorX === hold.anchorX
    && tuning.extremeX === hold.extremeX && tuning.direction === hold.direction) return hold;
  return {
    ...tuning,
    laneX: steer ? point.x : hold.laneX,
    laneY: steer ? point.y : hold.laneY,
    lock: steer ? getSpeedLockTarget(point.x, point.y, point.width, point.height) : lock,
    approachingLock: false,
    armed: false,
  };
}
