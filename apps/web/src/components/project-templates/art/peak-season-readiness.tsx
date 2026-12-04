import { TrendingUp } from "lucide-react";
import { ArtFrame, Badge, Dot, Panel, Skeleton, Tick } from "./primitives";
import type { TemplateArtProps } from "./types";

/** Volume climbing toward peak beside a red, amber and green readiness light. */
export default function PeakSeasonReadinessArt({
  className,
}: TemplateArtProps) {
  return (
    <ArtFrame accent={5} className={className}>
      <Skeleton.Chart
        h={166}
        highlight={4}
        values={[0.3, 0.42, 0.56, 0.74, 0.96]}
        w={200}
        x={20}
        y={44}
      />
      <Panel h={100} w={48} x={244} y={98} />
      <Dot r={9} tone="soft-7" x={268} y={118} />
      <Dot r={9} tone="soft-5" x={268} y={146} />
      <Tick r={10} tone="accent-1" x={268} y={176} />
      <Badge icon={TrendingUp} sparks="top-right" x={268} y={56} />
    </ArtFrame>
  );
}
