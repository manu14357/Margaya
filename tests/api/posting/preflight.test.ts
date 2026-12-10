import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import {
  acknowledgementChanges,
  assertPreflight,
  normalizeProblems,
  type PostingProblem,
  PREFLIGHT_BLOCKED_CODE,
  PREFLIGHT_WARNINGS_CODE,
} from "../../../apps/api/src/utils/posting/preflight";

const warn = (code: string): PostingProblem => ({
  code,
  severity: "warn",
  message: `${code} warning`,
});
const block = (code: string): PostingProblem => ({
  code,
  severity: "block",
  message: `${code} block`,
});

async function thrown(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(HTTPException);
    const response = (error as HTTPException).getResponse();
    return { status: response.status, body: await response.json() };
  }
  throw new Error("expected a throw");
}

describe("warn and acknowledge", () => {
  it("passes with no problems", () => {
    expect(assertPreflight([])).toEqual({ acknowledged: [] });
  });

  it("answers 409 with every problem when a warning is not acknowledged", async () => {
    const answer = await thrown(() =>
      assertPreflight([warn("LATE"), warn("OVER_LIMIT")], ["LATE"]),
    );
    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe(PREFLIGHT_WARNINGS_CODE);
    expect(answer.body.problems).toHaveLength(2);
  });

  it("goes ahead once every warning is acknowledged", () => {
    const outcome = assertPreflight(
      [warn("LATE"), warn("OVER_LIMIT")],
      ["OVER_LIMIT", "LATE"],
    );
    expect(outcome.acknowledged.map((problem) => problem.code)).toEqual([
      "LATE",
      "OVER_LIMIT",
    ]);
  });

  it("answers 422 when anything blocks, even with warnings acknowledged", async () => {
    const answer = await thrown(() =>
      assertPreflight([warn("LATE"), block("NO_STOCK")], ["LATE", "NO_STOCK"]),
    );
    expect(answer.status).toBe(422);
    expect(answer.body.code).toBe(PREFLIGHT_BLOCKED_CODE);
    expect(answer.body.problems[0].code).toBe("NO_STOCK");
  });

  it("sorts blocks first and drops duplicates", () => {
    expect(
      normalizeProblems([warn("B"), block("Z"), warn("A"), warn("B")]).map(
        (problem) => problem.code,
      ),
    ).toEqual(["Z", "A", "B"]);
  });

  it("records what the person acknowledged", () => {
    expect(
      acknowledgementChanges([{ ...warn("LATE"), values: { days: 3 } }]),
    ).toEqual({
      warnings: [{ code: "LATE", values: { days: 3 }, target: null }],
    });
  });
});
