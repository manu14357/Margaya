import { describe, expect, it } from "vitest";
import {
  fitDistance,
  HOME_DIRECTION,
  THUMBNAIL_SIZE,
  type Vec3,
  VIEW_FOV,
} from "./model-view";

const half = Math.tan((VIEW_FOV * Math.PI) / 360);

/** Where each corner of the box lands, -1..1 being the edge of the view. */
function corners(size: Vec3, direction: Vec3, aspect: number) {
  const distance = fitDistance(size, direction, aspect, 0);
  const [bx, by, bz] = direction;
  const flat = Math.hypot(bx, bz);
  const right = [bz / flat, 0, -bx / flat];
  const up = [
    by * (right[2] as number),
    bz * (right[0] as number) - bx * (right[2] as number),
    -by * (right[0] as number),
  ];
  return [0, 1, 2, 3, 4, 5, 6, 7].map((corner) => {
    const point = size.map(
      (edge, axis) => ((corner >> axis) & 1 ? 1 : -1) * (edge / 2),
    );
    const dot = (axis: readonly number[]) =>
      axis.reduce((sum, value, at) => sum + value * (point[at] as number), 0);
    const away = distance - dot(direction);
    return [dot(right) / (away * half * aspect), dot(up) / (away * half)].map(
      Math.abs,
    ) as [number, number];
  });
}

describe("the opening view", () => {
  it("looks from 45 degrees round and 35 above", () => {
    const [x, y, z] = HOME_DIRECTION;
    expect(x).toBeCloseTo(z, 6);
    expect(Math.asin(y)).toBeCloseTo((35 * Math.PI) / 180, 6);
    expect(THUMBNAIL_SIZE).toBe(300);
  });

  it.each([
    [[200, 84, 150], 16 / 9],
    [[200, 84, 150], 0.6],
    [[4000, 10, 10], 1],
    [[10, 4000, 10], 2.4],
  ] as Array<[Vec3, number]>)(
    "shows all of %j in a view of aspect %f, and fills it",
    (size, aspect) => {
      const seen = corners(size, HOME_DIRECTION, aspect).flat();
      expect(Math.max(...seen)).toBeCloseTo(1, 4);
    },
  );

  it("leaves a margin and copes with an empty model", () => {
    const size: Vec3 = [10, 10, 10];
    expect(fitDistance(size, HOME_DIRECTION, 1)).toBeGreaterThan(
      fitDistance(size, HOME_DIRECTION, 1, 0),
    );
    expect(fitDistance([0, 0, 0], HOME_DIRECTION, 1)).toBe(1);
    expect(fitDistance([Number.NaN, 1, 1], HOME_DIRECTION, 1)).toBeGreaterThan(
      0,
    );
    // Straight from above there is no "sideways" to work out.
    expect(fitDistance(size, [0, 1, 0], 1)).toBeGreaterThan(5);
  });
});
