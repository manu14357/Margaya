import { ModelConversionError } from "../types";
import { MAX_TRIANGLES } from "./numbers";
import { bodyFromTriangles } from "./read-mesh";
import type { Body, ModelScene, Rgb, SceneNode } from "./scene";

// glTF is what the browser wants already, so it is never rewritten: this
// reads it only to measure it and to draw its picture. Anything the reader
// doesn't know (compressed geometry, sparse data) means no measurements, not
// a failure.

type Json = Record<string, unknown>;
type Accessor = {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  sparse?: unknown;
};
type GltfNode = {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
};
type Document = {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: GltfNode[];
  meshes?: Array<{
    name?: string;
    primitives: Array<{
      attributes: Record<string, number>;
      indices?: number;
      material?: number;
      mode?: number;
      extensions?: Json;
    }>;
  }>;
  materials?: Array<{
    pbrMetallicRoughness?: { baseColorFactor?: number[] };
  }>;
  accessors?: Accessor[];
  bufferViews?: Array<{
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
    extensions?: Json;
  }>;
  buffers?: Array<{ uri?: string; byteLength: number }>;
  asset?: unknown;
};

/** Geometry this reader can't follow. */
class Opaque extends Error {}

const unreadable = () => new ModelConversionError("unreadable");

function open(bytes: Buffer): { json: Document; binary: Buffer | null } {
  let text: string;
  let binary: Buffer | null = null;
  if (bytes.length >= 20 && bytes.toString("latin1", 0, 4) === "glTF") {
    if (bytes.readUInt32LE(4) !== 2) throw unreadable();
    const next = 20 + bytes.readUInt32LE(12);
    if (next > bytes.length) throw unreadable();
    text = bytes.toString("utf8", 20, next);
    if (next + 8 <= bytes.length) {
      const size = bytes.readUInt32LE(next);
      if (next + 8 + size > bytes.length) throw unreadable();
      binary = bytes.subarray(next + 8, next + 8 + size);
    }
  } else {
    text = bytes.toString("utf8");
  }
  let json: Document;
  try {
    json = JSON.parse(text) as Document;
  } catch {
    throw unreadable();
  }
  if (!json || typeof json !== "object" || !json.asset) throw unreadable();
  return { json, binary };
}

/** Bytes of one component, and what a normalized one is divided by. */
const COMPONENTS: Readonly<Record<number, { size: number; scale: number }>> = {
  5120: { size: 1, scale: 127 },
  5121: { size: 1, scale: 255 },
  5122: { size: 2, scale: 32767 },
  5123: { size: 2, scale: 65535 },
  5125: { size: 4, scale: 1 },
  5126: { size: 4, scale: 1 },
};

function componentAt(buffer: Buffer, type: number, at: number): number {
  switch (type) {
    case 5120:
      return buffer.readInt8(at);
    case 5121:
      return buffer.readUInt8(at);
    case 5122:
      return buffer.readInt16LE(at);
    case 5123:
      return buffer.readUInt16LE(at);
    case 5125:
      return buffer.readUInt32LE(at);
    default:
      return buffer.readFloatLE(at);
  }
}

function transformOf(node: GltfNode): number[] {
  if (node.matrix?.length === 16) return node.matrix;
  const [x = 0, y = 0, z = 0, w = 1] = node.rotation ?? [];
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? [];
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? [];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

/** Column-major `outer` after `inner`. */
function multiply(outer: number[], inner: number[]): number[] {
  const out: number[] = [];
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let at = 0; at < 4; at += 1) {
        sum +=
          (outer[at * 4 + row] as number) * (inner[column * 4 + at] as number);
      }
      out.push(sum);
    }
  }
  return out;
}

/** Triangles of a strip or a fan. */
function fromStrip(listed: Uint32Array, fan: boolean): Uint32Array {
  const count = Math.max(0, listed.length - 2);
  const out = new Uint32Array(count * 3);
  for (let at = 0; at < count; at += 1) {
    const odd = at % 2 === 1;
    out[at * 3] = listed[fan ? 0 : odd ? at + 1 : at] as number;
    out[at * 3 + 1] = listed[fan ? at + 1 : odd ? at : at + 1] as number;
    out[at * 3 + 2] = listed[at + 2] as number;
  }
  return out;
}

/**
 * The scene of a .glb or .gltf in metres, Y up; null when its geometry is
 * stored in a way only the browser reads. Throws when it can't show at all.
 */
