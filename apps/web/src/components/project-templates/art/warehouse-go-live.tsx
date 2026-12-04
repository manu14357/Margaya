import { ArrowRightLeft } from "lucide-react";
import { ArtFrame, Badge, Cross, Flag, Skeleton, Tick } from "./primitives";
import type { TemplateArtProps } from "./types";

/** Build, test and convert toward a flagged cutover, with one failed test held back. */
export default function WarehouseGoLiveArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={3} className={className}>
      <Skeleton.Timeline
        bars={[
          [0, 0.36],
          [0.24, 0.3],
          [0.4, 0.3],
          [0.62, 0.18],
          [0.8, 0.2],
        ]}
        h={170}
        highlight={3}
        w={244}
        x={20}
        y={40}
      />
      <Tick r={8} x={143} y={80} />
      <Cross r={8} x={174} y={102} />
      <Flag h={30} x={218} y={68} />
      <Badge icon={ArrowRightLeft} sparks="top-right" x={276} y={150} />
    </ArtFrame>
  );
}
