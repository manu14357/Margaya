import { describe, expect, it, vi } from "vitest";
import {
  type CadWorkerScope,
  cadWorkerMain,
  cadWorkerSource,
  convertCadResult,
  cspSafeFunction,
  type KernelResult,
} from "./model-cad-worker-source";

// Two triangles sharing an edge, as the kernel reports a body.
const square = (offset: number, extra: Record<string, unknown> = {}) => ({
  attributes: {
    position: {
      array: [offset, 0, 0, offset + 2, 0, 0, offset + 2, 3, 0, offset, 3, 4],
    },
    normal: { array: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] },
  },
  index: { array: [0, 1, 2, 0, 2, 3] },
  ...extra,
});

const assembly: KernelResult = {
  success: true,
  root: {
    name: "",
    meshes: [],
    children: [
      {
        name: "FRAME",
        meshes: [],
        children: [
          { name: " Plate ", meshes: [0], children: [] },
          { name: "", meshes: [1, 99, -1], children: [] },
        ],
      },
    ],
  },
  meshes: [
    square(0, { name: "plate body", color: [0.5, 0.25, 1.5] }),
    square(10),
    square(20, { name: "loose" }),
  ],
};

describe("convertCadResult", () => {
  const model = convertCadResult(assembly);

  it("turns plain arrays into typed ones", () => {
    const first = model.meshes[0];
    expect(first?.geometry.position).toBeInstanceOf(Float32Array);
    expect(first?.geometry.normal).toBeInstanceOf(Float32Array);
    expect(first?.geometry.index).toBeInstanceOf(Uint32Array);
    expect(Array.from(first?.geometry.index ?? [])).toEqual([0, 1, 2, 0, 2, 3]);
    expect(first?.geometry.color).toBeNull();
    expect(first?.triangles).toBe(2);
    expect(model.triangles).toBe(6);
  });

  it("keeps the body's colour, clamped, and its name", () => {
    expect(model.meshes[0]?.color).toEqual([0.5, 0.25, 1]);
    expect(model.meshes[0]?.name).toBe("plate body");
    expect(model.meshes[1]?.color).toBeNull();
  });

  it("measures the bounding box over every body", () => {
    expect(model.bounds).toEqual({ min: [0, 0, 0], max: [22, 3, 4] });
  });

  it("builds a tree with path ids, dropping bad mesh references", () => {
    const frame = model.root.children[0];
    expect(frame?.id).toBe("0.0");
    expect(frame?.children.map((child) => child.id)).toEqual([
      "0.0.0",
      "0.0.1",
    ]);
    expect(frame?.children[0]?.name).toBe("Plate");
    expect(frame?.children[1]?.meshes).toEqual([1]);
    expect(frame?.triangles).toBe(4);
  });

  it("gives bodies no node lists to the root", () => {
    expect(model.root.meshes).toEqual([2]);
    expect(model.root.triangles).toBe(6);
  });

  it("paints faces with colours of their own per vertex", () => {
    const painted = convertCadResult({
      success: true,
      root: { meshes: [0] },
      meshes: [
        square(0, {
          color: [1, 1, 1],
          brep_faces: [
            { first: 0, last: 0, color: [1, 0, 0] },
            { first: 1, last: 1, color: null },
          ],
        }),
      ],
    });
    const colors = Array.from(painted.meshes[0]?.geometry.color ?? []);
    expect(painted.meshes[0]?.geometry.colorSize).toBe(3);
    // Vertices 0, 1 and 2 belong to the red face; 3 keeps the body's white.
    expect(colors.slice(0, 3)).toEqual([1, 0, 0]);
    expect(colors.slice(9, 12)).toEqual([1, 1, 1]);
    const mid = convertCadResult({
      success: true,
      meshes: [
        square(0, {
          brep_faces: [{ first: 0, last: 1, color: [0.5, 0.5, 0.5] }],
        }),
      ],
    });
    expect(mid.meshes[0]?.geometry.color?.[0]).toBeCloseTo(0.5, 5);
    // The kernel's colours are linear already: lightening or darkening them
    // again would show every part in the wrong shade.
  });

  it("drops the triangles of a body with a broken index", () => {
    const broken = convertCadResult({
      success: true,
      meshes: [{ ...square(0), index: { array: [0, 1, 7] } }],
    });
    expect(broken.meshes[0]?.triangles).toBe(0);
    expect(broken.bounds).toBeNull();
  });

  it("copes with an empty result", () => {
    const empty = convertCadResult({ success: true });
    expect(empty.meshes).toEqual([]);
    expect(empty.bounds).toBeNull();
    expect(empty.root).toEqual({
      id: "0",
      name: "",
      meshes: [],
      triangles: 0,
      children: [],
    });
  });
});

