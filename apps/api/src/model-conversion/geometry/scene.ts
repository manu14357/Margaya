// What every reader produces and the writer, the picture and the
// measurements consume. Plain typed arrays, no 3D library: this runs in the
// converter's own process.

export type Rgb = [number, number, number];

/** Triangles of one colour: `count` indices from `first`. */
export type ColorGroup = { color: Rgb | null; first: number; count: number };

/** One solid or mesh. Colours are linear RGB, 0..1. */
export type Body = {
  name: string;
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  groups: ColorGroup[];
  /** Linear RGB per vertex, for mesh files that colour vertices. */
  vertexColor?: Float32Array | null;
};

export type SceneNode = {
  name: string;
  /** Indices into `ModelScene.bodies`. */
  bodies: number[];
  children: SceneNode[];
};

export type ModelScene = {
  root: SceneNode;
  bodies: Body[];
  /** Which way is up in the file's own axes. */
  up: "y" | "z";
  /** Millimetres per unit of the file. */
  unit: number;
  /** Drawn with its feature edges, as CAD models are. */
  cad: boolean;
};

export type Bounds = { min: Rgb; max: Rgb };

export function triangleCount(scene: Pick<ModelScene, "bodies">): number {
  let total = 0;
  for (const body of scene.bodies) total += body.index.length / 3;
  return total;
}

/** The box of some positions, or null without any finite vertex. */
export function boundsOf(bodies: readonly Body[]): Bounds | null {
  const min: Rgb = [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];
  const max: Rgb = [
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  for (const { position } of bodies) {
    for (let at = 0; at < position.length; at += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = position[at + axis] as number;
        if (value < (min[axis] as number)) min[axis] = value;
        if (value > (max[axis] as number)) max[axis] = value;
      }
    }
  }
  return min[0] <= max[0] && min[1] <= max[1] && min[2] <= max[2]
    ? { min, max }
    : null;
}

export function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(value: number): number {
  return value <= 0.0031308
    ? value * 12.92
    : 1.055 * value ** (1 / 2.4) - 0.055;
}

/** Bodies without a colour of their own (the viewer's neutral grey). */
export const NEUTRAL: Rgb = [0xb8, 0xc2, 0xbd].map((channel) =>
  srgbToLinear(channel / 255),
) as Rgb;
