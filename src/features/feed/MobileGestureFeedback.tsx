import { fmtTime } from "../../shared/api/api";
import { tr } from "../../shared/i18n";
import { IChevronUp, IChevR, ILockF } from "../../shared/ui/icons";
import { Button } from "../../shared/ui/ios/controls";
import type { MobileGestureCue } from "./mobileHold";

export default function MobileGestureFeedback({ cue, lockedRate, onUnlock }: {
  cue: MobileGestureCue | null;
  lockedRate: number;
  onUnlock: () => void;
}) {
  const side = cue?.kind === "jump" ? cue.zone : cue?.kind === "rewind" ? "left" : "center";
  const label = cue?.kind === "jump"
    ? (cue.seconds > 0
      ? (cue.zone === "left" ? tr("后退 {0} 秒", cue.seconds) : tr("前进 {0} 秒", cue.seconds))
      : (cue.zone === "left" ? tr("已到开头") : tr("已到末尾")))
    : cue?.kind === "rewind" ? tr("回退预览") : cue?.kind === "fast" ? tr("临时 {0} 倍速", cue.rate) : "";
  return <>
    {cue && <div className="mobile-gesture-cue" data-side={side} role="status" aria-label={label}>
      {side !== "center" && <IChevR size={16} className={side === "left" ? "rotate-180" : ""} />}
      {cue.kind === "rewind" ? <span aria-hidden="true">{label} {fmtTime(cue.target)}</span> : <span>{label}</span>}
    </div>}
    {cue?.kind === "fast" && cue.lock && <div data-speed-lock-target data-armed={cue.armed}
      className="mobile-speed-lock-target"
      style={{ left: cue.lock.x, top: cue.lock.y, width: cue.lock.width, height: cue.lock.height }}>
      {cue.armed ? <ILockF size={15} /> : <IChevronUp size={16} />}
      <span>{cue.armed ? tr("松手锁定") : tr("上滑锁定")}</span>
    </div>}
    {lockedRate > 0 && <Button data-speed-lock-active className="mobile-speed-lock-active mobile-idle-chrome"
      aria-label={tr("解除倍速锁定")} onClick={onUnlock}>
      <ILockF size={15} /><span>{lockedRate}×</span>
    </Button>}
  </>;
}
