import { createHash } from "node:crypto";
import {
  type Body,
  type ModelScene,
  NEUTRAL,
  type Rgb,
  type SceneNode,
} from "./scene";

// A compact GLB: 16-bit positions and 8-bit normals (KHR_mesh_quantization,
// which needs no decoder), every body under the assembly tree of the file,
// turned the way up it should stand and in metres, as the format asks.
// Equal parts (ten identical bolts) share one copy of their data.

type View = {
  buffer: 0;
  byteOffset: number;
  byteLength: number;
  byteStride?: number;
  target: number;
};

const ARRAY_BUFFER = 34962;
const ELEMENT_BUFFER = 34963;
const EDGE_COLOR: Rgb = [0.02, 0.025, 0.023];

class Binary {
  readonly views: View[] = [];
  private readonly chunks: Buffer[] = [];
  private readonly known = new Map<string, number>();
  private length = 0;

  add(
    array: Uint16Array | Uint32Array | Int8Array | Uint8Array,
    target: number,
    byteStride?: number,
  ): number {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const hash = createHash("sha256").update(bytes).digest("base64");
    const key = `${target}:${byteStride ?? 0}:${bytes.length}:${hash}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    this.views.push({
      buffer: 0,
      byteOffset: this.length,
      byteLength: bytes.length,
      ...(byteStride ? { byteStride } : {}),
      target,
    });
    this.chunks.push(bytes);
    const pad = (4 - (bytes.length % 4)) % 4;
    if (pad) this.chunks.push(Buffer.alloc(pad));
    this.length += bytes.length + pad;
    this.known.set(key, this.views.length - 1);
    return this.views.length - 1;
  }

  done(): Buffer {
    return Buffer.concat(this.chunks, this.length);
  }
}

/** Objects kept once each, found again by their content. */
class Pool {
  readonly items: object[] = [];
  private readonly known = new Map<string, number>();

  add(value: object): number {
    const key = JSON.stringify(value);
    const known = this.known.get(key);
    if (known !== undefined) return known;
    this.items.push(value);
    this.known.set(key, this.items.length - 1);
    return this.items.length - 1;
  }
}

/**
 * `edges` gives each body's feature lines (pairs of vertices), or null for
 * none.
 */
export function writeGlb(
  scene: ModelScene,
  edges: ReadonlyArray<Uint32Array | null>,
): Buffer {
  const binary = new Binary();
  const accessors = new Pool();
  const meshes = new Pool();
  const materials = new Pool();
  const nodes: object[] = [];

  const surface = (color: Rgb) =>
    materials.add({
      pbrMetallicRoughness: {
        baseColorFactor: [...color, 1],
        metallicFactor: 0.1,
        roughnessFactor: 0.65,
      },
      doubleSided: true,
    });
  const edgeLine = () =>
    materials.add({
      name: "edges",
      pbrMetallicRoughness: {
        baseColorFactor: [...EDGE_COLOR, 1],
        metallicFactor: 0,
        roughnessFactor: 1,
      },
    });
  const indices = (index: Uint32Array, vertices: number) => {
    const short = vertices <= 65535;
    return {
      view: binary.add(short ? Uint16Array.from(index) : index, ELEMENT_BUFFER),
      componentType: short ? 5123 : 5125,
      bytes: short ? 2 : 4,
    };
  };

  const bodyNode = (body: Body, at: number): number => {
    const vertices = body.position.length / 3;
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
    for (let from = 0; from < body.position.length; from += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = body.position[from + axis] as number;
        if (value < (min[axis] as number)) min[axis] = value;
        if (value > (max[axis] as number)) max[axis] = value;
      }
    }
    // One scale for the three axes: a stretched node would bend normals.
    const extent =
      Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
    const places = new Uint16Array(vertices * 4);
    const normals = new Int8Array(vertices * 4);
    const top: Rgb = [0, 0, 0];
    for (let vertex = 0; vertex < vertices; vertex += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        const offset =
          (body.position[vertex * 3 + axis] as number) - (min[axis] as number);
        const value = Math.round((offset / extent) * 65535);
        places[vertex * 4 + axis] = value;
        if (value > (top[axis] as number)) top[axis] = value;
        normals[vertex * 4 + axis] = Math.round(
          (body.normal[vertex * 3 + axis] as number) * 127,
        );
      }
    }
    const positions = accessors.add({
      bufferView: binary.add(places, ARRAY_BUFFER, 8),
      componentType: 5123,
      normalized: true,
      count: vertices,
      type: "VEC3",
      min: [0, 0, 0],
      max: top,
    });
    const attributes: Record<string, number> = {
      POSITION: positions,
      NORMAL: accessors.add({
        bufferView: binary.add(normals, ARRAY_BUFFER, 4),
        componentType: 5120,
        normalized: true,
        count: vertices,
        type: "VEC3",
      }),
    };
    if (body.vertexColor) {
      const colors = new Uint8Array(vertices * 4).fill(255);
      for (let vertex = 0; vertex < vertices; vertex += 1) {
        for (let axis = 0; axis < 3; axis += 1) {
          colors[vertex * 4 + axis] = Math.round(
            (body.vertexColor[vertex * 3 + axis] as number) * 255,
          );
        }
      }
      attributes.COLOR_0 = accessors.add({
        bufferView: binary.add(colors, ARRAY_BUFFER, 4),
        componentType: 5121,
        normalized: true,
        count: vertices,
        type: "VEC4",
      });
    }
    const triangles = indices(body.index, vertices);
    const primitives: object[] = body.groups.map((group) => ({
      attributes,
      indices: accessors.add({
        bufferView: triangles.view,
        byteOffset: group.first * triangles.bytes,
        componentType: triangles.componentType,
        count: group.count,
        type: "SCALAR",
      }),
      material: surface(
        body.vertexColor ? [1, 1, 1] : (group.color ?? NEUTRAL),
      ),
    }));
    const line = edges[at];
    if (line && line.length > 0) {
      const lines = indices(line, vertices);
      primitives.push({
        attributes: { POSITION: positions },
        indices: accessors.add({
          bufferView: lines.view,
          componentType: lines.componentType,
          count: line.length,
          type: "SCALAR",
        }),
        material: edgeLine(),
        mode: 1,
      });
    }
    nodes.push({
      ...(body.name ? { name: body.name } : {}),
      mesh: meshes.add({ primitives }),
      translation: min,
      scale: [extent, extent, extent],
      extras: { body: at },
    });
    return nodes.length - 1;
  };

  const treeNode = (node: SceneNode): number => {
    const children = [
      ...node.bodies.map((at) => bodyNode(scene.bodies[at] as Body, at)),
      ...node.children.map(treeNode),
    ];
    nodes.push({
      ...(node.name ? { name: node.name } : {}),
      ...(children.length > 0 ? { children } : {}),
    });
    return nodes.length - 1;
  };
  const tree = treeNode(scene.root);
  const scale = scene.unit / 1000;
  nodes.push({
    children: [tree],
    scale: [scale, scale, scale],
    ...(scene.up === "z"
      ? { rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] }
      : {}),
    extras: { converted: 1, cad: scene.cad },
  });

  const data = binary.done();
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: "2.0", generator: "Margaya" },
      extensionsUsed: ["KHR_mesh_quantization"],
      extensionsRequired: ["KHR_mesh_quantization"],
      scene: 0,
      scenes: [{ nodes: [nodes.length - 1] }],
      nodes,
      meshes: meshes.items,
      materials: materials.items,
      accessors: accessors.items,
      bufferViews: binary.views,
      buffers: [{ byteLength: data.length }],
    }),
  );
  const pad = (4 - (json.length % 4)) % 4;
  const head = Buffer.alloc(20);
  head.write("glTF", 0, "latin1");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + json.length + pad + data.length, 8);
  head.writeUInt32LE(json.length + pad, 12);
  head.write("JSON", 16, "latin1");
  const dataHead = Buffer.alloc(8);
  dataHead.writeUInt32LE(data.length, 0);
  dataHead.write("BIN\0", 4, "latin1");
  return Buffer.concat([head, json, Buffer.alloc(pad, 0x20), dataHead, data]);
}
