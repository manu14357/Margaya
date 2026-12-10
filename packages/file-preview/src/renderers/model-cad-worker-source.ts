import type { CadFormat } from "../cad-formats";
import type { MeshPart } from "./model-mesh";

// The CAD worker's code. The worker is a classic script built from a Blob
// (model-cad.ts), so it can load the kernel's glue with importScripts: the
// glue is not an ES module. Its source is the text of the three functions
// below, so each must stay SELF-CONTAINED: no imports, no module-level
// helpers or constants, nothing but its parameters and standard globals.
// Types are fine; they are erased before the text is taken.

/** One triangulated body, ready for a three.js BufferGeometry. */
export type CadMesh = {
  name: string;
  /** The body's own colour, linear RGB 0..1, or null for the neutral one. */
  color: [number, number, number] | null;
  triangles: number;
  /**
   * Vertex arrays. `geometry.color` is set (linear RGB) only when faces of
   * the body carry colours of their own.
   */
  geometry: MeshPart;
};

/** A node of the file's assembly tree. */
export type CadNode = {
  /** The node's path from the root ("0", "0.2", "0.2.1"): stable per file. */
  id: string;
  /** "" when the file names nothing here. */
  name: string;
  /** Indices into `CadModel.meshes` owned by this node itself. */
  meshes: number[];
  /** Triangles of this node and everything under it. */
  triangles: number;
  children: CadNode[];
};

export type CadBounds = {
  min: [number, number, number];
  max: [number, number, number];
};

/** A parsed CAD file. Lengths are millimetres. */
export type CadModel = {
  meshes: CadMesh[];
  root: CadNode;
  /** Null when the file holds no triangles. */
  bounds: CadBounds | null;
  triangles: number;
};

/** The kernel's result, as far as it is read here. Arrays are plain arrays. */
export type KernelColor = number[] | null | undefined;

export type KernelMesh = {
  name?: string;
  color?: KernelColor;
  brep_faces?: Array<{ first: number; last: number; color?: KernelColor }>;
  attributes?: {
    position?: { array?: ArrayLike<number> };
    normal?: { array?: ArrayLike<number> };
  };
  index?: { array?: ArrayLike<number> };
};

export type KernelNode = {
  name?: string;
  meshes?: number[];
  children?: KernelNode[];
};

export type KernelResult = {
  success: boolean;
  root?: KernelNode;
  meshes?: KernelMesh[];
};

/**
 * The kernel's result as typed arrays and a parts tree. Pure; runs in the
 * worker (from its source text) and in tests.
 */
