import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { convertModel } from "../../../apps/api/src/model-conversion/convert";
import {
  kernelDirectory,
  sceneOfKernel,
} from "../../../apps/api/src/model-conversion/geometry/kernel";
import {
  edgesOf,
  measureBody,
} from "../../../apps/api/src/model-conversion/geometry/mesh-tools";
import { readGltf } from "../../../apps/api/src/model-conversion/geometry/read-gltf";
import {
  readObj,
  readStl,
} from "../../../apps/api/src/model-conversion/geometry/read-mesh";
import {
  convertsFile,
  modelConversionSettings,
} from "../../../apps/api/src/model-conversion/settings";

// The converter reads files people uploaded: what it measures must be right,
// and a file that isn't a model must end in a reason, not in a crash.

const FACES = [
  [0, 3, 2, 1],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
];

function boxCorners(x: number, y: number, z: number) {
  return [
    [0, 0, 0],
    [x, 0, 0],
    [x, y, 0],
    [0, y, 0],
    [0, 0, z],
    [x, 0, z],
    [x, y, z],
    [0, y, z],
  ];
}

/** A box as ASCII STL; `faces` fewer than 6 leaves it open. */
function boxStl(x: number, y: number, z: number, faces = 6) {
  const corners = boxCorners(x, y, z);
  const lines = ["solid box"];
  for (const face of FACES.slice(0, faces)) {
    for (const triangle of [
      [face[0], face[1], face[2]],
      [face[0], face[2], face[3]],
    ]) {
      lines.push("facet normal 0 0 0", "outer loop");
      for (const at of triangle) {
        lines.push(`vertex ${corners[at as number]?.join(" ")}`);
      }
      lines.push("endloop", "endfacet");
    }
  }
  lines.push("endsolid box");
  return Buffer.from(lines.join("\n"));
}

let folder = "";
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "model-test-"));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

async function convert(name: string, bytes: Buffer) {
  const job = {
    input: join(folder, name),
    extension: name.split(".").pop() as string,
    webModel: join(folder, `${name}.out.glb`),
    poster: join(folder, `${name}.out.png`),
  };
  await writeFile(job.input, bytes);
  return { answer: await convertModel(job), job };
}

describe("convertModel", () => {
  it("turns a mesh into a web model, a picture and measurements", async () => {
    const { answer, job } = await convert("box.stl", boxStl(10, 20, 30));
    expect(answer).toMatchObject({
      ok: true,
      webModel: true,
      poster: true,
      facts: { triangles: 12, parts: 1 },
    });
    if (!answer.ok) return;
    expect(answer.facts.size?.map(Math.round)).toEqual([10, 20, 30]);
    expect(answer.facts.area).toBeCloseTo(2200, 1);
    expect(answer.facts.volume).toBeCloseTo(6000, 1);
    const glb = gunzipSync(await readFile(job.webModel));
    expect(glb.subarray(0, 4).toString()).toBe("glTF");
    expect(glb.readUInt32LE(8)).toBe(glb.length);
    const png = await readFile(job.poster);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(512);
  });

  it("stores the web model in metres with Y up", async () => {
    const { job } = await convert("up.stl", boxStl(10, 20, 30));
    const scene = readGltf(gunzipSync(await readFile(job.webModel)));
    expect(scene?.up).toBe("y");
    expect(scene?.unit).toBe(1000);
    const second = await convert(
      "again.glb",
      gunzipSync(await readFile(job.webModel)),
    );
    // Shown as it is: no second copy, the same size on other axes.
    expect(second.answer).toMatchObject({ ok: true, webModel: false });
    if (second.answer.ok) {
      expect(second.answer.facts.size?.map(Math.round)).toEqual([10, 30, 20]);
    }
  });

  it("gives an open surface no volume", async () => {
    const { answer } = await convert("open.stl", boxStl(10, 10, 10, 5));
    expect(answer.ok && answer.facts.volume).toBeNull();
    expect(answer.ok && Math.round(answer.facts.area ?? 0)).toBe(500);
  });

  it.each([
    ["text.stl", Buffer.from("not a model"), "unreadable"],
    ["noise.glb", Buffer.alloc(200, 7), "unreadable"],
    ["empty.obj", Buffer.from("# nothing\n"), "empty"],
    [
      "parts.gltf",
      Buffer.from(
        JSON.stringify({
          asset: { version: "2.0" },
          scenes: [{ nodes: [0] }],
          nodes: [{ mesh: 0 }],
          buffers: [{ uri: "part.bin", byteLength: 36 }],
          bufferViews: [{ buffer: 0, byteLength: 36 }],
          accessors: [
            { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
          ],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        }),
      ),
      "missing_parts",
    ],
  ])("says why %s can't be shown", async (name, bytes, reason) => {
    const { answer, job } = await convert(name, bytes);
    expect(answer).toEqual({ ok: false, reason });
    expect(existsSync(job.webModel)).toBe(false);
  });

  it("reads a damaged CAD file as unreadable", async () => {
    if (!kernelDirectory()) return;
    const { answer } = await convert("bad.step", Buffer.from("no STEP here"));
    expect(answer).toEqual({ ok: false, reason: "unreadable" });
  });
});

describe("geometry", () => {
  it("keeps a box's 12 edges and calls it closed", () => {
    const body = readStl(boxStl(1, 1, 1)).bodies[0];
    if (!body) throw new Error("no body");
    const { lines, closed } = edgesOf(body);
    expect(closed).toBe(true);
    // Pairs of vertices; the diagonals of its faces are not edges.
    expect(lines.length / 2).toBe(12);
    expect(measureBody(body).area).toBeCloseTo(6, 5);
  });

  it("splits an OBJ's objects into named parts", () => {
    const scene = readObj(
      Buffer.from(
        "o left\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\no right\nv 2 0 0\nv 3 0 0\nv 2 1 0\nf 4 5 6\n",
      ),
    );
    expect(scene.bodies.map((body) => body.name)).toEqual(["left", "right"]);
  });

  it("names the kernel's parts and keeps their linear colours", () => {
    const scene = sceneOfKernel({
      success: true,
      root: {
        name: "",
        children: [{ name: "bracket", meshes: [0], children: [] }],
      },
      meshes: [
        {
          name: "bracket",
          color: [0.5, 0.25, 0],
          attributes: {
            position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] },
            normal: { array: [0, 0, 1, 0, 0, 1, 0, 0, 1] },
          },
          index: { array: [0, 1, 2] },
        },
      ],
    });
    expect(scene.up).toBe("z");
    expect(scene.bodies[0]?.name).toBe("bracket");
    expect(scene.bodies[0]?.groups[0]?.color).toEqual([0.5, 0.25, 0]);
  });
});

describe("settings", () => {
  it("is on by default, and an environment switch turns it off", () => {
    expect(modelConversionSettings()).toMatchObject({
      enabled: true,
      maxBytes: 100 * 1024 * 1024,
      timeoutMs: 300_000,
    });
    expect(convertsFile({ fileName: "a.STL", kind: "file" })).toBe(true);
    expect(convertsFile({ fileName: "a.pdf", kind: "file" })).toBe(false);
    expect(convertsFile({ fileName: "a.stl", kind: "thumbnail" })).toBe(false);
    vi.stubEnv("MODEL_CONVERSION_ENABLED", "false");
    expect(convertsFile({ fileName: "a.stl", kind: "file" })).toBe(false);
    vi.unstubAllEnvs();
  });
});
