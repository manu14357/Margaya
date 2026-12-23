import type { Vec3 } from "./model-view";

// Where each part of a model stands and how it is drawn, told in part ids,
// so it survives the file being read again. Lengths are millimetres along
// the file's own axes.

export type ModelCamera = {
  position: Vec3;
  /** What the camera looks at and turns around. */
  target: Vec3;
};

/**
 * What to show of a model. An id may name a part or an assembly; the
 * closest one decides, so one part of a hidden assembly can stay.
 */
export type ModelPose = {
  /** When given, parts named nowhere are hidden; otherwise they are shown. */
  shown?: readonly string[] | null;
  /** Drawn see-through. */
  ghosted?: readonly string[];
  hidden?: readonly string[];
  /** Drawn in the marking colour. */
  marked?: readonly string[];
  /** Colours by part id, as "#rrggbb". */
  colors?: Readonly<Record<string, string>>;
  /** How far a part is moved; an assembly's move takes its parts along. */
  offsets?: Readonly<Record<string, Vec3>>;
  /** Null keeps the reader's own view. */
  camera?: ModelCamera | null;
};

/** How one body is drawn. */
export type BodyLook = {
  hidden: boolean;
  ghosted: boolean;
  /** "#rrggbb", or null for its own colours. */
  color: string | null;
};

export const MARK_COLOR = "#e8912d";

/** `chains`: per body its own id, then those of what holds it. */
export function looksOf(
  chains: ReadonlyArray<readonly string[]>,
  pose: ModelPose,
): BodyLook[] {
  const state = new Map<string, "shown" | "ghosted" | "hidden">();
  for (const id of pose.shown ?? []) state.set(id, "shown");
  for (const id of pose.ghosted ?? []) state.set(id, "ghosted");
  for (const id of pose.hidden ?? []) state.set(id, "hidden");
  const marked = new Set(pose.marked ?? []);
  const colors = pose.colors ?? {};
  return chains.map((chain) => {
    const named = chain.find((id) => state.has(id));
    const found = named ? state.get(named) : pose.shown ? "hidden" : "shown";
    const colored = chain.find((id) => colors[id]);
    return {
      hidden: found === "hidden",
      ghosted: found === "ghosted",
      color: chain.some((id) => marked.has(id))
        ? MARK_COLOR
        : colored
          ? (colors[colored] ?? null)
          : null,
    };
  });
}

/** How far each body is moved: its own move and those of what holds it. */
export function offsetsOf(
  chains: ReadonlyArray<readonly string[]>,
  offsets: Readonly<Record<string, Vec3>> = {},
): Vec3[] {
  return chains.map((chain) => {
    const sum: Vec3 = [0, 0, 0];
    for (const id of chain) {
      const move = offsets[id];
      if (!move) continue;
      sum[0] += move[0];
      sum[1] += move[1];
      sum[2] += move[2];
    }
    return sum;
  });
}

/**
 * An exploded view: every body moves away from the middle of the model, at
 * `amount` 1 to twice its distance.
 */
export function explodedOffsets(
  centres: readonly Vec3[],
  middle: Vec3,
  amount: number,
): Vec3[] {
  return centres.map((centre) => [
    (centre[0] - middle[0]) * amount,
    (centre[1] - middle[1]) * amount,
    (centre[2] - middle[2]) * amount,
  ]);
}

export type MeasuredDistance = {
  distance: number;
  /** Along the file's X, Y and Z. */
  along: Vec3;
};

export function distanceBetween(a: Vec3, b: Vec3): MeasuredDistance {
  const along: Vec3 = [
    Math.abs(b[0] - a[0]),
    Math.abs(b[1] - a[1]),
    Math.abs(b[2] - a[2]),
  ];
  return { distance: Math.hypot(...along), along };
}