export function convertCadResult(result: KernelResult): CadModel {
  const rgb = (value: KernelColor): [number, number, number] | null => {
    if (!Array.isArray(value) || value.length < 3) return null;
    const out: [number, number, number] = [0, 0, 0];
    for (let channel = 0; channel < 3; channel += 1) {
      const number = Number(value[channel]);
      if (!Number.isFinite(number)) return null;
      out[channel] = Math.min(1, Math.max(0, number));
    }
    return out;
  };
  const sameColor = (
    a: [number, number, number] | null,
    b: [number, number, number] | null,
  ) =>
    a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);

  const min: [number, number, number] = [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];
  const max: [number, number, number] = [
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  const sources = Array.isArray(result.meshes) ? result.meshes : [];
  const meshes: CadMesh[] = [];
  let total = 0;

  for (const source of sources) {
    const positionSource = source?.attributes?.position?.array ?? [];
    const vertexCount = Math.floor(positionSource.length / 3);
    const exact = (array: ArrayLike<number>) => {
      const typed = new Float32Array(array);
      return typed.length === vertexCount * 3
        ? typed
        : typed.slice(0, vertexCount * 3);
    };
    const position = exact(positionSource);
    const normalSource = source?.attributes?.normal?.array;
    const normal =
      normalSource && normalSource.length === positionSource.length
        ? exact(normalSource)
        : null;

    let index: Uint32Array | null = null;
    const indexSource = source?.index?.array;
    if (indexSource && indexSource.length > 0) {
      const usable = indexSource.length - (indexSource.length % 3);
      index = new Uint32Array(usable);
      for (let at = 0; at < usable; at += 1) {
        const value = indexSource[at] as number;
        if (!Number.isInteger(value) || value < 0 || value >= vertexCount) {
          // A broken index would draw garbage: drop the body's triangles.
          index = new Uint32Array(0);
          break;
        }
        index[at] = value;
      }
    }
    const triangles = index ? index.length / 3 : Math.floor(vertexCount / 3);
    if (triangles > 0) {
      for (let at = 0; at < position.length; at += 3) {
        for (let axis = 0; axis < 3; axis += 1) {
          const value = position[at + axis] as number;
          if (value < (min[axis] as number)) min[axis] = value;
          if (value > (max[axis] as number)) max[axis] = value;
        }
      }
    }

    const color = rgb(source?.color);
    const faces = Array.isArray(source?.brep_faces) ? source.brep_faces : [];
    const faceColors = faces.map((face) => rgb(face?.color));
    let vertexColor: Float32Array | null = null;
    const indices = index;
    if (
      indices &&
      triangles > 0 &&
      faceColors.some((faceColor) => faceColor && !sameColor(faceColor, color))
    ) {
      // Faces of one body in different colours: paint them per vertex. The
      // kernel gives each face its own vertices, so faces don't bleed.
      // The kernel answers in linear light, as vertex colours are read; the
      // base is the viewer's neutral grey in the same terms.
      const base = color ?? [0.479, 0.539, 0.509];
      const painted = new Float32Array(vertexCount * 3);
      for (let vertex = 0; vertex < vertexCount; vertex += 1) {
        painted.set(base, vertex * 3);
      }
      faces.forEach((face, faceIndex) => {
        const faceColor = faceColors[faceIndex];
        if (!faceColor) return;
        const first = Math.max(0, Math.floor(Number(face?.first)));
        const last = Math.min(triangles - 1, Math.floor(Number(face?.last)));
        for (let triangle = first; triangle <= last; triangle += 1) {
          for (let corner = 0; corner < 3; corner += 1) {
            painted.set(faceColor, (indices[triangle * 3 + corner] ?? 0) * 3);
          }
        }
      });
      vertexColor = painted;
    }

    total += triangles;
    meshes.push({
      name: typeof source?.name === "string" ? source.name.trim() : "",
      color,
      triangles,
      geometry: {
        position,
        normal,
        color: vertexColor,
        colorSize: vertexColor ? 3 : 0,
        colorNormalized: false,
        index,
      },
    });
  }

  const used = new Uint8Array(meshes.length);
  const walk = (node: KernelNode | undefined, id: string): CadNode => {
    const own: number[] = [];
    const listed = node?.meshes;
    for (const value of Array.isArray(listed) ? listed : []) {
      if (Number.isInteger(value) && value >= 0 && value < meshes.length) {
        own.push(value);
        used[value] = 1;
      }
    }
    const kids = node?.children;
    const children = (Array.isArray(kids) ? kids : []).map((child, at) =>
      walk(child, `${id}.${at}`),
    );
    let triangles = 0;
    for (const mesh of own) triangles += meshes[mesh]?.triangles ?? 0;
    for (const child of children) triangles += child.triangles;
    return {
      id,
      name: typeof node?.name === "string" ? node.name.trim() : "",
      meshes: own,
      triangles,
      children,
    };
  };
  const root = walk(result.root, "0");
  // Bodies no node lists still show, as the root's own.
  meshes.forEach((mesh, at) => {
    if (used[at]) return;
    root.meshes.push(at);
    root.triangles += mesh.triangles;
  });

  return {
    meshes,
    root,
    bounds: min[0] <= max[0] ? { min, max } : null,
    triangles: total,
  };
}

