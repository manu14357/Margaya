import { crc32, deflateSync } from "node:zlib";
import {
  boundsOf,
  linearToSrgb,
  type ModelScene,
  NEUTRAL,
  type Rgb,
} from "./scene";

// The model's picture, drawn without a GPU: a z-buffer, the viewer's lights
// and its opening view (45 degrees round, 35 up), on a clear background so
// it sits on any theme. Drawn at twice the size and averaged down.

const FOV = 45;
const AZIMUTH = Math.PI / 4;
const ELEVATION = (35 * Math.PI) / 180;
const MARGIN = 0.08;
const SAMPLES = 2;

/** Unit vectors of the opening view, Y up. */
const BACK: Rgb = [
  Math.sin(AZIMUTH) * Math.cos(ELEVATION),
  Math.sin(ELEVATION),
  Math.cos(AZIMUTH) * Math.cos(ELEVATION),
];
const RIGHT: Rgb = [Math.cos(AZIMUTH), 0, -Math.sin(AZIMUTH)];
const UP: Rgb = [
  BACK[1] * RIGHT[2] - BACK[2] * RIGHT[1],
  BACK[2] * RIGHT[0] - BACK[0] * RIGHT[2],
  BACK[0] * RIGHT[1] - BACK[1] * RIGHT[0],
];

function unit(x: number, y: number, z: number): Rgb {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}
const KEY = unit(3, 5, 4);
const FILL = unit(-4, -2, -3);
/** The viewer's light from below, linear. */
const GROUND: Rgb = [0.246, 0.319, 0.402];

function dot(a: Rgb, x: number, y: number, z: number): number {
  return a[0] * x + a[1] * y + a[2] * z;
}

type Canvas = { side: number; depth: Float32Array; light: Float32Array };

/** `width` by `width` RGBA pixels; null for an empty model. */
export function drawScene(
  scene: ModelScene,
  edges: ReadonlyArray<Uint32Array | null>,
  width: number,
): Uint8Array | null {
  const box = boundsOf(scene.bodies);
  if (!box) return null;
  const side = width * SAMPLES;
  const canvas: Canvas = {
    side,
    depth: new Float32Array(side * side).fill(Number.NEGATIVE_INFINITY),
    light: new Float32Array(side * side * 3),
  };
  const center: Rgb = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  // A Z-up model is stood on its feet first.
  const turn = (x: number, y: number, z: number): Rgb =>
    scene.up === "z" ? [x, z, -y] : [x, y, z];
  const half = Math.tan((FOV * Math.PI) / 360);
  let distance = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const [x, y, z] = turn(
      (corner & 1 ? box.max[0] : box.min[0]) - center[0],
      (corner & 2 ? box.max[1] : box.min[1]) - center[1],
      (corner & 4 ? box.max[2] : box.min[2]) - center[2],
    );
    const aside = Math.max(
      Math.abs(dot(RIGHT, x, y, z)),
      Math.abs(dot(UP, x, y, z)),
    );
    distance = Math.max(
      distance,
      dot(BACK, x, y, z) + aside / (half * (1 - MARGIN)),
    );
  }
  if (!(distance > 0)) return null;
  const focal = side / 2 / half;

  scene.bodies.forEach((body, at) => {
    const vertices = body.position.length / 3;
    const screen = new Float32Array(vertices * 3);
    const normals = new Float32Array(vertices * 3);
    for (let from = 0; from < vertices * 3; from += 3) {
      const [x, y, z] = turn(
        (body.position[from] as number) - center[0],
        (body.position[from + 1] as number) - center[1],
        (body.position[from + 2] as number) - center[2],
      );
      const away = Math.max(distance - dot(BACK, x, y, z), distance * 1e-4);
      screen[from] = side / 2 + (dot(RIGHT, x, y, z) * focal) / away;
      screen[from + 1] = side / 2 - (dot(UP, x, y, z) * focal) / away;
      // Larger is nearer, and it changes evenly across the screen.
      screen[from + 2] = distance / away;
      normals.set(
        turn(
          body.normal[from] as number,
          body.normal[from + 1] as number,
          body.normal[from + 2] as number,
        ),
        from,
      );
    }
    for (const group of body.groups) {
      const color = group.color ?? NEUTRAL;
      for (let at3 = group.first; at3 < group.first + group.count; at3 += 3) {
        drawTriangle(
          canvas,
          screen,
          normals,
          (body.index[at3] as number) * 3,
          (body.index[at3 + 1] as number) * 3,
          (body.index[at3 + 2] as number) * 3,
          color,
          body.vertexColor ?? null,
        );
      }
    }
    const lines = edges[at];
    if (lines) drawLines(canvas, lines, screen);
  });

  return average(canvas, width);
}

