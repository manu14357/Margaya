import { type CSSProperties, useMemo } from "react";
import { cn } from "@/lib/cn";
import { qrMatrix, qrPath } from "@/lib/qr/qr-code";

/** A QR code as inline SVG, black on white in every theme so it scans. */
export function QrCodeImage({
  value,
  label,
  className,
  style,
}: {
  value: string;
  /** What the code opens, for screen readers. */
  label: string;
  className?: string;
  style?: CSSProperties;
}) {
  const matrix = useMemo(() => qrMatrix(value), [value]);
  const path = useMemo(() => qrPath(matrix), [matrix]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${matrix.size} ${matrix.size}`}
      shapeRendering="crispEdges"
      className={cn("block bg-white", className)}
      style={style}
    >
      <title>{label}</title>
      <rect width={matrix.size} height={matrix.size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
