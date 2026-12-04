import { ClipboardCheck } from "lucide-react";
import { ArtFrame, Badge, FlowArrow, Skeleton, Tick } from "./primitives";
import type { TemplateArtProps } from "./types";

/** A problem moving through the 8D steps, with a loop back when a fix did not hold. */
export default function CorrectiveActionsArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={2} className={className}>
      <Skeleton.Board
        cards={[2, 1, 2, 1]}
        columns={4}
        h={160}
        highlight={{ column: 1, card: 0 }}
        w={256}
        x={20}
        y={56}
      />
      <FlowArrow bend={-0.2} from={[240, 50]} to={[110, 50]} tone="accent" />
      <Tick x={250} y={106} />
      <Badge icon={ClipboardCheck} sparks="top-right" x={268} y={140} />
    </ArtFrame>
  );
}
