import { ClipboardList } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Badge,
  Dot,
  FlowArrow,
  Skeleton,
  Tick,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** An audit's findings list, one open finding carried to a fix that is checked. */
export default function AuditsFindingsArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={8} className={className}>
      <Skeleton.Rows h={170} highlight={2} n={5} w={190} x={110} y={40} />
      <Tick r={7} x={134} y={84} />
      <Tick r={7} x={134} y={108} />
      <Dot r={5} tone="accent-7" x={272} y={132} />
      <FlowArrow bend={-0.3} from={[118, 142]} to={[96, 152]} tone="accent" />
      <AccentCard h={42} tilt={-5} w={74} x={18} y={130} />
      <Tick x={88} y={132} />
      <Badge icon={ClipboardList} sparks="top-left" x={56} y={66} />
    </ArtFrame>
  );
}
