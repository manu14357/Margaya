import { Gauge } from "lucide-react";
import { ArtFrame, Badge, Cross, Pill, Skeleton, Tick } from "./primitives";
import type { TemplateArtProps } from "./types";

/** Calibration due dates across the month: one passed, one out of tolerance and tagged. */
export default function CalibrationRegisterArt({
  className,
}: TemplateArtProps) {
  return (
    <ArtFrame accent={6} className={className}>
      <Skeleton.Calendar
        days={7}
        events={[9, 22, 25]}
        h={170}
        highlight={[4, 16]}
        w={220}
        x={20}
        y={40}
      />
      <Tick r={8} x={168} y={80} />
      <Cross r={8} x={111} y={142} />
      <Pill solid tone="accent-7" w={52} x={248} y={116} />
      <Badge icon={Gauge} sparks="top-right" x={270} y={68} />
    </ArtFrame>
  );
}
