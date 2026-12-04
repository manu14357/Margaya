import { Undo2 } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Badge,
  FlowArrow,
  Skeleton,
  Tick,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** A returned parcel joining the case list, its credit approved before it is given. */
export default function ReturnsRmaArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={3} className={className}>
      <Skeleton.Rows h={170} highlight={1} n={5} w={196} x={104} y={44} />
      <Tick r={10} x={272} y={112} />
      <AccentCard h={44} lines={1} tilt={-6} w={64} x={22} y={124} />
      <FlowArrow bend={0.3} from={[86, 150]} to={[116, 118]} tone="accent" />
      <Badge icon={Undo2} sparks="top-left" x={58} y={68} />
    </ArtFrame>
  );
}
