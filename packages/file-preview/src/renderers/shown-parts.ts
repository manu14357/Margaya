import type { ComparedPart } from "./model-compare";
import type { OpenModel } from "./model-scene";

/** One part of the model on screen; lengths are mm along the file's axes. */
export type ShownPart = ComparedPart & {
  size: readonly [number, number, number];
};

/**
 * The parts of an open model for `compareParts`: its triangles and size
 * stand in for a shape no service has read.
 */
export function shownParts(model: OpenModel): ShownPart[] {
  return model.parts
    .filter((part) => !part.group)
    .map((part) => {
      const body = model.bodies[part.bodies[0] ?? -1];
      const [x, y, z] = body?.centre ?? [0, 0, 0];
      const size = body?.size ?? [0, 0, 0];
      return {
        id: part.partId,
        name: part.name,
        shape: `${body?.triangles ?? 0}|${size.map((value) => value.toFixed(2)).join("|")}`,
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
        size,
      };
    });
}