function drawTriangle(
  { side, depth, light }: Canvas,
  screen: Float32Array,
  normals: Float32Array,
  a: number,
  b: number,
  c: number,
  color: Rgb,
  vertexColor: Float32Array | null,
): void {
  const ax = screen[a] as number;
  const ay = screen[a + 1] as number;
  const bx = screen[b] as number;
  const by = screen[b + 1] as number;
  const cx = screen[c] as number;
  const cy = screen[c + 1] as number;
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (!(Math.abs(area) > 1e-9)) return;
  const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
  const right = Math.min(side - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
  const top = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
  const bottom = Math.min(side - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
  for (let py = top; py <= bottom; py += 1) {
    const y = py + 0.5;
    for (let px = left; px <= right; px += 1) {
      const x = px + 0.5;
      const wa = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
      const wb = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
      const wc = 1 - wa - wb;
      if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
      const mix = (array: Float32Array, offset: number) =>
        wa * (array[a + offset] as number) +
        wb * (array[b + offset] as number) +
        wc * (array[c + offset] as number);
      const near = mix(screen, 2);
      const pixel = py * side + px;
      if (near <= (depth[pixel] as number)) continue;
      depth[pixel] = near;
      let nx = mix(normals, 0);
      let ny = mix(normals, 1);
      let nz = mix(normals, 2);
      // Both sides are lit: open surfaces have a back.
      const length =
        (Math.hypot(nx, ny, nz) || 1) * (dot(BACK, nx, ny, nz) < 0 ? -1 : 1);
      nx /= length;
      ny /= length;
      nz /= length;
      const sky = (ny + 1) / 2;
      const direct =
        (2.2 * Math.max(0, dot(KEY, nx, ny, nz)) +
          0.8 * Math.max(0, dot(FILL, nx, ny, nz))) /
        Math.PI;
      for (let channel = 0; channel < 3; channel += 1) {
        const ground = GROUND[channel] as number;
        const around = (1.6 / Math.PI) * (ground + (1 - ground) * sky);
        const own = vertexColor
          ? mix(vertexColor, channel)
          : (color[channel] as number);
        light[pixel * 3 + channel] = own * (around + direct);
      }
    }
  }
}

/** Towards the eye by this much, or a line sinks into its own faces. */
const LINE_LIFT = 1.004;

function drawLines(
  { side, depth, light }: Canvas,
  lines: Uint32Array,
  screen: Float32Array,
): void {
  for (let at = 0; at < lines.length; at += 2) {
    const a = (lines[at] as number) * 3;
    const b = (lines[at + 1] as number) * 3;
    const ax = screen[a] as number;
    const ay = screen[a + 1] as number;
    const dx = (screen[b] as number) - ax;
    const dy = (screen[b + 1] as number) - ay;
    const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)));
    if (steps > side * 4) continue;
    for (let step = 0; step <= steps; step += 1) {
      const share = steps ? step / steps : 0;
      const x = Math.floor(ax + dx * share);
      const y = Math.floor(ay + dy * share);
      if (x < 0 || y < 0 || x >= side || y >= side) continue;
      const near =
        ((screen[a + 2] as number) * (1 - share) +
          (screen[b + 2] as number) * share) *
        LINE_LIFT;
      const pixel = y * side + x;
      const behind = depth[pixel] as number;
      // Only over faces: the outline itself stays as the faces draw it.
      if (behind === Number.NEGATIVE_INFINITY || near <= behind) continue;
      depth[pixel] = near;
      for (let channel = 0; channel < 3; channel += 1) {
        const to = pixel * 3 + channel;
        light[to] = (light[to] as number) * 0.25;
      }
    }
  }
}

function average({ side, depth, light }: Canvas, width: number): Uint8Array {
  const out = new Uint8Array(width * width * 4);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let covered = 0;
      const sum: Rgb = [0, 0, 0];
      for (let sample = 0; sample < SAMPLES * SAMPLES; sample += 1) {
        const row = y * SAMPLES + Math.floor(sample / SAMPLES);
        const pixel = row * side + x * SAMPLES + (sample % SAMPLES);
        if (depth[pixel] === Number.NEGATIVE_INFINITY) continue;
        covered += 1;
        for (let channel = 0; channel < 3; channel += 1) {
          sum[channel] =
            (sum[channel] as number) +
            Math.min(1, light[pixel * 3 + channel] as number);
        }
      }
      if (covered === 0) continue;
      const at = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        out[at + channel] = Math.round(
          linearToSrgb((sum[channel] as number) / covered) * 255,
        );
      }
      out[at + 3] = Math.round((covered / (SAMPLES * SAMPLES)) * 255);
    }
  }
  return out;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** RGBA pixels as a PNG file. */
export function encodePng(pixels: Uint8Array, width: number): Buffer {
  const line = width * 4;
  const height = pixels.length / line;
  const rows = Buffer.alloc(height * (line + 1));
  for (let y = 0; y < height; y += 1) {
    const to = y * (line + 1);
    // The "up" filter: neighbouring rows look alike, so they pack better.
    rows[to] = y === 0 ? 0 : 2;
    for (let x = 0; x < line; x += 1) {
      const value = pixels[y * line + x] as number;
      const above = y === 0 ? 0 : (pixels[(y - 1) * line + x] as number);
      rows[to + 1 + x] = (value - above) & 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