type Invoker = (...args: unknown[]) => unknown;
type WireType = {
  toWireType: (destructors: unknown[] | null, value: unknown) => unknown;
  fromWireType: (value: unknown) => unknown;
  readValueFromPointer: (pointer: number) => unknown;
  argPackAdvance: number;
};

/**
 * A stand-in for the global `Function` constructor that builds the kernel's
 * binding glue without evaluating strings. The app's Content-Security-Policy
 * allows WebAssembly but not JavaScript eval, and the glue generates two
 * kinds of small wrapper functions from source text at start-up and on
 * first use. Both are recognised here and built as closures with the same
 * behaviour; anything else goes to the real constructor (which the policy
 * may refuse, as it should).
 */
export function cspSafeFunction(
  RealFunction: FunctionConstructor,
): FunctionConstructor {
  const count = (names: string[], pattern: RegExp) =>
    names.filter((name) => pattern.test(name)).length;

  // A bound C++ function: wire the arguments, call, unwire the result.
  const boundFunction = (names: string[], body: string) => {
    if (body.includes("await") || body.includes(".then(")) return null;
    const argCount = count(names, /^argType\d+$/);
    const dtorTargets = names
      .filter((name) => name.endsWith("_dtor"))
      .map((name) => name.slice(0, -"_dtor".length));
    const isMethod = body.includes("var thisWired = ");
    const usesStack = body.includes("var destructors = [];");
    const returns = body.includes("retType['fromWireType']");
    return (...closure: unknown[]) => {
      const invoke = closure[2] as Invoker;
      const fn = closure[3];
      const runDestructors = closure[4] as (list: unknown[]) => void;
      const retType = closure[5] as WireType;
      const classParam = closure[6] as WireType;
      const argTypes = closure.slice(7, 7 + argCount) as WireType[];
      const dtors = closure.slice(7 + argCount) as Array<(v: unknown) => void>;
      return function (this: unknown, ...args: unknown[]) {
        const destructors: unknown[] | null = usesStack ? [] : null;
        const wired: unknown[] = [fn];
        let thisWired: unknown;
        if (isMethod) {
          thisWired = classParam.toWireType(destructors, this);
          wired.push(thisWired);
        }
        const argsWired: unknown[] = [];
        for (let at = 0; at < argCount; at += 1) {
          argsWired.push(
            (argTypes[at] as WireType).toWireType(destructors, args[at]),
          );
        }
        const rv = invoke(...wired, ...argsWired);
        if (destructors) {
          runDestructors(destructors);
        } else {
          dtorTargets.forEach((target, at) => {
            const value =
              target === "thisWired"
                ? thisWired
                : argsWired[Number.parseInt(target.slice(3), 10)];
            (dtors[at] as (v: unknown) => void)(value);
          });
        }
        return returns ? retType.fromWireType(rv) : undefined;
      };
    };
  };

  // A call from C++ into a JavaScript function or method.
  const methodCaller = (names: string[], body: string) => {
    const argCount = count(names, /^argType\d+$/);
    const returns = names.includes("emval_returnValue");
    const construct = body.includes("new func(");
    const withObject = body.includes("func.call(obj");
    return (...closure: unknown[]) => {
      const retType = closure[0];
      const argTypes = closure.slice(1, 1 + argCount) as WireType[];
      const returnValue = closure[1 + argCount] as (
        type: unknown,
        destructorsRef: unknown,
        value: unknown,
      ) => unknown;
      return (
        obj: unknown,
        func: (...values: unknown[]) => unknown,
        destructorsRef: unknown,
        args: number,
      ) => {
        const values: unknown[] = [];
        let offset = 0;
        for (const type of argTypes) {
          values.push(type.readValueFromPointer(args + offset));
          offset += type.argPackAdvance;
        }
        let rv: unknown;
        if (construct) {
          rv = Reflect.construct(func, values);
        } else if (withObject) {
          rv = Reflect.apply(func, obj, values);
        } else {
          rv = Reflect.apply(func, values[0], values.slice(1));
        }
        return returns ? returnValue(retType, destructorsRef, rv) : undefined;
      };
    };
  };

  const SafeFunction = function (this: unknown, ...parts: unknown[]) {
    const names = parts.slice(0, -1).map(String);
    const body = String(parts[parts.length - 1] ?? "");
    let built: ((...closure: unknown[]) => unknown) | null = null;
    if (names[0] === "humanName" && body.startsWith("return function (")) {
      built = boundFunction(names, body);
    } else if (
      names[0] === "retType" &&
      body.startsWith("return function (obj, func, destructorsRef, args)")
    ) {
      built = methodCaller(names, body);
    }
    if (built) return built;
    return RealFunction(...(parts as string[]));
  };
  SafeFunction.prototype = RealFunction.prototype;
  return SafeFunction as unknown as FunctionConstructor;
}

