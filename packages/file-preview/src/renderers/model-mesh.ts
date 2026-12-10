import type * as THREE from "three";

// Mesh files (STL, OBJ, PLY) parsed into plain typed arrays, so the parse
// can run in a Web Worker (model-mesh.worker.ts) and the arrays move back to
// the page without a copy. The page turns them into geometries.

export type MeshFormat = "stl" | "obj" | "ply";

export const MESH_FORMATS: readonly MeshFormat[] = ["stl", "obj", "ply"];

export function isMeshFormat(extension: string): extension is MeshFormat {
  return (MESH_FORMATS as readonly string[]).includes(extension);
}

type ColorArray = Float32Array | Uint8Array | Uint16Array;

export type MeshPart = {
  /** What the file calls it, when it does. */
  name?: string;
  position: Float32Array;
  normal: Float32Array | null;
  /** Floats, or bytes and shorts read as 0..1 (PLY stores colours so). */
  color: ColorArray | null;
  /** 3 (RGB) or 4 (RGBA) when there is a color attribute. */
  colorSize: number;
  colorNormalized: boolean;
  index: Uint32Array | Uint16Array | null;
};

function isColorArray(array: unknown): array is ColorArray {
  return (
    array instanceof Float32Array ||
    array instanceof Uint8Array ||
    array instanceof Uint16Array
  );
}

function ownArray<T extends ColorArray | Uint32Array>(array: T): T {
  // A view into a larger buffer can't be transferred on its own.
  return array.byteOffset === 0 && array.byteLength === array.buffer.byteLength
    ? array
    : (array.slice() as T);
}

function partOf(geometry: THREE.BufferGeometry): MeshPart | null {
  const position = geometry.getAttribute("position");
  if (!position || position.count === 0) return null;
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const color = geometry.getAttribute("color");
  const index = geometry.getIndex();
  return {
    position: ownArray(position.array as Float32Array),
    normal: normal ? ownArray(normal.array as Float32Array) : null,
    color: color && isColorArray(color.array) ? ownArray(color.array) : null,
    colorSize: color?.itemSize ?? 0,
    colorNormalized: color?.normalized ?? false,
    index: index ? ownArray(index.array as Uint32Array | Uint16Array) : null,
  };
}

/** Parses one mesh file; runs the same in a worker or on the page. */
export async function parseMeshParts(
  format: MeshFormat,
  buffer: ArrayBuffer,
): Promise<MeshPart[]> {
  if (format === "stl") {
    const { STLLoader } = await import(
      "three/examples/jsm/loaders/STLLoader.js"
    );
    const geometry = new STLLoader().parse(buffer);
    // STL normals are per face, often missing or wrong: recompute them.
    geometry.deleteAttribute("normal");
    const part = partOf(geometry);
    return part ? [part] : [];
  }
  if (format === "ply") {
    const { PLYLoader } = await import(
      "three/examples/jsm/loaders/PLYLoader.js"
    );
    const part = partOf(new PLYLoader().parse(buffer));
    return part ? [part] : [];
  }
  const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
  const group = new OBJLoader().parse(new TextDecoder().decode(buffer));
  const parts: MeshPart[] = [];
  group.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const part = partOf(mesh.geometry);
    if (part) parts.push({ ...part, name: mesh.name });
  });
  return parts;
}

/** The buffers to transfer with `parts`. */
export function transferablesOf(parts: readonly MeshPart[]): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const part of parts) {
    for (const array of [part.position, part.normal, part.color, part.index]) {
      // A tag check, not instanceof: buffers may come from another realm.
      if (
        array &&
        Object.prototype.toString.call(array.buffer) === "[object ArrayBuffer]"
      ) {
        buffers.add(array.buffer as ArrayBuffer);
      }
    }
  }
  return [...buffers];
}

type WorkerAnswer = { parts?: MeshPart[]; error?: string };

/**
 * Parses in a Web Worker so a large file does not freeze the page. Falls
 * back to the page when workers are unavailable or the worker fails to
 * start; `signal` ends the worker.
 */
export function parseMeshOffThread(
  format: MeshFormat,
  buffer: ArrayBuffer,
  signal: AbortSignal,
): Promise<MeshPart[]> {
  if (typeof Worker === "undefined") return parseMeshParts(format, buffer);
  let worker: Worker;
  try {
    worker = new Worker(new URL("./model-mesh.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    return parseMeshParts(format, buffer);
  }
  // Kept for the page fallback: the transfer below empties `buffer`.
  const copy = buffer.slice(0);
  return new Promise<MeshPart[]>((resolve, reject) => {
    const stop = () => worker.terminate();
    signal.addEventListener(
      "abort",
      () => {
        stop();
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
    worker.onmessage = (event: MessageEvent<WorkerAnswer>) => {
      stop();
      if (event.data.parts) resolve(event.data.parts);
      else
        reject(new Error(event.data.error ?? "The model could not be read."));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      stop();
      // The worker itself failed (not the file): parse on the page.
      parseMeshParts(format, copy).then(resolve, reject);
    };
    worker.postMessage({ format, buffer }, [buffer]);
  });
}
