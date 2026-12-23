// How a model is first seen, shared by the viewer, its thumbnails and (with
// the same numbers) the picture the server draws, so all three line up:
// from 45 degrees round and 35 up, as close as the whole model fits.

/** Edge of the square thumbnail, in pixels. */
export const THUMBNAIL_SIZE = 300;
/** Vertical field of view, in degrees. */
export const VIEW_FOV = 45;
/** Room left at the edges, as a share of the view. */
export const VIEW_MARGIN = 0.08;

const AZIMUTH = Math.PI / 4;
const ELEVATION = (35 * Math.PI) / 180;

export type Vec3 = [number, number, number];

/** Unit vector from the model's centre to the camera, Y up. */
export const HOME_DIRECTION: Vec3 = [
  Math.sin(AZIMUTH) * Math.cos(ELEVATION),
  Math.sin(ELEVATION),
  Math.cos(AZIMUTH) * Math.cos(ELEVATION),
];

function normalize([x, y, z]: Vec3): Vec3 {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/**
 * How far along `direction` the camera has to be so a box of `size`, centred
 * on the target, fits a view of `aspect` (width / height). Every corner is
 * checked, so a long part fills a wide view and still fits a narrow one.
 */
export function fitDistance(
  size: Vec3,
  direction: Vec3,
  aspect: number,
  margin = VIEW_MARGIN,
): number {
  const back = normalize(direction);
  // Looking straight down, any sideways axis will do.
  const right: Vec3 =
    Math.hypot(back[0], back[2]) > 1e-6
      ? normalize([back[2], 0, -back[0]])
      : [1, 0, 0];
  const up: Vec3 = [
    back[1] * right[2] - back[2] * right[1],
    back[2] * right[0] - back[0] * right[2],
    back[0] * right[1] - back[1] * right[0],
  ];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vertical = Math.tan((VIEW_FOV * Math.PI) / 360) * (1 - margin);
  const horizontal = vertical * (aspect > 0 ? aspect : 1);
  let distance = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const point: Vec3 = [
      ((corner & 1 ? 1 : -1) * size[0]) / 2,
      ((corner & 2 ? 1 : -1) * size[1]) / 2,
      ((corner & 4 ? 1 : -1) * size[2]) / 2,
    ];
    distance = Math.max(
      distance,
      dot(back, point) +
        Math.max(
          Math.abs(dot(right, point)) / horizontal,
          Math.abs(dot(up, point)) / vertical,
        ),
    );
  }
  return distance > 0 && Number.isFinite(distance) ? distance : 1;
}
