import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http-error";
import { readPreflight, readStatusConflict, warningCodes } from "./preflight";

const problem = (code: string, severity: "warn" | "block") => ({
  code,
  severity,
  message: code,
});

describe("preflight answers", () => {
  it("reads warnings from a 409", () => {
    const error = new HttpError(
      409,
      JSON.stringify({
        code: "PREFLIGHT_WARNINGS",
        problems: [problem("LATE", "warn"), problem("LATE", "warn")],
      }),
    );
    const answer = readPreflight(error);
    expect(answer?.kind).toBe("warnings");
    expect(warningCodes(answer?.problems ?? [])).toEqual(["LATE"]);
  });

  it("reads a block from a 422", () => {
    const error = new HttpError(
      422,
      JSON.stringify({
        code: "PREFLIGHT_BLOCKED",
        problems: [problem("NO_STOCK", "block"), problem("LATE", "warn")],
      }),
    );
    expect(readPreflight(error)?.kind).toBe("blocked");
  });

  it("ignores other errors", () => {
    expect(readPreflight(new HttpError(409, "plain text"))).toBeNull();
    expect(readPreflight(new HttpError(500, "{}"))).toBeNull();
    expect(readPreflight(new Error("x"))).toBeNull();
  });

  it("reads a refused status move", () => {
    const error = new HttpError(
      409,
      JSON.stringify({
        code: "STATUS_CONFLICT",
        status: "done",
        allowedActions: ["reopen", 3],
      }),
    );
    expect(readStatusConflict(error)).toEqual({
      status: "done",
      allowedActions: ["reopen"],
    });
  });
});
