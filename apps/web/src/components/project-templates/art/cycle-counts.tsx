import { ScanBarcode } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Badge,
  FlowArrow,
  Pill,
  Skeleton,
  Tick,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** Counted bins, one off by more than the tolerance and sent for investigation. */
export default function CycleCountsArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={1} className={className}>
      <Skeleton.Cards h={170} highlight={5} w={200} x={20} y={40} />
      <Tick r={8} x={80} y={56} />
      <Tick r={8} x={141} y={56} />
      <Pill solid tone="accent-5" w={44} x={160} y={112} />
      <FlowArrow bend={-0.3} from={[214, 168]} to={[244, 146]} tone="accent" />
      <AccentCard avatar h={44} tilt={-4} w={68} x={238} y={100} />
      <Badge icon={ScanBarcode} sparks="top-right" x={268} y={58} />
    </ArtFrame>
  );
}