describe("cspSafeFunction", () => {
  // The two shapes the kernel's glue generates, as it generates them.
  const boundBody = `return function (arg0,arg1) {
var arg0Wired = argType0['toWireType'](null, arg0);
var arg1Wired = argType1['toWireType'](null, arg1);
var rv = invoker(fn,arg0Wired,arg1Wired);
arg1Wired_dtor(arg1Wired);
var ret = retType['fromWireType'](rv);
return ret;
}
`;

  it("builds bound functions without evaluating strings", () => {
    const RealFunction = vi.fn() as unknown as FunctionConstructor;
    const Safe = cspSafeFunction(RealFunction);
    const factory = Safe(
      "humanName",
      "throwBindingError",
      "invoker",
      "fn",
      "runDestructors",
      "retType",
      "classParam",
      "argType0",
      "argType1",
      "arg1Wired_dtor",
      boundBody,
    ) as unknown as (...closure: unknown[]) => (...args: unknown[]) => unknown;
    expect(RealFunction).not.toHaveBeenCalled();
    const freed: unknown[] = [];
    const wire = (prefix: string) => ({
      toWireType: (_: unknown, value: unknown) => `${prefix}:${value}`,
    });
    const bound = factory(
      "add",
      () => {},
      (fn: string, a: string, b: string) => `${fn}(${a},${b})`,
      "fn#1",
      () => {},
      { fromWireType: (value: string) => `<${value}>` },
      null,
      wire("a"),
      wire("b"),
      (value: unknown) => freed.push(value),
    );
    expect(bound(1, 2)).toBe("<fn#1(a:1,b:2)>");
    expect(freed).toEqual(["b:2"]);
  });

  it("builds method callers that read arguments from memory", () => {
    const Safe = cspSafeFunction(vi.fn() as unknown as FunctionConstructor);
    const factory = Safe(
      "retType",
      "argType0",
      "emval_returnValue",
      "return function (obj, func, destructorsRef, args) {\n  var arg0 = argType0.readValueFromPointer(args);\n  var rv = func.call(obj, arg0);\n  return emval_returnValue(retType, destructorsRef, rv);\n};\n",
    ) as unknown as (...closure: unknown[]) => (...args: unknown[]) => unknown;
    const caller = factory(
      "ret",
      {
        readValueFromPointer: (pointer: number) => pointer * 10,
        argPackAdvance: 8,
      },
      (_type: unknown, _ref: unknown, value: unknown) => ({ value }),
    );
    const target = { base: 1 };
    const result = caller(
      target,
      function (this: { base: number }, value: number) {
        return this.base + value;
      },
      null,
      4,
    );
    expect(result).toEqual({ value: 41 });
  });

  it("hands anything else to the real constructor and passes instanceof", () => {
    // The real constructor's shape (its prototype), with a call we can see.
    const RealFunction = new Proxy(Function, { apply: () => "real" });
    const Safe = cspSafeFunction(RealFunction);
    expect(Safe("a", "return a")).toBe("real");
    expect(Safe instanceof Safe).toBe(true);
    expect((() => {}) instanceof Safe).toBe(true);
  });
});

describe("the worker source", () => {
  it("is built only from self-contained functions", () => {
    const source = cadWorkerSource(
      "https://x.test/g.js",
      "https://x.test/k.wasm",
    );
    expect(source).toContain('"https://x.test/g.js"');
    expect(source).toContain('"https://x.test/k.wasm"');
    // It parses as a script on its own: nothing refers to module scope.
    expect(() => new Function(source)).not.toThrow();
  });

  it("reports a kernel that fails to load as an error, then retries", async () => {
    const messages: unknown[] = [];
    const scope: CadWorkerScope = {
      Function,
      importScripts: vi.fn(() => {
        throw new Error("blocked");
      }),
      onmessage: null,
      postMessage: (message) => messages.push(message),
    };
    cadWorkerMain(scope, convertCadResult, cspSafeFunction, "g", "w");
    const request = {
      id: 7,
      format: "step" as const,
      buffer: new ArrayBuffer(4),
    };
    await scope.onmessage?.({ data: request });
    await scope.onmessage?.({ data: { ...request, id: 8 } });
    expect(messages).toEqual([
      { id: 7, error: "blocked" },
      { id: 8, error: "blocked" },
    ]);
    expect(scope.importScripts).toHaveBeenCalledTimes(2);
  });
});
