import { TriangleAlert } from "lucide-react";
import {
  AccentCard,
  ArtFrame,
  Badge,
  FlowArrow,
  Skeleton,
  Tick,
} from "./primitives";
import type { TemplateArtProps } from "./types";

/** A nameless report form feeding the steps every report takes before it closes. */
export default function SafetyIncidentsArt({ className }: TemplateArtProps) {
  const card = { h: 32, w: 96, x: 196 } as const;
  return (
    <ArtFrame accent={7} className={className}>
      <Skeleton.Form fields={3} h={164} w={128} x={20} y={48} />
      <FlowArrow bend={0.25} from={[154, 112]} to={[192, 80]} tone="accent" />
      <AccentCard {...card} lines={1} tone="soft" y={64} />
      <AccentCard {...card} lines={1} y={108} />
      <AccentCard {...card} lines={1} outline y={152} />
      <Tick x={288} y={110} />
      <Badge icon={TriangleAlert} sparks="top-right" x={138} y={52} />
    </ArtFrame>
  );
}
