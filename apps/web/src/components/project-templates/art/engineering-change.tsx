import { GitCompare } from "lucide-react";
import { AccentCard, ArtFrame, Badge, FlowArrow, Panel } from "./primitives";
import type { TemplateArtProps } from "./types";

/** An old revision and a new one, with the change carried from one to the other. */
export default function EngineeringChangeArt({ className }: TemplateArtProps) {
  return (
    <ArtFrame accent={4} className={className}>
      <Panel h={150} w={112} x={24} y={40} />
      <AccentCard h={30} lines={1} outline w={88} x={36} y={60} />
      <AccentCard h={30} lines={1} outline w={88} x={36} y={100} />
      <Panel h={150} w={112} x={184} y={40} />
      <AccentCard h={30} lines={1} outline w={88} x={196} y={60} />
      <AccentCard h={30} lines={1} w={88} x={196} y={100} />
      <FlowArrow bend={0.25} from={[130, 115]} to={[192, 115]} tone="accent" />
      <Badge icon={GitCompare} sparks="top-right" x={262} y={160} />
    </ArtFrame>
  );
}
