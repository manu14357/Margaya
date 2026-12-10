import { describe, expect, it } from "vitest";
import {
  isMeshFormat,
  parseMeshOffThread,
  parseMeshParts,
  transferablesOf,
} from "./model-mesh";

// Copied into this realm's ArrayBuffer: the loaders tell binary from text
// with instanceof, and the test DOM's TextEncoder answers with another realm's.
const encode = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return buffer;
};

const STL = `solid t
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
endloop
endfacet
endsolid t`;

const OBJ = `v 0 0 0
v 1 0 0
v 0 1 0
f 1 2 3`;

const PLY = `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face 1
property list uchar int vertex_indices
end_header
0 0 0 255 0 0
1 0 0 0 255 0
0 1 0 0 0 255
3 0 1 2`;

describe("mesh parsing", () => {
  it("knows the formats it parses off the page", () => {
    expect(isMeshFormat("stl")).toBe(true);
    expect(isMeshFormat("ply")).toBe(true);
    expect(isMeshFormat("glb")).toBe(false);
  });

  it("reads STL into one part with recomputed normals", async () => {
    const [part] = await parseMeshParts("stl", encode(STL));
    expect(part?.position).toHaveLength(9);
    expect(part?.normal).toHaveLength(9);
  });

  it("reads OBJ meshes", async () => {
    const parts = await parseMeshParts("obj", encode(OBJ));
    expect(parts).toHaveLength(1);
    expect(parts[0]?.position).toHaveLength(9);
  });

  it("reads PLY with its colours and faces", async () => {
    const [part] = await parseMeshParts("ply", encode(PLY));
    expect(part?.position).toHaveLength(9);
    expect(part?.color).not.toBeNull();
    expect(part?.colorSize).toBe(3);
    expect(Array.from(part?.index ?? [])).toEqual([0, 1, 2]);
  });

  it("lists each buffer once for transfer", async () => {
    const parts = await parseMeshParts("ply", encode(PLY));
    const buffers = transferablesOf(parts);
    expect(new Set(buffers).size).toBe(buffers.length);
    expect(buffers.length).toBeGreaterThanOrEqual(3);
  });

  it("parses on the page where workers don't exist", async () => {
    const parts = await parseMeshOffThread(
      "stl",
      encode(STL),
      new AbortController().signal,
    );
    expect(parts).toHaveLength(1);
  });
});
