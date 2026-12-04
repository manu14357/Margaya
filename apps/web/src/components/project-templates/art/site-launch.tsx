import { Warehouse } from "lucide-react";
import { ArtFrame, Badge, Flag, Skeleton, Tick } from "./primitives";
import type { TemplateArtProps } from "./types";

/** A new building beside its go-live checklist, most items ticked and the flag ready. */
export default function SiteLaunchArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={1} className={className}>
      <Skeleton.Rows h={170} highlight={3} n={5} w={196} x={104} y={40} />
      <Tick r={8} x={128} y={84} />
      <Tick r={8} x={128} y={108} />
      <Tick r={8} x={128} y={132} />
      <Flag h={44} x={58} y={180} />
      <Badge icon={Warehouse} size={52} sparks="top-left" x={60} y={78} />
    </ArtFrame>
  );
}
