import { ChevronsUp } from "lucide-react";
import { ArtFrame, Badge, Dot, FlowArrow, Skeleton } from "./primitives";
import type { TemplateArtProps } from "./types";

/** Three tier boards, with a problem moving up until it reaches someone who can solve it. */
export default function TierMeetingsArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={6} className={className}>
      <Skeleton.Board
        cards={[3, 2, 1]}
        columns={3}
        h={150}
        highlight={{ column: 2, card: 0 }}
        w={236}
        x={20}
        y={60}
      />
      <FlowArrow bend={0.22} from={[66, 52]} to={[134, 52]} />
      <FlowArrow bend={0.22} from={[140, 52]} to={[208, 52]} tone="accent" />
      <Dot r={5} tone="accent-7" x={88} y={160} />
      <Badge icon={ChevronsUp} sparks="top-right" x={276} y={150} />
    </ArtFrame>
  );
}
