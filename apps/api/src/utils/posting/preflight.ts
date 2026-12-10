import { HTTPException } from "hono/http-exception";
import { z } from "../../openapi";

// Warn and acknowledge: one contract for every check that can stop or
// question a write (over-receipt, negative stock, a closed period, ...).
//
// - A check returns problems as data. Each has a stable code, a severity
//   and a message. `block` is the default for anything that would break a
//   rule; `warn` only where a workspace setting allows it.
// - Nothing is written while a problem is unanswered. Blocks answer 422 and
//   can never be acknowledged. Warnings answer 409 until the request's
//   `acknowledgedWarnings` names every warning code.
// - The server re-runs the checks on the retry, so a stale acknowledgement
//   passes nothing new: a warning that appeared since needs its own code.
// - The caller records each acknowledgement in the record's history
//   (recordEvent action "warnings_acknowledged") with the codes and values.
// - Web, floor screens, API keys, MCP and agents share the contract; MCP
//   tools return the problems and need a second call to acknowledge.

export const PREFLIGHT_WARNINGS_CODE = "PREFLIGHT_WARNINGS";
export const PREFLIGHT_BLOCKED_CODE = "PREFLIGHT_BLOCKED";

export type ProblemSeverity = "warn" | "block";

export type PostingProblem = {
  /** Stable, machine-readable: "over_receipt", "negative_stock". */
  code: string;
  severity: ProblemSeverity;
  /** Plain English for API callers; the web shows its own copy by code. */
  message: string;
  /** Values the message talks about, for the web's translated copy. */
  values?: Record<string, string | number | boolean | null>;
  /** The record or line the problem is about. */
  target?: { type: string; id: string } | null;
};

const PROBLEM_CODE = /^[a-z][a-z0-9_.]{0,63}$/;

export const postingProblemSchema = z
  .object({
    code: z.string(),
    severity: z.enum(["warn", "block"]),
    message: z.string(),
    values: z
      .record(
        z.string(),
        z.union([z.string(), z.number(), z.boolean(), z.null()]),
      )
      .optional(),
    target: z
      .object({ type: z.string(), id: z.string() })
      .nullable()
      .optional(),
  })
  .openapi("PostingProblem");

export const preflightResultSchema = z
  .object({
    code: z.enum([PREFLIGHT_WARNINGS_CODE, PREFLIGHT_BLOCKED_CODE]).optional(),
    problems: z.array(postingProblemSchema),
  })
  .openapi("PreflightResult");

/**
 * The body field a posting route adds to its request schema:
 * `{ ...fields, acknowledgedWarnings: acknowledgedWarningsField }`.
 */
export const acknowledgedWarningsField = z
  .array(z.string().regex(PROBLEM_CODE))
  .max(50)
  .optional()
  .openapi({
    description:
      "Warning codes the caller has seen and accepts. A retry after a 409 sends every warning code from it; block codes are never accepted.",
  });

/** OpenAPI responses for routes that run checks, to spread into `responses`. */
export const preflightResponses = {
  409: {
    description:
      "Warnings to acknowledge: resend with every code in acknowledgedWarnings",
    content: { "application/json": { schema: preflightResultSchema } },
  },
  422: {
    description: "A rule blocks the write; nothing was written",
    content: { "application/json": { schema: preflightResultSchema } },
  },
} as const;

export type PreflightOutcome = {
  /** Warnings the request acknowledged; record them in history. */
  acknowledged: PostingProblem[];
};

function problemResponse(
  status: 409 | 422,
  code: string,
  problems: PostingProblem[],
): HTTPException {
  const message = problems.map((problem) => problem.message).join(" ");
  return new HTTPException(status, {
    message,
    res: new Response(JSON.stringify({ code, problems }), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  });
}

/** Problems sorted blocks first, then by code, without duplicates. */
export function normalizeProblems(problems: readonly PostingProblem[]) {
  const seen = new Set<string>();
  const unique: PostingProblem[] = [];
  for (const problem of problems) {
    const key = `${problem.severity}:${problem.code}:${problem.target?.type ?? ""}:${problem.target?.id ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(problem);
  }
  return unique.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "block" ? -1 : 1) ||
      a.code.localeCompare(b.code),
  );
}

/**
 * Decides whether a write may go ahead. Throws 422 with every problem when
 * any blocks, 409 with every problem when a warning is not acknowledged, and
 * otherwise returns the acknowledged warnings.
 */
export function assertPreflight(
  problems: readonly PostingProblem[],
  acknowledgedWarnings: readonly string[] = [],
): PreflightOutcome {
  const all = normalizeProblems(problems);
  if (all.some((problem) => problem.severity === "block")) {
    throw problemResponse(422, PREFLIGHT_BLOCKED_CODE, all);
  }
  const accepted = new Set(acknowledgedWarnings);
  if (all.some((problem) => !accepted.has(problem.code))) {
    throw problemResponse(409, PREFLIGHT_WARNINGS_CODE, all);
  }
  return { acknowledged: all };
}

/**
 * The history entry for an acknowledgement: which codes, and the values the
 * person saw. Pass to recordEvent as `changes`.
 */
export function acknowledgementChanges(
  acknowledged: readonly PostingProblem[],
) {
  return {
    warnings: acknowledged.map((problem) => ({
      code: problem.code,
      values: problem.values ?? {},
      target: problem.target ?? null,
    })),
  };
}

/** `POST .../check` answers: the same checks, nothing written. */
export function preflightResult(problems: readonly PostingProblem[]) {
  return { problems: normalizeProblems(problems) };
}
