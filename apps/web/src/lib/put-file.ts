import { StorageUploadError } from "@/lib/upload-task-attachment";

// Sends a file's bytes to the address the API handed out, with progress.
// A dropped connection is tried again from the start while the page is open:
// each attempt replaces the last, so nothing half-sent is ever kept.

const RETRY_AFTER_MS = [1000, 4000];

/** The connection broke before storage answered. */
export class UploadConnectionError extends Error {
  constructor() {
    super("The connection was lost");
    this.name = "UploadConnectionError";
  }
}

function aborted() {
  return new DOMException("Aborted", "AbortError");
}

function send(
  url: string,
  headers: Record<string, string>,
  body: Blob,
  signal: AbortSignal | undefined,
  onProgress: ((sent: number) => void) | undefined,
): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(aborted());
      return;
    }
    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => onProgress?.(event.loaded);
    request.onload = () => resolve(request.status);
    request.onerror = () => reject(new UploadConnectionError());
    request.onabort = () => reject(aborted());
    request.onloadend = () => signal?.removeEventListener("abort", stop);
    signal?.addEventListener("abort", stop, { once: true });
    request.send(body);
  });
}

function pause(ms: number, signal: AbortSignal | undefined) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** PUTs `body`; throws StorageUploadError when storage refuses it. */
export async function putFile(
  url: string,
  headers: Record<string, string>,
  body: Blob,
  options: {
    signal?: AbortSignal;
    onProgress?: (sent: number) => void;
  } = {},
): Promise<void> {
  const { signal, onProgress } = options;
  for (let attempt = 0; ; attempt += 1) {
    const wait = RETRY_AFTER_MS[attempt];
    try {
      const status = await send(url, headers, body, signal, onProgress);
      if (status >= 200 && status < 300) return;
      // The last attempt arrived after all; only its answer was lost.
      if (status === 409 && attempt > 0) return;
      const passing = status >= 500 || status === 408 || status === 429;
      if (!passing || wait === undefined) throw new StorageUploadError(status);
    } catch (error) {
      if (!(error instanceof UploadConnectionError) || wait === undefined) {
        throw error;
      }
    }
    await pause(wait, signal);
    onProgress?.(0);
  }
}
