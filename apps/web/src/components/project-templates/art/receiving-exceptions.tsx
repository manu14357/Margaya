import { Truck } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Badge,
  Dot,
  Flag,
  FlowArrow,
  Skeleton,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** Receipts from the dock, one flagged as an exception and claimed before its deadline. */
export default function ReceivingExceptionsArt({
  className,
}: TemplateArtProps) {
  return (
    <ArtFrame accent={5} className={className}>
      <Skeleton.Rows h={170} highlight={1} n={5} w={206} x={20} y={44} />
      <Flag h={32} x={198} y={118} />
      <FlowArrow bend={0.3} from={[230, 124]} to={[248, 148]} tone="accent" />
      <AccentCard h={40} tilt={4} w={66} x={238} y={150} />
      <Dot r={6} tone="accent-7" x={298} y={152} />
      <Badge icon={Truck} sparks="top-right" x={266} y={72} />
    </ArtFrame>
  );
}
