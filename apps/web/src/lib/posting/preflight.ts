import { HttpError } from "@/lib/http-error";

// The web side of warn and acknowledge (apps/api/src/utils/posting): a
// posting route answers 409 with warnings to acknowledge or 422 with
// problems that block it, both as JSON { code, problems }. The caller shows
// <PreflightDialog> and, for warnings, sends the same request again with
// `acknowledgedWarnings` holding every warning code.

export const PREFLIGHT_WARNINGS_CODE = "PREFLIGHT_WARNINGS";
export const PREFLIGHT_BLOCKED_CODE = "PREFLIGHT_BLOCKED";
export const STATUS_CONFLICT_CODE = "STATUS_CONFLICT";

export type PostingProblem = {
  code: string;
  severity: "warn" | "block";
  message: string;
  values?: Record<string, string | number | boolean | null>;
  target?: { type: string; id: string } | null;
};

export type Preflight = {
  /** "blocked" when any problem blocks; nothing can be acknowledged then. */
  kind: "warnings" | "blocked";
  problems: PostingProblem[];
};

function jsonBody(error: unknown): Record<string, unknown> | null {
  if (!(error instanceof HttpError)) return null;
  try {
    const body: unknown = JSON.parse(error.message);
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isProblem(value: unknown): value is PostingProblem {
  if (!value || typeof value !== "object") return false;
  const problem = value as Record<string, unknown>;
  return (
    typeof problem.code === "string" &&
    (problem.severity === "warn" || problem.severity === "block") &&
    typeof problem.message === "string"
  );
}

/** The problems a posting answered with, or null for any other error. */
export function readPreflight(error: unknown): Preflight | null {
  if (!(error instanceof HttpError)) return null;
  if (error.status !== 409 && error.status !== 422) return null;
  const body = jsonBody(error);
  if (
    !body ||
    (body.code !== PREFLIGHT_WARNINGS_CODE &&
      body.code !== PREFLIGHT_BLOCKED_CODE) ||
    !Array.isArray(body.problems)
  ) {
    return null;
  }
  const problems = body.problems.filter(isProblem);
  return {
    kind: problems.some((problem) => problem.severity === "block")
      ? "blocked"
      : "warnings",
    problems,
  };
}

/** The codes to send back as `acknowledgedWarnings`. */
export function warningCodes(problems: readonly PostingProblem[]): string[] {
  return [
    ...new Set(
      problems
        .filter((problem) => problem.severity === "warn")
        .map((problem) => problem.code),
    ),
  ];
}

/** A refused status move (409 STATUS_CONFLICT), or null. */
export function readStatusConflict(
  error: unknown,
): { status: string; allowedActions: string[] } | null {
  if (!(error instanceof HttpError) || error.status !== 409) return null;
  const body = jsonBody(error);
  if (!body || body.code !== STATUS_CONFLICT_CODE) return null;
  return {
    status: typeof body.status === "string" ? body.status : "",
    allowedActions: Array.isArray(body.allowedActions)
      ? body.allowedActions.filter(
          (action): action is string => typeof action === "string",
        )
      : [],
  };
}
