import {
  buildElementDrawing,
  createElement,
  pathOpsToSvg,
  shapeOutline,
} from "@margaya/whiteboard";
import { cn } from "@/lib/cn";
import { defaultShapeSize, shapeSpec } from "./shapes";
import { type ClassicShape, isClassicShape, type ShapeChoice } from "./tools";

// Small outline icons for the shape library on a 24-unit grid, so they sit
// next to the toolbar's other icons. Library shapes use the board's own
// outlines, so an icon always looks like what it draws.

const CLASSIC_PATHS: Record<ClassicShape, string> = {
  rectangle: "M3 5h18v14H3z",
  roundedRectangle:
    "M7 5h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4z",
  ellipse: "M3 12a9 7 0 1 0 18 0a9 7 0 1 0-18 0z",
  diamond: "M12 3l9 9-9 9-9-9z",
};

/** Room for the outline inside the 24-unit icon. */
const ICON_BOX = 18;

const paths = new Map<ShapeChoice, string>();

/** The icon's path: the shape's default proportions, centred in the grid. */
export function shapeIconPath(shape: ShapeChoice): string {
  if (isClassicShape(shape)) return CLASSIC_PATHS[shape];
  const cached = paths.get(shape);
  if (cached) return cached;
  const size = defaultShapeSize(shape);
  const scale = ICON_BOX / Math.max(size.width, size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  const dx = (24 - width) / 2;
  const dy = (24 - height) / 2;
  const ops = shapeOutline(shape, width, height).map((op) => {
    const moved: (string | number)[] = [op[0]];
    for (let index = 1; index < op.length; index++) {
      const value = op[index] as number;
      moved.push(Math.round((value + (index % 2 === 1 ? dx : dy)) * 100) / 100);
    }
    return moved as unknown as typeof op;
  });
  const path = pathOpsToSvg(ops);
  paths.set(shape, path);
  return path;
}

/** Board units the hand-drawn icon is drawn at: small, so the wobble shows. */
const SKETCH_BOX = 48;
const sketchPaths = new Map<ShapeChoice, { d: string; viewBox: string }>();

/**
 * The hand-drawn look of a shape, drawn by the board's own renderer with a
 * fixed seed, so the picker previews exactly what the sketchy style draws.
 */
export function sketchIconPath(shape: ShapeChoice): {
  d: string;
  viewBox: string;
} {
  const cached = sketchPaths.get(shape);
  if (cached) return cached;
  const size = defaultShapeSize(shape);
  const scale = SKETCH_BOX / Math.max(size.width, size.height);
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const { type, ...fields } = shapeSpec(shape, 10);
  const element = createElement(type, {
    ...fields,
    width,
    height,
    sketch: 2,
    seed: 7,
    strokeWidth: 2,
    fillColor: "transparent",
  } as never);
  const drawing = buildElementDrawing(element, {
    theme: "light",
    measure: () => 0,
    background: "#ffffff",
  });
  const d = drawing.items
    .map((item) =>
      item.kind === "path" && item.stroke ? pathOpsToSvg(item.ops) : "",
    )
    .filter(Boolean)
    .join(" ");
  // Square view box centred on the shape, with room for the wobble.
  const side = SKETCH_BOX + 8;
  const result = {
    d,
    viewBox: `${(width - side) / 2} ${(height - side) / 2} ${side} ${side}`,
  };
  sketchPaths.set(shape, result);
  return result;
}

export function ShapeIcon({
  shape,
  className,
  sketchy = false,
}: {
  shape: ShapeChoice;
  className?: string;
  /** Show the hand-drawn look instead of the clean outline. */
  sketchy?: boolean;
}) {
  const sketch = sketchy ? sketchIconPath(shape) : null;
  return (
    <svg
      viewBox={sketch ? sketch.viewBox : "0 0 24 24"}
      fill="none"
      stroke="currentColor"
      // The hand-drawn icon is drawn at twice the scale, so its line is too.
      strokeWidth={sketch ? 4 : 1.75}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      data-shape={shape}
      data-sketchy={sketchy ? "" : undefined}
    >
      <path d={sketch ? sketch.d : shapeIconPath(shape)} />
    </svg>
  );
}