export function readGltf(bytes: Buffer): ModelScene | null {
  const { json, binary } = open(bytes);
  const buffers = (json.buffers ?? []).map((buffer, at) => {
    if (buffer.uri === undefined) return at === 0 ? binary : null;
    const data = /^data:[^,]*;base64,/.exec(buffer.uri);
    // Geometry in a file next to this one, which nobody uploaded.
    if (!data) throw new ModelConversionError("missing_parts");
    return Buffer.from(buffer.uri.slice(data[0].length), "base64");
  });

  const read = (which: number | undefined, width: 1 | 3): Float64Array => {
    const accessor = json.accessors?.[which ?? -1];
    const view = json.bufferViews?.[accessor?.bufferView ?? -1];
    if (!accessor || !view || accessor.sparse || view.extensions) {
      throw new Opaque();
    }
    const buffer = buffers[view.buffer];
    const component = COMPONENTS[accessor.componentType];
    if (
      !buffer ||
      !component ||
      accessor.type !== (width === 1 ? "SCALAR" : "VEC3")
    ) {
      throw new Opaque();
    }
    const { count } = accessor;
    if (count > MAX_TRIANGLES * 3) {
      throw new ModelConversionError("too_complex");
    }
    const stride = view.byteStride ?? width * component.size;
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const end = start + stride * (count - 1) + width * component.size;
    if (count > 0 && end > buffer.length) throw unreadable();
    const out = new Float64Array(count * width);
    for (let item = 0; item < count; item += 1) {
      for (let part = 0; part < width; part += 1) {
        const value = componentAt(
          buffer,
          accessor.componentType,
          start + item * stride + part * component.size,
        );
        out[item * width + part] = accessor.normalized
          ? Math.max(value / component.scale, -1)
          : value;
      }
    }
    return out;
  };

  const bodies: Body[] = [];
  let triangles = 0;
  let visited = 0;
  const visit = (which: number, outer: number[], depth: number): SceneNode => {
    const node = json.nodes?.[which];
    visited += 1;
    if (!node || depth > 64 || visited > 100_000) throw unreadable();
    const matrix = multiply(outer, transformOf(node));
    const made: SceneNode = {
      name: String(node.name ?? ""),
      bodies: [],
      children: [],
    };
    const mesh = node.mesh === undefined ? null : json.meshes?.[node.mesh];
    for (const primitive of mesh?.primitives ?? []) {
      const mode = primitive.mode ?? 4;
      // Points and lines have no surface.
      if (mode < 4) continue;
      if (primitive.extensions?.KHR_draco_mesh_compression) throw new Opaque();
      const source = read(primitive.attributes.POSITION, 3);
      const vertices = source.length / 3;
      const listed =
        primitive.indices === undefined
          ? Uint32Array.from({ length: vertices }, (_, at) => at)
          : Uint32Array.from(read(primitive.indices, 1));
      for (const value of listed) if (value >= vertices) throw unreadable();
      const index = mode === 4 ? listed : fromStrip(listed, mode === 6);
      triangles += index.length / 3;
      if (triangles > MAX_TRIANGLES) {
        throw new ModelConversionError("too_complex");
      }
      const position = new Float32Array(source.length);
      for (let at = 0; at < source.length; at += 3) {
        for (let axis = 0; axis < 3; axis += 1) {
          position[at + axis] =
            (source[at] as number) * (matrix[axis] as number) +
            (source[at + 1] as number) * (matrix[4 + axis] as number) +
            (source[at + 2] as number) * (matrix[8 + axis] as number) +
            (matrix[12 + axis] as number);
        }
      }
      const body = bodyFromTriangles(
        String(mesh?.name ?? node.name ?? ""),
        position,
        index,
      );
      if (!body) continue;
      const factor =
        json.materials?.[primitive.material ?? -1]?.pbrMetallicRoughness
          ?.baseColorFactor;
      const color: Rgb = [factor?.[0] ?? 1, factor?.[1] ?? 1, factor?.[2] ?? 1];
      body.groups = [{ color, first: 0, count: body.index.length }];
      made.bodies.push(bodies.length);
      bodies.push(body);
    }
    for (const child of node.children ?? []) {
      made.children.push(visit(child, matrix, depth + 1));
    }
    return made;
  };

  try {
    const root: SceneNode = { name: "", bodies: [], children: [] };
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (const node of json.scenes?.[json.scene ?? 0]?.nodes ?? []) {
      root.children.push(visit(node, identity, 0));
    }
    return { root, bodies, up: "y", unit: 1000, cad: false };
  } catch (error) {
    if (error instanceof Opaque) return null;
    throw error;
  }
}
