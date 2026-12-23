// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import {
  type CadModel,
  type CadWorkerAnswer,
  cadWorkerSource,
} from "./model-cad-worker-source";

// Runs the real kernel through the exact worker source the browser gets,
// in a context that refuses to compile strings, as the app's
// Content-Security-Policy does ('wasm-unsafe-eval' without 'unsafe-eval').

// The package compiles against the DOM library only, so the few Node APIs
// used here are typed by hand.
type NodeBuiltins = {
  "node:fs": {
    readFileSync: {
      (path: string): Uint8Array;
      (path: string, encoding: "utf8"): string;
    };
  };
  "node:module": {
    createRequire: (from: string) => { resolve: (id: string) => string };
  };
  "node:path": {
    dirname: (path: string) => string;
    join: (...parts: string[]) => string;
  };
  "node:vm": {
    createContext: (sandbox: object, options?: object) => object;
    runInContext: (code: string, context: object, options?: object) => unknown;
  };
};
const builtin = <K extends keyof NodeBuiltins>(id: K) =>
  (
    globalThis as unknown as {
      process: { getBuiltinModule: (id: string) => unknown };
    }
  ).process.getBuiltinModule(id) as NodeBuiltins[K];
const { readFileSync } = builtin("node:fs");
const { dirname, join } = builtin("node:path");
const vm = builtin("node:vm");

const require = builtin("node:module").createRequire(import.meta.url);
const packageDir = dirname(require.resolve("occt-import-js/package.json"));
const dist = join(packageDir, "dist");
const testFiles = join(packageDir, "test", "testfiles");
const GLUE_URL = "https://margaya.test/assets/kernel-glue.js";
const WASM_URL = "https://margaya.test/assets/kernel.wasm";

const glue = readFileSync(join(dist, "occt-import-js.js"), "utf8");
const wasm = readFileSync(join(dist, "occt-import-js.wasm"));

/** A context like a worker under the app's CSP. */
function workerContext() {
  const sandbox: Record<string, unknown> = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    performance,
    crypto,
    location: { href: "blob:https://margaya.test/worker" },
    fetch: async (url: string) => {
      if (url !== WASM_URL) throw new Error(`unexpected fetch of ${url}`);
      return {
        ok: true,
        url,
        arrayBuffer: async () =>
          wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength),
      };
    },
  };
  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: true },
  });
  sandbox.importScripts = (url: string) => {
    if (url !== GLUE_URL) throw new Error(`unexpected script ${url}`);
    vm.runInContext(glue, context, { filename: "kernel-glue.js" });
  };
  // Streaming compile needs a real Response; the ArrayBuffer path is the
  // browser's own fallback for a wrong MIME type.
  vm.runInContext(
    "var self = globalThis; delete WebAssembly.instantiateStreaming;",
    context,
  );
  return { sandbox, context };
}

