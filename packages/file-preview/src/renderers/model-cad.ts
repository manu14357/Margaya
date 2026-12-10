import type { CadFormat } from "../cad-formats";
import type { PreviewSource } from "../types";
import { cadCacheKey, sharedCadCache } from "./cad-cache";
import {
  type CadModel,
  type CadWorkerAnswer,
  type CadWorkerRequest,
  cadWorkerSource,
} from "./model-cad-worker-source";

export type {
  CadBounds,
  CadMesh,
  CadModel,
  CadNode,
} from "./model-cad-worker-source";

// STEP, IGES and BREP files go through a geometry kernel compiled to
// WebAssembly, always in a Web Worker: it takes seconds and hundreds of MB
// for a large assembly, far too much for the page's thread, so there is no
// page fallback. One worker is kept between files (starting the kernel
// costs more than most files) and stopped after a minute without work.
//
// The kernel's glue script and .wasm binary are LGPL-2.1. They are loaded
// at run time as separate, unmodified asset files and are never bundled
// into this package's own code, so an installation can swap them for
// another build of the same library.

const IDLE_MS = 60_000;

type Host = {
  worker: Worker;
  url: string;
  idle: ReturnType<typeof setTimeout> | null;
};

let host: Host | null = null;
let queue: Promise<unknown> = Promise.resolve();
let nextId = 1;

function abortError() {
  return new DOMException("Aborted", "AbortError");
}

/** Stops the kernel's worker now; the next file starts a new one. */
export function releaseCadKernel(): void {
  if (!host) return;
  if (host.idle) clearTimeout(host.idle);
  host.worker.terminate();
  URL.revokeObjectURL(host.url);
  host = null;
}

async function kernelUrls(): Promise<{ glue: string; wasm: string }> {
  const [glue, wasm] = await Promise.all([
    import("occt-import-js/dist/occt-import-js.js?url"),
    import("occt-import-js/dist/occt-import-js.wasm?url"),
  ]);
  const base =
    typeof document === "undefined" ? location.href : document.baseURI;
  return {
    glue: new URL(glue.default, base).href,
    wasm: new URL(wasm.default, base).href,
  };
}

async function startHost(): Promise<Host> {
  if (host) {
    if (host.idle) clearTimeout(host.idle);
    host.idle = null;
    return host;
  }
  const urls = await kernelUrls();
  // Checked again: another call may have started one meanwhile.
  if (host) return startHost();
  const url = URL.createObjectURL(
    new Blob([cadWorkerSource(urls.glue, urls.wasm)], {
      type: "text/javascript",
    }),
  );
  let worker: Worker;
  try {
    worker = new Worker(url, { name: "cad-kernel" });
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  host = { worker, url, idle: null };
  return host;
}

function idleLater(current: Host) {
  if (host !== current) return;
  if (current.idle) clearTimeout(current.idle);
  current.idle = setTimeout(() => {
    if (host === current) releaseCadKernel();
  }, IDLE_MS);
}

async function runOne(
  format: CadFormat,
  buffer: ArrayBuffer,
  signal: AbortSignal,
): Promise<CadModel> {
  if (signal.aborted) throw abortError();
  if (typeof Worker === "undefined") {
    throw new Error("CAD files need Web Workers, which aren't available.");
  }
  const current = await startHost();
  if (signal.aborted) {
    idleLater(current);
    throw abortError();
  }
  const { worker } = current;
  const id = nextId;
  nextId += 1;
  return new Promise<CadModel>((resolve, reject) => {
    const finish = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onCrash);
      worker.removeEventListener("messageerror", onCrash);
      signal.removeEventListener("abort", onAbort);
    };
    const onMessage = (event: MessageEvent<CadWorkerAnswer>) => {
      if (event.data?.id !== id) return;
      finish();
      idleLater(current);
      if (event.data.model) resolve(event.data.model);
      else reject(new Error(event.data.error || "The CAD file was not read."));
    };
    const onCrash = (event: Event) => {
      event.preventDefault();
      finish();
      if (host === current) releaseCadKernel();
      reject(new Error("The CAD kernel stopped before reading the file."));
    };
    const onAbort = () => {
      finish();
      // The kernel can't be interrupted mid-file: end the worker.
      if (host === current) releaseCadKernel();
      reject(abortError());
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onCrash);
    worker.addEventListener("messageerror", onCrash);
    signal.addEventListener("abort", onAbort, { once: true });
    const request: CadWorkerRequest = { id, format, buffer };
    worker.postMessage(request, [buffer]);
  });
}

/**
 * Reads a STEP, IGES or BREP file into triangles, in a Web Worker.
 * `buffer` is transferred (left empty). Files are read one at a time;
 * `signal` cancels a waiting request, or ends the worker for a running one.
 */
export function parseCadOffThread(
  format: CadFormat,
  buffer: ArrayBuffer,
  signal: AbortSignal,
): Promise<CadModel> {
  const run = queue.then(() => runOne(format, buffer, signal));
  queue = run.catch(() => {});
  return run;
}

/** A parsed model from the cache when the same file was read before. */
export async function readCadModel(
  format: CadFormat,
  buffer: ArrayBuffer,
  source: PreviewSource,
  signal: AbortSignal,
): Promise<CadModel> {
  const key = cadCacheKey(source);
  const cache = sharedCadCache();
  if (key) {
    const hit = await cache.get(key);
    if (signal.aborted) throw abortError();
    if (hit) return hit;
  }
  const model = await parseCadOffThread(format, buffer, signal);
  if (key) void cache.put(key, model);
  return model;
}
