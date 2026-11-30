export const HOLD_DELAY_MS = 280;
export const DOUBLE_TAP_MS = 230;
export const TAP_JUMP_SECS = 10;
export const HOLD_SPEED_STEPS = [1.5, 2, 2.5, 3] as const;
const HOLD_SPEED_NOTCH_PX = 40;
const HOLD_SPEED_LANE_PX = 30;
const LOCK_UP_PX = 32;
export const SIDE_ZONE_FRACTION = 0.30;
export type GestureZone = "left" | "center" | "right";
export type SpeedLockTarget = { x: number; y: number; width: number; height: number };
export type MobileGestureCue =
  | { kind: "jump"; zone: "left" | "right"; seconds: number }
  | { kind: "fast"; rate: number; lock: SpeedLockTarget | null; armed: boolean };
export type SpeedHold = { step: number; anchorX: number; laneX: number; lock: SpeedLockTarget | null; armed: boolean };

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
    y: Math.max(minY, y - Math.min(112, Math.max(64, height * .17))),
    width: size,
    height: halfHeight * 2,
  };
}

export function hitSpeedLock(target: SpeedLockTarget | null, x: number, y: number, startY: number) {
  return !!target && startY - y >= LOCK_UP_PX
    && Math.abs(target.x - x) <= target.width / 2 && Math.abs(target.y - y) <= target.height / 2;
}

export function startSpeedHold(point: HoldPoint, baseRate: number): SpeedHold {
  return {
    step: baseRate >= 2 ? 2 : 1,
    anchorX: point.x,
    laneX: point.x,
    lock: getSpeedLockTarget(point.x, point.y, point.width, point.height),
    armed: false,
  };
}

export function moveSpeedHold(hold: SpeedHold, point: HoldPoint, startY: number): SpeedHold {
  const armed = hitSpeedLock(hold.lock, point.x, point.y, startY);
  // An upward approach must not change the rate or move the target away from the finger.
  const vertical = Math.abs(point.y - startY);
  if (armed || vertical > HOLD_SPEED_LANE_PX) {
    return armed === hold.armed ? hold : { ...hold, armed };
  }
  const dx = point.x - hold.anchorX;
  const notches = Math.abs(dx) > vertical ? Math.trunc(dx / HOLD_SPEED_NOTCH_PX) : 0;
  const step = Math.max(0, Math.min(HOLD_SPEED_STEPS.length - 1, hold.step + notches));
  // Consume overshoot at either extreme so reversing direction responds one notch later.
  const anchorX = notches && step !== hold.step + notches
    ? point.x
    : hold.anchorX + (step - hold.step) * HOLD_SPEED_NOTCH_PX;
  const laneDx = Math.abs(point.x - hold.laneX);
  const shiftLane = laneDx >= 12 && laneDx > vertical;
  const laneX = shiftLane ? point.x : hold.laneX;
  const lock = shiftLane ? getSpeedLockTarget(laneX, startY, point.width, point.height) : hold.lock;
  if (step === hold.step && anchorX === hold.anchorX && !shiftLane && !hold.armed) return hold;
  return { step, anchorX, laneX, lock, armed: false };
}
