import { PowerOff } from "lucide-react";
import { ArtFrame, Badge, Skeleton, Tick } from "./primitives";
import type { TemplateArtProps } from "./types";

/** Work packages lined up back from the day the plant stops, then start-up. */
export default function PlantShutdownArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={4} className={className}>
      <Skeleton.Timeline
        bars={[
          [0, 0.3],
          [0.2, 0.34],
          [0.42, 0.28],
          [0.7, 0.18],
          [0.86, 0.14],
        ]}
        h={170}
        highlight={3}
        today={0.7}
        w={264}
        x={20}
        y={40}
      />
      <Tick r={8} x={139} y={80} />
      <Badge icon={PowerOff} sparks="top-right" x={215} y={46} />
    </ArtFrame>
  );
}
