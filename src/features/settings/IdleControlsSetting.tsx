import { useId, type CSSProperties } from "react";
import { tr } from "../../shared/i18n";
import { useStore } from "../../shared/model/store";
import { Button, SegmentedControl } from "../../shared/ui/ios/controls";
import { ICompress } from "../../shared/ui/icons";

const DELAYS = [0, 3, 5, 10] as const;

export default function IdleControlsSetting() {
  const id = useId();
  const { fsIdleSecs, setFsIdleSecs, idleControlsTransparency, setIdleControlsTransparency } = useStore();
  return <>
    <div className="ios-settings-row flex-wrap">
      <span className="ios-setting-icon" aria-hidden="true"><ICompress size={16} /></span>
      <div className="flex-1 text-[14px] text-on">{tr("闲置时自动隐藏控件")}</div>
      <SegmentedControl className="w-full" aria-label={tr("闲置时自动隐藏控件")}
        activeIndex={DELAYS.findIndex(secs => secs === fsIdleSecs)}>
        {DELAYS.map(secs => <Button key={secs} type="button" aria-pressed={fsIdleSecs === secs}
          onClick={() => setFsIdleSecs(secs)}>{secs === 0 ? tr("关") : tr("{0}秒", secs)}</Button>)}
      </SegmentedControl>
    </div>
    {fsIdleSecs > 0 && <div className="ios-settings-row flex-wrap">
      <label htmlFor={id} className="flex-1 text-[14px] text-on">{tr("淡化透明度")}</label>
      <span className="text-[14px] text-on tabular-nums">{idleControlsTransparency}%</span>
      <input id={id} type="range" min={10} max={90} step={1} value={idleControlsTransparency}
        aria-valuetext={`${idleControlsTransparency}%`}
        onChange={event => setIdleControlsTransparency(event.currentTarget.valueAsNumber)}
        className="hg-range min-h-11 w-full focus-visible:outline-2 focus-visible:outline-primary"
        style={{ "--fill": `${(idleControlsTransparency - 10) * 100 / 80}%` } as CSSProperties} />
    </div>}
  </>;
}
