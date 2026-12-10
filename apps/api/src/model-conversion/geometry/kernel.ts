import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ModelConversionError } from "../types";
import type { Body, ColorGroup, ModelScene, Rgb, SceneNode } from "./scene";

// STEP, IGES and BREP go through a geometry kernel compiled to WebAssembly.
// Its glue script and .wasm are LGPL-2.1 and stay separate, unmodified files
// next to their licences in node_modules (they are never bundled), so an
// installation can swap them for another build of the same library: point
// MODEL_CONVERSION_KERNEL_DIR at a folder with occt-import-js.js and
// occt-import-js.wasm.

export type CadFormat = "step" | "iges" | "brep";

const CAD_FORMATS: Readonly<Record<string, CadFormat>> = {
  step: "step",
  stp: "step",
  iges: "iges",
  igs: "iges",
  brep: "brep",
  brp: "brep",
};

export function cadFormatOf(extension: string): CadFormat | null {
  return CAD_FORMATS[extension] ?? null;
}

const GLUE = "occt-import-js.js";
const WASM = "occt-import-js.wasm";

/** The folder that holds the kernel's two files, or null without one. */
export function kernelDirectory(): string | null {
  const override = process.env.MODEL_CONVERSION_KERNEL_DIR?.trim();
  if (override) return existsSync(join(override, GLUE)) ? override : null;
  const here = dirname(fileURLToPath(import.meta.url));
  const starts = [
    import.meta.url,
    // A source checkout: the previewer's copy of the same package.
    join(here, "../../../../../packages/file-preview/package.json"),
  ];
  for (const start of starts) {
    try {
      const entry = createRequire(start).resolve("occt-import-js");
      const directory = dirname(entry);
      if (existsSync(join(directory, WASM))) return directory;
    } catch {
      // Not installed there: try the next place.
    }
  }
  return null;
}

type KernelMesh = {
  name?: unknown;
  color?: unknown;
  brep_faces?: Array<{ first: number; last: number; color?: unknown }>;
  attributes?: {
    position?: { array?: ArrayLike<number> };
    normal?: { array?: ArrayLike<number> };
  };
  index?: { array?: ArrayLike<number> };
};

type KernelNode = {
  name?: unknown;
  meshes?: unknown;
  children?: unknown;
};

export type KernelResult = {
  success?: boolean;
  root?: KernelNode;
  meshes?: KernelMesh[];
};

function rgbOf(value: unknown): Rgb | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  const out: Rgb = [0, 0, 0];
  for (let channel = 0; channel < 3; channel += 1) {
    const number = Number(value[channel]);
    if (!Number.isFinite(number)) return null;
    // The kernel answers in linear light already.
    out[channel] = Math.min(1, Math.max(0, number));
  }
  return out;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function bodyOf(mesh: KernelMesh): Body | null {
  const positions = mesh.attributes?.position?.array ?? [];
  const vertices = Math.floor(positions.length / 3);
  const position = Float32Array.from(
    { length: vertices * 3 },
    (_, at) => positions[at] as number,
  );
  const source = mesh.index?.array ?? [];
  const usable = source.length - (source.length % 3);
  if (usable === 0) return null;
  for (let at = 0; at < usable; at += 1) {
    const value = source[at] as number;
    if (!Number.isInteger(value) || value < 0 || value >= vertices) return null;
  }
  const normals = mesh.attributes?.normal?.array;
  const normal =
    normals && normals.length >= vertices * 3
      ? Float32Array.from(
          { length: vertices * 3 },
          (_, at) => normals[at] as number,
        )
      : new Float32Array(vertices * 3);

  // Triangles in runs of one colour: a face's own, or the body's.
  const own = rgbOf(mesh.color);
  const triangles = usable / 3;
  const paint = new Int32Array(triangles);
  const colors: Array<Rgb | null> = [own];
  const byKey = new Map<string, number>([[own ? own.join() : "", 0]]);
  for (const face of Array.isArray(mesh.brep_faces) ? mesh.brep_faces : []) {
    const color = rgbOf(face.color);
    if (!color) continue;
    const key = color.join();
    let slot = byKey.get(key);
    if (slot === undefined) {
      slot = colors.length;
      colors.push(color);
      byKey.set(key, slot);
    }
    const first = Math.max(0, Math.floor(Number(face.first)));
    const last = Math.min(triangles - 1, Math.floor(Number(face.last)));
    for (let triangle = first; triangle <= last; triangle += 1) {
      paint[triangle] = slot;
    }
  }
  const index = new Uint32Array(usable);
  const groups: ColorGroup[] = [];
  let next = 0;
  for (let slot = 0; slot < colors.length; slot += 1) {
    const first = next;
    for (let triangle = 0; triangle < triangles; triangle += 1) {
      if (paint[triangle] !== slot) continue;
      index[next] = source[triangle * 3] as number;
      index[next + 1] = source[triangle * 3 + 1] as number;
      index[next + 2] = source[triangle * 3 + 2] as number;
      next += 3;
    }
    if (next > first) {
      groups.push({ color: colors[slot] ?? null, first, count: next - first });
    }
  }
  return { name: textOf(mesh.name), position, normal, index, groups };
}

/** The kernel's answer as a scene: millimetres, Z up. */
export function sceneOfKernel(result: KernelResult): ModelScene {
  const bodies: Body[] = [];
  const slots = (Array.isArray(result.meshes) ? result.meshes : []).map(
    (mesh) => {
      const body = bodyOf(mesh);
      if (!body) return -1;
      bodies.push(body);
      return bodies.length - 1;
    },
  );
  const used = new Set<number>();
  const walk = (node: KernelNode | undefined): SceneNode => {
    const own: number[] = [];
    for (const value of Array.isArray(node?.meshes) ? node.meshes : []) {
      const slot = slots[value as number] ?? -1;
      if (slot < 0) continue;
      own.push(slot);
      used.add(slot);
    }
    const children = Array.isArray(node?.children)
      ? (node.children as KernelNode[]).map(walk)
      : [];
    return { name: textOf(node?.name), bodies: own, children };
  };
  const root = walk(result.root);
  // Bodies no node lists still show, as the root's own.
  bodies.forEach((_, at) => {
    if (!used.has(at)) root.bodies.push(at);
  });
  return { root, bodies, up: "z", unit: 1, cad: true };
}

type Kernel = {
  ReadFile: (
    format: CadFormat,
    content: Uint8Array,
    params: { linearUnit: string },
  ) => KernelResult;
};

export async function readCad(
  format: CadFormat,
  bytes: Uint8Array,
): Promise<ModelScene> {
  const directory = kernelDirectory();
  if (!directory) throw new Error("The CAD kernel isn't installed.");
  const require = createRequire(join(directory, GLUE));
  const factory = require(join(directory, GLUE)) as (overrides: {
    locateFile: (path: string) => string;
    print: () => void;
    printErr: () => void;
  }) => Promise<Kernel>;
  const silent = () => {};
  const kernel = await factory({
    locateFile: (path) => join(directory, path),
    print: silent,
    printErr: silent,
  });
  const result = kernel.ReadFile(format, bytes, { linearUnit: "millimeter" });
  if (!result?.success) throw new ModelConversionError("unreadable");
  return sceneOfKernel(result);
}
