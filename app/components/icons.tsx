/**
 * Inline SVG icons. Text glyphs (stars, sparkles, arrows) depend on symbol fonts and show as empty
 * boxes on machines without them, so icons are drawn here. All use currentColor and are decorative:
 * the button or label next to them carries the accessible name.
 */
import type { SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children"> & { size?: number };

function Svg({ size = 16, ...rest }: IconProps & { children: React.ReactNode }) {
  return <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false" {...rest} />;
}

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const STAR = "M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z";

export function StarIcon({ filled = false, ...props }: IconProps & { filled?: boolean }) {
  return (
    <Svg {...props}>
      <path d={STAR} {...STROKE} fill={filled ? "currentColor" : "none"} />
    </Svg>
  );
}

export function SparkleIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 1.5c.5 3.2 1.8 4.9 5 5.5-3.2.6-4.5 2.3-5 5.5-.5-3.2-1.8-4.9-5-5.5 3.2-.6 4.5-2.3 5-5.5z" fill="currentColor" />
      <path d="M13 11.2c.2 1.2.7 1.8 1.9 2-1.2.2-1.7.8-1.9 2-.2-1.2-.7-1.8-1.9-2 1.2-.2 1.7-.8 1.9-2z" fill="currentColor" />
    </Svg>
  );
}

export function TrendIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2 11.5l4-4 2.5 2.5L14 4.5M10.5 4.5H14V8" {...STROKE} />
    </Svg>
  );
}

export function MicIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="5.75" y="1.8" width="4.5" height="7.2" rx="2.25" {...STROKE} />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.2" {...STROKE} />
    </Svg>
  );
}

export function ImageIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2" y="3" width="12" height="10" rx="1.8" {...STROKE} />
      <circle cx="5.7" cy="6.5" r="1.1" fill="currentColor" />
      <path d="M2.5 12l3.7-3.4 2.6 2.3 2-1.7 3.2 2.8" {...STROKE} />
    </Svg>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 13V3M3.8 7.2L8 3l4.2 4.2" {...STROKE} strokeWidth={1.6} />
    </Svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.8h-2.8" {...STROKE} />
    </Svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 4l8 8M12 4l-8 8" {...STROKE} />
    </Svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 3v10M3 8h10" {...STROKE} />
    </Svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 6l4 4 4-4" {...STROKE} />
    </Svg>
  );
}
