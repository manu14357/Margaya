import { Forklift } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Badge,
  Cross,
  FlowArrow,
  Skeleton,
  Tick,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** A pre-shift checklist with one failed item turning into a repair. */
export default function DailyEquipmentChecksArt({
  className,
}: TemplateArtProps) {
  return (
    <ArtFrame accent={2} className={className}>
      <Skeleton.Rows h={176} highlight={2} n={5} w={196} x={20} y={36} />
      <Tick r={8} x={188} y={80} />
      <Tick r={8} x={188} y={104} />
      <Cross x={188} y={128} />
      <Tick r={8} x={188} y={152} />
      <FlowArrow bend={0.3} from={[202, 134]} to={[236, 156]} tone="accent" />
      <AccentCard h={40} tilt={4} tone="accent-7" w={70} x={234} y={146} />
      <Badge icon={Forklift} sparks="top-right" x={266} y={76} />
    </ArtFrame>
  );
}
