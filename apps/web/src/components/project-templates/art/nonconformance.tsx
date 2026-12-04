import { PackageX } from "lucide-react";
import { ArtFrame, Badge, Dot, Skeleton } from "./primitives";
import type { TemplateArtProps } from "./types";

/** A list of held material, one lot flagged and waiting for its disposition. */
export default function NonconformanceArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={7} className={className}>
      <Skeleton.Rows h={176} highlight={2} n={5} w={248} x={24} y={36} />
      <Dot r={5} tone="accent" x={48} y={124} />
      <Badge icon={PackageX} sparks="top-left" x={262} y={60} />
    </ArtFrame>
  );
}
