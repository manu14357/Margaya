import { MessageSquareWarning } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Avatar,
  Badge,
  FlowArrow,
  Skeleton,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** A complaint entering the contain-and-answer steps, with a request passed on to a supplier. */
export default function CustomerComplaintsArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={4} className={className}>
      <Skeleton.Board
        cards={[1, 2, 1]}
        columns={3}
        h={160}
        highlight={{ column: 0, card: 0 }}
        w={190}
        x={114}
        y={52}
      />
      <AccentCard avatar h={44} tilt={-6} w={80} x={18} y={86} />
      <FlowArrow bend={-0.3} from={[100, 118]} to={[128, 112]} tone="accent" />
      <FlowArrow dashed bend={-0.3} from={[124, 172]} to={[74, 174]} />
      <Avatar r={14} tone="accent-5" x={54} y={172} />
      <Badge icon={MessageSquareWarning} sparks="top-left" x={58} y={46} />
    </ArtFrame>
  );
}
