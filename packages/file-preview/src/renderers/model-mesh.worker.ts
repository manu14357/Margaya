import { type MeshFormat, parseMeshParts, transferablesOf } from "./model-mesh";

// Parses STL, OBJ and PLY files off the page's main thread. Typed by hand:
// the package compiles against the DOM library, not the worker one.

type Request = { format: MeshFormat; buffer: ArrayBuffer };

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = async (event) => {
  try {
    const parts = await parseMeshParts(event.data.format, event.data.buffer);
    scope.postMessage({ parts }, transferablesOf(parts));
  } catch (error) {
    scope.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
