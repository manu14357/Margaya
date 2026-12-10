import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCadOffThread, releaseCadKernel } from "./model-cad";
import type { CadModel, CadWorkerRequest } from "./model-cad-worker-source";

vi.mock("occt-import-js/dist/occt-import-js.js?url", () => ({
  default: "/assets/kernel-glue.js",
}));
vi.mock("occt-import-js/dist/occt-import-js.wasm?url", () => ({
  default: "/assets/kernel.wasm",
}));

const model: CadModel = {
  meshes: [],
  root: { id: "0", name: "", meshes: [], triangles: 0, children: [] },
  bounds: null,
  triangles: 0,
};

/** Stands in for the browser's Worker; the test decides how it answers. */
class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  static answer: (worker: FakeWorker, request: CadWorkerRequest) => void = (
    worker,
    request,
  ) => worker.reply({ id: request.id, model });
  url: string;
  terminated = false;
  requests: CadWorkerRequest[] = [];
  constructor(url: string) {
    super();
    this.url = url;
    FakeWorker.all.push(this);
  }
  postMessage(request: CadWorkerRequest) {
    this.requests.push(request);
    queueMicrotask(() => FakeWorker.answer(this, request));
  }
  reply(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  terminate() {
    this.terminated = true;
  }
}

const blobs: Blob[] = [];

beforeEach(() => {
  FakeWorker.all = [];
  FakeWorker.answer = (worker, request) =>
    worker.reply({ id: request.id, model });
  vi.stubGlobal("Worker", FakeWorker);
  URL.createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return `blob:test/${blobs.length}`;
  });
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  releaseCadKernel();
  vi.unstubAllGlobals();
});

const signal = () => new AbortController().signal;

describe("parseCadOffThread", () => {
  it("starts one classic worker from the kernel's own asset URLs and reuses it", async () => {
    await expect(
      parseCadOffThread("step", new ArrayBuffer(8), signal()),
    ).resolves.toEqual(model);
    await parseCadOffThread("iges", new ArrayBuffer(8), signal());
    expect(FakeWorker.all).toHaveLength(1);
    const [worker] = FakeWorker.all;
    expect(worker?.requests.map((request) => request.format)).toEqual([
      "step",
      "iges",
    ]);
    const source = await blobs.at(-1)?.text();
    expect(source).toContain(
      JSON.stringify(new URL("/assets/kernel-glue.js", document.baseURI).href),
    );
    expect(source).toContain(
      JSON.stringify(new URL("/assets/kernel.wasm", document.baseURI).href),
    );
  });

  it("ends the worker when the file is cancelled mid-read", async () => {
    FakeWorker.answer = () => {};
    const controller = new AbortController();
    const reading = parseCadOffThread(
      "step",
      new ArrayBuffer(8),
      controller.signal,
    );
    await vi.waitFor(() => expect(FakeWorker.all[0]?.requests).toHaveLength(1));
    controller.abort();
    await expect(reading).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.all[0]?.terminated).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(FakeWorker.all[0]?.url);
  });

  it("rejects cleanly when the worker crashes, and starts afresh next time", async () => {
    FakeWorker.answer = (worker) =>
      worker.dispatchEvent(new Event("error", { cancelable: true }));
    await expect(
      parseCadOffThread("step", new ArrayBuffer(8), signal()),
    ).rejects.toThrow("The CAD kernel stopped before reading the file.");
    expect(FakeWorker.all[0]?.terminated).toBe(true);
    FakeWorker.answer = (worker, request) =>
      worker.reply({ id: request.id, model });
    await parseCadOffThread("step", new ArrayBuffer(8), signal());
    expect(FakeWorker.all).toHaveLength(2);
  });

  it("passes the kernel's error on and keeps the worker", async () => {
    FakeWorker.answer = (worker, request) =>
      worker.reply({ id: request.id, error: "not a STEP file" });
    await expect(
      parseCadOffThread("step", new ArrayBuffer(8), signal()),
    ).rejects.toThrow("not a STEP file");
    expect(FakeWorker.all[0]?.terminated).toBe(false);
  });

  it("reads one file at a time and drops a cancelled one before it starts", async () => {
    const first = parseCadOffThread("step", new ArrayBuffer(8), signal());
    const controller = new AbortController();
    const second = parseCadOffThread(
      "step",
      new ArrayBuffer(8),
      controller.signal,
    );
    controller.abort();
    await expect(first).resolves.toEqual(model);
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.all[0]?.requests).toHaveLength(1);
    expect(FakeWorker.all[0]?.terminated).toBe(false);
  });

  it("refuses where there are no workers, with no page fallback", async () => {
    vi.stubGlobal("Worker", undefined);
    await expect(
      parseCadOffThread("step", new ArrayBuffer(8), signal()),
    ).rejects.toThrow(/Web Workers/);
  });
});
