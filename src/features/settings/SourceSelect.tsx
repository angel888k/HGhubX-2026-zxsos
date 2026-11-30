import { forwardRef, type SelectHTMLAttributes } from "react";
import { IChevronDown } from "../../shared/ui/icons";

export const SourceSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function SourceSelect({
  children, className = "", style, ...props
}, ref) {
  return (
    <span className={`relative block min-w-0 ${className}`}>
      <select {...props} ref={ref} className="ios-input block w-full appearance-none truncate" style={{ ...style, paddingInlineEnd: 40 }}>
        {children}
      </select>
      <IChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute end-4 top-1/2 -translate-y-1/2 text-mut" />
    </span>
  );
});
