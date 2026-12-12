import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import { InvalidStorageKeyError } from "../../../apps/api/src/storage/local";
import {
  isMissingObject,
  STORAGE_RETRY_SECONDS,
  storageReadError,
} from "../../../apps/api/src/storage/read-errors";

// P5-14: a file that is gone answers 404; storage that is down answers 503
// with Retry-After, never "not found".

const s3Missing = Object.assign(
  new Error("The specified key does not exist."),
  {
    name: "NoSuchKey",
    $metadata: { httpStatusCode: 404 },
  },
);
const localMissing = Object.assign(new Error("ENOENT: no such file"), {
  code: "ENOENT",
});

describe("reading a stored file fails", () => {
  it("tells a missing object from storage that is down", () => {
    expect(isMissingObject(s3Missing)).toBe(true);
    expect(isMissingObject(localMissing)).toBe(true);
    expect(isMissingObject(new InvalidStorageKeyError("bad"))).toBe(true);
    expect(isMissingObject(new Error("Storage object is missing."))).toBe(true);
    for (const down of [
      Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:9000"), {
        code: "ECONNREFUSED",
      }),
      Object.assign(new Error("Slow down"), {
        name: "SlowDown",
        $metadata: { httpStatusCode: 503 },
      }),
      Object.assign(new Error("Access denied"), {
        name: "AccessDenied",
        $metadata: { httpStatusCode: 403 },
      }),
      Object.assign(new Error("EACCES"), { code: "EACCES" }),
      new Error("timeout"),
      null,
      "text",
    ]) {
      expect(isMissingObject(down)).toBe(false);
    }
  });

  it("answers 404 for a missing one and 503 with Retry-After otherwise", async () => {
    const gone = storageReadError(s3Missing, "File object not found");
    expect(gone.status).toBe(404);
    expect(gone.message).toBe("File object not found");

    const down = storageReadError(
      Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:9000"), {
        code: "ECONNREFUSED",
      }),
      "File object not found",
    );
    expect(down.status).toBe(503);
    const res = down.getResponse();
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe(String(STORAGE_RETRY_SECONDS));
    const text = await res.text();
    expect(text).toContain("try again");
    // The provider's words (hosts, keys) never reach the client.
    expect(text).not.toContain("10.0.0.5");
  });

  it("passes an answer already made on", () => {
    const made = new HTTPException(404, { message: "Asset not found" });
    expect(storageReadError(made, "other")).toBe(made);
  });
});
