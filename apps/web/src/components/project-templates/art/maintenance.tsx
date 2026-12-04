import { Wrench } from "lucide-react";
import { ArtFrame, Badge, Skeleton, Tick } from "./primitives";
import type { TemplateArtProps } from "./types";

/** Planned rounds that repeat across the month, one already done. */
export default function MaintenanceArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={6} className={className}>
      <Skeleton.Calendar
        days={7}
        events={[3, 17, 20]}
        h={176}
        highlight={[0, 7, 14, 21]}
        w={256}
        x={22}
        y={40}
      />
      <Tick x={60} y={80} />
      <Badge icon={Wrench} sparks="top-right" x={272} y={54} />
    </ArtFrame>
  );
}
