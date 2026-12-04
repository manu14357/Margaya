import { Handshake } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Avatar,
  Badge,
  FlowArrow,
  Skeleton,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** A new client handed over into the warehouse's lanes, with their own people along. */
export default function LogisticsClientOnboardingArt({
  className,
}: TemplateArtProps) {
  return (
    <ArtFrame accent={2} className={className}>
      <Skeleton.Board
        cards={[1, 2, 1]}
        columns={3}
        h={160}
        highlight={{ column: 0, card: 0 }}
        w={176}
        x={128}
        y={48}
      />
      <AccentCard avatar h={44} tilt={-5} w={84} x={22} y={98} />
      <FlowArrow bend={-0.3} from={[106, 124]} to={[142, 112]} tone="accent" />
      <Avatar r={14} x={44} y={170} />
      <Avatar r={11} tone="accent-5" x={74} y={176} />
      <Badge icon={Handshake} sparks="top-left" x={58} y={56} />
    </ArtFrame>
  );
}
