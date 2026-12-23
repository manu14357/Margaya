import { readFile, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { drawScene, encodePng } from "./geometry/draw";
import { cadFormatOf, readCad } from "./geometry/kernel";
import { edgesOf, measureBody } from "./geometry/mesh-tools";
import { read3mf } from "./geometry/read-3mf";
import { readGltf } from "./geometry/read-gltf";
import { readObj, readPly, readStl } from "./geometry/read-mesh";
import { boundsOf, type ModelScene, triangleCount } from "./geometry/scene";
import { writeGlb } from "./geometry/write-glb";
import {
  type ConvertAnswer,
  type ConvertJob,
  ModelConversionError,
  type RecordModelFacts,
} from "./types";

const gzipAsync = promisify(gzip);

export const POSTER_SIZE = 512;
/** With more triangles than this, edge lines cost more than they show. */
const MAX_EDGE_TRIANGLES = 2_000_000;

const NO_FACTS: RecordModelFacts = {
  size: null,
  area: null,
  volume: null,
  triangles: 0,
  parts: 0,
};

async function readScene({
  extension,
  input,
}: ConvertJob): Promise<ModelScene | null> {
  if (extension === "3mf") {
    const { size } = await stat(input);
    return read3mf(input, size, size);
  }
  const bytes = await readFile(input);
  const cad = cadFormatOf(extension);
  if (cad) return readCad(cad, bytes);
  if (extension === "stl") return readStl(bytes);
  if (extension === "ply") return readPly(bytes);
  if (extension === "obj") return readObj(bytes);
  if (extension === "glb" || extension === "gltf") return readGltf(bytes);
  throw new ModelConversionError("unreadable");
}

/** Size, area and volume in millimetres, and how much there is to draw. */
export function factsOf(
  scene: ModelScene,
  closed: ReadonlyArray<boolean>,
): RecordModelFacts {
  const { unit } = scene;
  const box = boundsOf(scene.bodies);
  let area = 0;
  let volume = 0;
  for (const body of scene.bodies) {
    const measured = measureBody(body);
    area += measured.area;
    volume += Math.abs(measured.volume);
  }
  return {
    size: box
      ? [
          (box.max[0] - box.min[0]) * unit,
          (box.max[1] - box.min[1]) * unit,
          (box.max[2] - box.min[2]) * unit,
        ]
      : null,
    area: area * unit ** 2,
    volume:
      closed.length > 0 && closed.every(Boolean) ? volume * unit ** 3 : null,
    triangles: triangleCount(scene),
    parts: scene.bodies.length,
  };
}

/** Reads the job's file and writes what a browser shows instead of it. */
export async function convertModel(job: ConvertJob): Promise<ConvertAnswer> {
  try {
    const scene = await readScene(job);
    // Compressed glTF: the browser reads it, this doesn't.
    if (!scene) {
      return { ok: true, webModel: false, poster: false, facts: NO_FACTS };
    }
    const triangles = triangleCount(scene);
    if (triangles === 0) return { ok: false, reason: "empty" };

    const closed: boolean[] = [];
    const lines = scene.bodies.map((body) => {
      const edges = edgesOf(body);
      closed.push(edges.closed);
      return scene.cad && triangles <= MAX_EDGE_TRIANGLES ? edges.lines : null;
    });
    const webModel = job.extension !== "glb" && job.extension !== "gltf";
    if (webModel) {
      const glb = await gzipAsync(writeGlb(scene, lines), { level: 7 });
      await writeFile(job.webModel, glb);
    }
    const picture = drawScene(scene, lines, POSTER_SIZE);
    if (picture) await writeFile(job.poster, encodePng(picture, POSTER_SIZE));
    return {
      ok: true,
      webModel,
      poster: picture !== null,
      facts: factsOf(scene, closed),
    };
  } catch (error) {
    if (error instanceof ModelConversionError) {
      return { ok: false, reason: error.reason };
    }
    // "Invalid array length" and friends: more than memory can hold.
    return {
      ok: false,
      reason: error instanceof RangeError ? "too_complex" : "unreadable",
    };
  }
}
