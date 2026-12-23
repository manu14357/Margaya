import type { Body } from "./scene";

// Vertex welding, normals, feature edges and measurements. Hash tables are
// typed arrays: a JavaScript Map runs out of room at a few million vertices.

function tableSize(items: number): number {
  let size = 16;
  while (size < items * 1.6) size *= 2;
  return size;
}

function mix(a: number, b: number, c: number): number {
  let hash = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77);
  hash = Math.imul(hash ^ (hash >>> 15), 0xc2b2ae3d) ^ Math.imul(c, 0x27d4eb2f);
  return (hash ^ (hash >>> 13)) >>> 0;
}

/**
 * Gives vertices at the same place the same id. "The same" is within about
 * 1/100,000 of the model's size, below what the web model can hold.
 */
export function weldPositions(position: Float32Array): {
  ids: Uint32Array;
  /** A vertex of each id. */
  first: Uint32Array;
  count: number;
} {
  const vertices = position.length / 3;
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const value of position) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  const extent = high - low;
  const scale = extent > 0 && Number.isFinite(extent) ? 1e5 / extent : 1;
  const size = tableSize(vertices);
  const table = new Int32Array(size).fill(-1);
  const ids = new Uint32Array(vertices);
  const cells = new Int32Array(vertices * 3);
  const first = new Uint32Array(vertices);
  let count = 0;
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    const x = Math.round(((position[vertex * 3] as number) - low) * scale);
    const y = Math.round(((position[vertex * 3 + 1] as number) - low) * scale);
    const z = Math.round(((position[vertex * 3 + 2] as number) - low) * scale);
    let slot = mix(x, y, z) & (size - 1);
    for (;;) {
      const id = table[slot] as number;
      if (id < 0) {
        table[slot] = count;
        cells[count * 3] = x;
        cells[count * 3 + 1] = y;
        cells[count * 3 + 2] = z;
        first[count] = vertex;
        ids[vertex] = count;
        count += 1;
        break;
      }
      if (
        cells[id * 3] === x &&
        cells[id * 3 + 1] === y &&
        cells[id * 3 + 2] === z
      ) {
        ids[vertex] = id;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  return { ids, first: first.slice(0, count), count };
}

/** Each triangle's normal, as long as twice its area. */
function faceVectors(
  position: Float32Array,
  index: ArrayLike<number>,
): Float32Array {
  const out = new Float32Array(index.length);
  for (let at = 0; at < index.length; at += 3) {
    const a = (index[at] as number) * 3;
    const b = (index[at + 1] as number) * 3;
    const c = (index[at + 2] as number) * 3;
    const ax = position[a] as number;
    const ay = position[a + 1] as number;
    const az = position[a + 2] as number;
    const ux = (position[b] as number) - ax;
    const uy = (position[b + 1] as number) - ay;
    const uz = (position[b + 2] as number) - az;
    const vx = (position[c] as number) - ax;
    const vy = (position[c + 1] as number) - ay;
    const vz = (position[c + 2] as number) - az;
    out[at] = uy * vz - uz * vy;
    out[at + 1] = uz * vx - ux * vz;
    out[at + 2] = ux * vy - uy * vx;
  }
  return out;
}

const CREASE_COS = Math.cos((35 * Math.PI) / 180);
/** Beyond this many triangles around one vertex, faces stay flat there. */
const MAX_FAN = 96;

/**
 * Welds a triangle soup and gives it normals that are smooth over curved
 * surfaces and sharp at edges, sharing every vertex it can. Mesh files
 * carry a normal per facet or none, often wrong, so theirs are not read.
 */
export function smoothMesh(
  position: Float32Array,
  index: Uint32Array | null,
  vertexColor: Float32Array | null = null,
): {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  vertexColor: Float32Array | null;
} {
  const welded = weldPositions(position);
  const corners = index ? index.length : position.length / 3;
  const usable = corners - (corners % 3);
  // Corner → welded vertex, without triangles that collapsed to a line.
  const ids = new Uint32Array(usable);
  const source = new Uint32Array(usable);
  let kept = 0;
  for (let at = 0; at < usable; at += 3) {
    const a = index ? (index[at] as number) : at;
    const b = index ? (index[at + 1] as number) : at + 1;
    const c = index ? (index[at + 2] as number) : at + 2;
    const ia = welded.ids[a] as number;
    const ib = welded.ids[b] as number;
    const ic = welded.ids[c] as number;
    if (ia === ib || ib === ic || ia === ic) continue;
    ids[kept] = ia;
    ids[kept + 1] = ib;
    ids[kept + 2] = ic;
    source[kept] = a;
    source[kept + 1] = b;
    source[kept + 2] = c;
    kept += 3;
  }
  const places = new Float32Array(welded.count * 3);
  for (let id = 0; id < welded.count; id += 1) {
    const from = (welded.first[id] as number) * 3;
    places[id * 3] = position[from] as number;
    places[id * 3 + 1] = position[from + 1] as number;
    places[id * 3 + 2] = position[from + 2] as number;
  }
  const used = ids.subarray(0, kept);
  const faces = faceVectors(places, used);

  // Triangles around each vertex.
  const start = new Uint32Array(welded.count + 1);
  for (const id of used) start[id + 1] = (start[id + 1] as number) + 1;
  for (let id = 0; id < welded.count; id += 1) {
    start[id + 1] = (start[id + 1] as number) + (start[id] as number);
  }
  const fill = start.slice(0, welded.count);
  const around = new Uint32Array(kept);
  for (let corner = 0; corner < kept; corner += 1) {
    const id = used[corner] as number;
    const at = fill[id] as number;
    around[at] = (corner - (corner % 3)) as number;
    fill[id] = at + 1;
  }

  // One output vertex per (welded vertex, rounded normal, colour).
  const size = tableSize(kept);
  const table = new Int32Array(size).fill(-1);
  const outId = new Uint32Array(kept);
  const outNormal = new Int32Array(kept);
  const outColor = new Uint32Array(vertexColor ? kept : 0);
  const normals = new Float32Array(kept * 3);
  const outIndex = new Uint32Array(kept);
  let count = 0;
  for (let corner = 0; corner < kept; corner += 1) {
    const id = used[corner] as number;
    const face = corner - (corner % 3);
    const fx = faces[face] as number;
    const fy = faces[face + 1] as number;
    const fz = faces[face + 2] as number;
    const flen = Math.hypot(fx, fy, fz) || 1;
    let nx = fx;
    let ny = fy;
    let nz = fz;
    const from = start[id] as number;
    const to = start[id + 1] as number;
    if (to - from <= MAX_FAN) {
      nx = 0;
      ny = 0;
      nz = 0;
      for (let at = from; at < to; at += 1) {
        const other = around[at] as number;
        const ox = faces[other] as number;
        const oy = faces[other + 1] as number;
        const oz = faces[other + 2] as number;
        const olen = Math.hypot(ox, oy, oz);
        if (
          other === face ||
          (olen > 0 &&
            (ox * fx + oy * fy + oz * fz) / (olen * flen) > CREASE_COS)
        ) {
          nx += ox;
          ny += oy;
          nz += oz;
        }
      }
    }
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    const packed =
      ((Math.round(nx * 127) & 255) << 16) |
      ((Math.round(ny * 127) & 255) << 8) |
      (Math.round(nz * 127) & 255);
    let paint = 0;
    if (vertexColor) {
      const from3 = (source[corner] as number) * 3;
      paint =
        (Math.round((vertexColor[from3] as number) * 255) << 16) |
        (Math.round((vertexColor[from3 + 1] as number) * 255) << 8) |
        Math.round((vertexColor[from3 + 2] as number) * 255);
    }
    let slot = mix(id, packed, paint) & (size - 1);
    for (;;) {
      const at = table[slot] as number;
      if (at < 0) {
        table[slot] = count;
        outId[count] = id;
        outNormal[count] = packed;
        if (vertexColor) outColor[count] = paint;
        normals[count * 3] = nx;
        normals[count * 3 + 1] = ny;
        normals[count * 3 + 2] = nz;
        outIndex[corner] = count;
        count += 1;
        break;
      }
      if (
        outId[at] === id &&
        outNormal[at] === packed &&
        (!vertexColor || outColor[at] === paint)
      ) {
        outIndex[corner] = at;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  const outPosition = new Float32Array(count * 3);
  const colors = vertexColor ? new Float32Array(count * 3) : null;
  for (let vertex = 0; vertex < count; vertex += 1) {
    const from = (outId[vertex] as number) * 3;
    outPosition[vertex * 3] = places[from] as number;
    outPosition[vertex * 3 + 1] = places[from + 1] as number;
    outPosition[vertex * 3 + 2] = places[from + 2] as number;
    if (colors) {
      const paint = outColor[vertex] as number;
      colors[vertex * 3] = ((paint >>> 16) & 255) / 255;
      colors[vertex * 3 + 1] = ((paint >>> 8) & 255) / 255;
      colors[vertex * 3 + 2] = (paint & 255) / 255;
    }
  }
  return {
    position: outPosition,
    normal: normals.slice(0, count * 3),
    index: outIndex,
    vertexColor: colors,
  };
}

const EDGE_COS = Math.cos((30 * Math.PI) / 180);

/**
 * The lines a person sees as the body's edges (surfaces meeting at more
 * than 30 degrees, and open borders), as pairs of vertex indices, and
 * whether the surface is closed: every edge shared by two triangles.
 */
export function edgesOf(body: Pick<Body, "position" | "index">): {
  lines: Uint32Array;
  closed: boolean;
} {
  const { position, index } = body;
  const welded = weldPositions(position);
  const faces = faceVectors(position, index);
  const size = tableSize(index.length);
  const table = new Int32Array(size).fill(-1);
  const low = new Uint32Array(index.length);
  const high = new Uint32Array(index.length);
  const fromVertex = new Uint32Array(index.length);
  const toVertex = new Uint32Array(index.length);
  const owner = new Uint32Array(index.length);
  const seen = new Uint8Array(index.length);
  const sharp = new Uint8Array(index.length);
  let count = 0;
  for (let corner = 0; corner < index.length; corner += 1) {
    const face = corner - (corner % 3);
    const a = index[corner] as number;
    const b = index[face + ((corner + 1) % 3)] as number;
    const ia = welded.ids[a] as number;
    const ib = welded.ids[b] as number;
    if (ia === ib) continue;
    const first = Math.min(ia, ib);
    const second = Math.max(ia, ib);
    let slot = mix(first, second, 0) & (size - 1);
    for (;;) {
      const at = table[slot] as number;
      if (at < 0) {
        table[slot] = count;
        low[count] = first;
        high[count] = second;
        fromVertex[count] = a;
        toVertex[count] = b;
        owner[count] = face;
        seen[count] = 1;
        count += 1;
        break;
      }
      if (low[at] === first && high[at] === second) {
        if (seen[at] === 1) {
          const other = owner[at] as number;
          const ax = faces[face] as number;
          const ay = faces[face + 1] as number;
          const az = faces[face + 2] as number;
          const bx = faces[other] as number;
          const by = faces[other + 1] as number;
          const bz = faces[other + 2] as number;
          const lengths = Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz);
          if (lengths > 0 && (ax * bx + ay * by + az * bz) / lengths < EDGE_COS)
            sharp[at] = 1;
        }
        if ((seen[at] as number) < 3) seen[at] = (seen[at] as number) + 1;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  let closed = count > 0;
  let lines = 0;
  for (let at = 0; at < count; at += 1) {
    if (seen[at] !== 2) closed = false;
    if (seen[at] === 1) sharp[at] = 1;
    if (sharp[at]) lines += 1;
  }
  const out = new Uint32Array(lines * 2);
  let next = 0;
  for (let at = 0; at < count; at += 1) {
    if (!sharp[at]) continue;
    out[next] = fromVertex[at] as number;
    out[next + 1] = toVertex[at] as number;
    next += 2;
  }
  return { lines: out, closed };
}

/** Surface area, and the signed volume the surface encloses if closed. */
export function measureBody(body: Pick<Body, "position" | "index">): {
  area: number;
  volume: number;
} {
  const { position, index } = body;
  let area = 0;
  let volume = 0;
  // Around the first vertex: far from the origin, rounding would win.
  const ox = (position[0] as number) ?? 0;
  const oy = (position[1] as number) ?? 0;
  const oz = (position[2] as number) ?? 0;
  for (let at = 0; at < index.length; at += 3) {
    const a = (index[at] as number) * 3;
    const b = (index[at + 1] as number) * 3;
    const c = (index[at + 2] as number) * 3;
    const ax = (position[a] as number) - ox;
    const ay = (position[a + 1] as number) - oy;
    const az = (position[a + 2] as number) - oz;
    const bx = (position[b] as number) - ox;
    const by = (position[b + 1] as number) - oy;
    const bz = (position[b + 2] as number) - oz;
    const cx = (position[c] as number) - ox;
    const cy = (position[c + 1] as number) - oy;
    const cz = (position[c + 2] as number) - oz;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    area += Math.hypot(nx, ny, nz) / 2;
    volume += (ax * nx + ay * ny + az * nz) / 6;
  }
  return { area, volume };
}