function bufferOf(path: string): ArrayBuffer {
  const bytes = readFileSync(path);
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

const sizeOf = ({ bounds }: CadModel) =>
  [0, 1, 2].map((axis) => (bounds?.max[axis] ?? 0) - (bounds?.min[axis] ?? 0));

const tag = (value: unknown) => Object.prototype.toString.call(value);

describe("the CAD worker with the real kernel", () => {
  let send: (
    format: "step" | "iges" | "brep",
    buffer: ArrayBuffer,
  ) => Promise<{ answer: CadWorkerAnswer; transfer: unknown[] }>;

  beforeAll(() => {
    const { sandbox, context } = workerContext();
    let pending:
      | ((value: { answer: CadWorkerAnswer; transfer: unknown[] }) => void)
      | null = null;
    sandbox.postMessage = (answer: CadWorkerAnswer, transfer?: unknown[]) => {
      pending?.({ answer, transfer: transfer ?? [] });
    };
    vm.runInContext(cadWorkerSource(GLUE_URL, WASM_URL), context, {
      filename: "cad-worker.js",
    });
    let id = 0;
    send = (format, buffer) =>
      new Promise((resolve) => {
        id += 1;
        pending = resolve;
        const onmessage = sandbox.onmessage as (event: unknown) => void;
        onmessage({ data: { id, format, buffer } });
      });
  });

  const model = (answer: CadWorkerAnswer): CadModel => {
    if (!answer.model) throw new Error(answer.error);
    return answer.model;
  };

  it("needs the eval-free stand-in: the bare glue fails under the policy", async () => {
    const { context } = workerContext();
    vm.runInContext(glue, context, { filename: "kernel-glue.js" });
    const start = vm.runInContext(
      `occtimportjs({ locateFile: () => ${JSON.stringify(WASM_URL)} })`,
      context,
    ) as Promise<unknown>;
    await expect(start).rejects.toThrow(/disallowed/);
  }, 120_000);

  it("reads a 10 mm STEP cube", async () => {
    const { answer, transfer } = await send(
      "step",
      bufferOf(join(testFiles, "cube-10x10mm", "Cube 10x10.stp")),
    );
    const cube = model(answer);
    expect(cube.meshes).toHaveLength(1);
    expect(cube.triangles).toBe(12);
    const mesh = cube.meshes[0];
    expect(tag(mesh?.geometry.position)).toBe("[object Float32Array]");
    expect(tag(mesh?.geometry.index)).toBe("[object Uint32Array]");
    expect(mesh?.geometry.index).toHaveLength(36);
    // Moved to the page, not copied.
    expect(transfer.length).toBeGreaterThanOrEqual(2);
    for (const value of sizeOf(cube)) {
      expect(value).toBeCloseTo(10, 3);
    }
    expect(cube.root.children[0]).toMatchObject({
      name: "Cube 10x10",
      meshes: [0],
      triangles: 12,
    });
  }, 120_000);

  it("reads the same cube as IGES, keeping the kernel loaded", async () => {
    const { answer } = await send(
      "iges",
      bufferOf(join(testFiles, "cube-10x10mm", "Cube 10x10.igs")),
    );
    const cube = model(answer);
    expect(cube.triangles).toBe(12);
    expect(cube.root.children[0]?.name).toBe("Solid1");
    for (const value of sizeOf(cube)) {
      expect(value).toBeCloseTo(10, 3);
    }
  }, 120_000);

  it("reads a STEP assembly into named, coloured parts", async () => {
    const { answer } = await send(
      "step",
      bufferOf(join(testFiles, "cax-if", "as1_pe_203.stp")),
    );
    const assembly = model(answer);
    expect(assembly.meshes).toHaveLength(18);
    expect(assembly.meshes[0]?.triangles).toBe(660);
    expect(assembly.meshes[15]?.triangles).toBe(100);
    const parts = assembly.root.children[0]?.children ?? [];
    expect(parts.map((part) => part.name)).toEqual([
      "PLATE",
      "L_BRACKET_ASSEMBLY_ASM",
      "L_BRACKET_ASSEMBLY_ASM",
      "ROD_ASM",
    ]);
    expect(parts.map((part) => part.id)).toEqual([
      "0.0.0",
      "0.0.1",
      "0.0.2",
      "0.0.3",
    ]);
    expect(parts[1]?.meshes).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(parts.reduce((sum, part) => sum + part.triangles, 0)).toBe(
      assembly.triangles,
    );
    for (const mesh of assembly.meshes) {
      for (const channel of mesh.color ?? []) {
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(1);
      }
    }
    expect(assembly.meshes.some((mesh) => mesh.color)).toBe(true);
  }, 120_000);

  it("reads BREP", async () => {
    const { answer } = await send(
      "brep",
      bufferOf(join(testFiles, "cax-if-brep", "as1_pe_203.brep")),
    );
    expect(model(answer).meshes).toHaveLength(18);
  }, 120_000);

  it("answers a file it can't read with an error, then keeps working", async () => {
    const junk = new TextEncoder().encode("this is not a CAD file");
    const { answer } = await send("step", junk.buffer as ArrayBuffer);
    expect(answer.model).toBeUndefined();
    expect(answer.error).toBeTruthy();
    const { answer: next } = await send(
      "step",
      bufferOf(join(testFiles, "simple-basic-cube", "cube.stp")),
    );
    expect(model(next).meshes).toHaveLength(1);
  }, 120_000);
});