export type CadWorkerRequest = {
  id: number;
  format: CadFormat;
  buffer: ArrayBuffer;
};

export type CadWorkerAnswer =
  | { id: number; model: CadModel; error?: undefined }
  | { id: number; error: string; model?: undefined };

type Kernel = {
  ReadFile: (
    format: CadFormat,
    content: Uint8Array,
    params: { linearUnit: string } | null,
  ) => KernelResult;
};

export type CadWorkerScope = {
  Function: FunctionConstructor;
  importScripts: (url: string) => void;
  occtimportjs?: (overrides: {
    locateFile: (path: string) => string;
  }) => Promise<Kernel>;
  onmessage: ((event: { data: CadWorkerRequest }) => void) | null;
  postMessage: (message: CadWorkerAnswer, transfer?: Transferable[]) => void;
};

/**
 * The worker's entry: loads the kernel on the first request and keeps it
 * for the next ones; answers each request with a model or an error.
 */
export function cadWorkerMain(
  scope: CadWorkerScope,
  convert: typeof convertCadResult,
  safeFunction: typeof cspSafeFunction,
  glueUrl: string,
  wasmUrl: string,
): void {
  let kernel: Promise<Kernel> | null = null;
  let patched = false;
  const load = () => {
    if (!kernel) {
      if (!patched) {
        scope.Function = safeFunction(scope.Function);
        patched = true;
      }
      scope.importScripts(glueUrl);
      const factory = scope.occtimportjs;
      if (typeof factory !== "function") {
        throw new Error("The CAD kernel did not load.");
      }
      kernel = factory({ locateFile: () => wasmUrl });
    }
    return kernel;
  };
  scope.onmessage = async (event) => {
    const { id, format, buffer } = event.data;
    try {
      const api = await load();
      const result = api.ReadFile(format, new Uint8Array(buffer), {
        linearUnit: "millimeter",
      });
      if (!result?.success) {
        scope.postMessage({ id, error: "The CAD file could not be read." });
        return;
      }
      const model = convert(result);
      const transfer: ArrayBuffer[] = [];
      for (const mesh of model.meshes) {
        const { position, normal, color, index } = mesh.geometry;
        for (const array of [position, normal, color, index]) {
          if (array) transfer.push(array.buffer as ArrayBuffer);
        }
      }
      scope.postMessage({ id, model }, transfer);
    } catch (error) {
      // A kernel that threw may be left broken: start a fresh one next time.
      kernel = null;
      scope.postMessage({
        id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}

/**
 * The worker's whole source. `glueUrl` and `wasmUrl` must be absolute: a
 * blob: worker has no base address to resolve relative ones against.
 */
export function cadWorkerSource(glueUrl: string, wasmUrl: string): string {
  return [
    '"use strict";',
    `(${cadWorkerMain.toString()})(self, ${convertCadResult.toString()}, ${cspSafeFunction.toString()}, ${JSON.stringify(glueUrl)}, ${JSON.stringify(wasmUrl)});`,
    "",
  ].join("\n");
}
