import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { putFile, UploadConnectionError } from "./put-file";
import { StorageUploadError } from "./upload-task-attachment";

type Answer = number | "lost" | "hang";
let answers: Answer[] = [];
let sent = 0;

class FakeRequest {
  status = 0;
  upload: { onprogress?: (event: { loaded: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  onloadend?: () => void;
  open() {}
  setRequestHeader() {}
  abort() {
    this.onabort?.();
    this.onloadend?.();
  }
  send() {
    sent += 1;
    const answer = answers.shift() ?? 200;
    if (answer === "hang") return;
    queueMicrotask(() => {
      this.upload.onprogress?.({ loaded: 2 });
      if (answer === "lost") this.onerror?.();
      else {
        this.status = answer;
        this.onload?.();
      }
      this.onloadend?.();
    });
  }
}

beforeEach(() => {
  sent = 0;
  vi.useFakeTimers();
  vi.stubGlobal("XMLHttpRequest", FakeRequest);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const body = new Blob(["abcd"]);
async function settle<T>(promise: Promise<T>) {
  const result = promise.then(
    () => null,
    (error: unknown) => error,
  );
  await vi.runAllTimersAsync();
  return result;
}

describe("putFile", () => {
  it("reports progress and starts it over when the connection breaks", async () => {
    answers = ["lost", 503, 200];
    const onProgress = vi.fn();
    expect(await settle(putFile("/u", {}, body, { onProgress }))).toBeNull();
    expect(sent).toBe(3);
    expect(onProgress.mock.calls.map(([value]) => value)).toEqual([
      2, 0, 2, 0, 2,
    ]);
  });

  it("gives up after three lost connections", async () => {
    answers = ["lost", "lost", "lost"];
    expect(await settle(putFile("/u", {}, body))).toBeInstanceOf(
      UploadConnectionError,
    );
    expect(sent).toBe(3);
  });

  it("never repeats what storage refused", async () => {
    answers = [403];
    expect(await settle(putFile("/u", {}, body))).toBeInstanceOf(
      StorageUploadError,
    );
    expect(sent).toBe(1);
  });

  it("counts a file that arrived although its answer was lost", async () => {
    answers = ["lost", 409];
    expect(await settle(putFile("/u", {}, body))).toBeNull();
    answers = [409];
    expect(await settle(putFile("/u", {}, body))).toBeInstanceOf(
      StorageUploadError,
    );
  });

  it("stops at once when cancelled", async () => {
    answers = ["hang"];
    const controller = new AbortController();
    const result = settle(
      putFile("/u", {}, body, { signal: controller.signal }),
    );
    controller.abort();
    expect(await result).toMatchObject({ name: "AbortError" });
  });
});
