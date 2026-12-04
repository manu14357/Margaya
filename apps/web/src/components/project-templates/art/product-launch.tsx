import { Rocket } from "lucide-react";
import { ArtFrame, Badge, Skeleton } from "./primitives";
import type { TemplateArtProps } from "./types";

/** Phases on a timeline that count back from the launch day. */
export default function ProductLaunchArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={3} className={className}>
      <Skeleton.Timeline
        bars={[
          [0, 0.24],
          [0.18, 0.3],
          [0.4, 0.3],
          [0.62, 0.24],
          [0.82, 0.16],
        ]}
        h={170}
        highlight={4}
        today={0.82}
        w={264}
        x={20}
        y={38}
      />
      <Badge icon={Rocket} sparks="top-right" x={270} y={58} />
    </ArtFrame>
  );
}
