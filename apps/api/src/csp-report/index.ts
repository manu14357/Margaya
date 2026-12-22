import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
} from "../openapi";
import { clientIp } from "../public-board/limits";
import { createRateLimiter } from "../utils/rate-limit";

// Where browsers send Content-Security-Policy violation reports, so an
// operator sees a blocked script or frame in the API log instead of a page
// that silently fails. Signed out, like every report a browser sends.
//
// A report is untrusted input from anyone. It is size-capped, rate-limited
// per address, and logged as one short line of fixed fields: the directive,
// the blocked resource's origin (or its kind, like "inline") and the page's
// path. Query strings, fragments and code samples never reach the log: a URL
// can carry a token, a sample can carry page text.

/** Larger bodies are not read; a real report is well under 2 KB. */
export const MAX_REPORT_BYTES = 16 * 1024;
const MAX_REPORTS_PER_BODY = 20;
const MAX_FIELD = 120;

const limiter = createRateLimiter({
  name: "csp-report",
  windowSeconds: 60,
  max: 30,
  store: "memory",
});

type Report = {
  directive: string;
  blocked: string;
  page: string;
  disposition: string;
};

const text = (value: unknown) =>
  typeof value === "string" ? value.slice(0, 2048) : "";

/** A short, printable word: no line breaks or control characters. */
function clean(value: string): string {
  return value.replace(/[^\x20-\x7e]/g, "").slice(0, MAX_FIELD);
}

/** An origin for a URL, a keyword (inline, eval, data) as it is. */
export function blockedOf(value: string): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.origin
      : url.protocol.replace(/:$/, "");
  } catch {
    return clean(value.split(/[\s?#]/)[0] ?? "");
  }
}

/** The page's path only: never its query or fragment. */
export function pageOf(value: string): string {
  if (!value) return "";
  try {
    return clean(new URL(value).pathname);
  } catch {
    return "";
  }
}

function reportOf(body: Record<string, unknown>): Report | null {
  const directive = clean(
    text(body["effective-directive"] ?? body.effectiveDirective) ||
      text(body["violated-directive"] ?? body.violatedDirective),
  );
  if (!directive) return null;
  return {
    directive,
    blocked: blockedOf(text(body["blocked-uri"] ?? body.blockedURL)),
    page: pageOf(text(body["document-uri"] ?? body.documentURL)),
    disposition: clean(text(body.disposition)) || "enforce",
  };
}

/**
 * The reports in a body: the older report-uri form ({"csp-report": {...}})
 * or the Reporting API's list of {type: "csp-violation", body: {...}}.
 */
export function parseReports(raw: string): Report[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const out: Report[] = [];
  if (Array.isArray(parsed)) {
    for (const entry of parsed.slice(0, MAX_REPORTS_PER_BODY)) {
      const item = entry as { type?: unknown; body?: unknown };
      if (item?.type !== "csp-violation") continue;
      if (!item.body || typeof item.body !== "object") continue;
      const report = reportOf(item.body as Record<string, unknown>);
      if (report) out.push(report);
    }
  } else if (parsed && typeof parsed === "object") {
    const legacy = (parsed as { "csp-report"?: unknown })["csp-report"];
    if (legacy && typeof legacy === "object") {
      const report = reportOf(legacy as Record<string, unknown>);
      if (report) out.push(report);
    }
  }
  return out;
}

async function readBody(c: Context): Promise<string | null> {
  const declared = Number(c.req.header("content-length") ?? "0");
  if (declared > MAX_REPORT_BYTES) return null;
  const raw = await c.req.text();
  return raw.length > MAX_REPORT_BYTES ? null : raw;
}

const reportRoute = createRoute({
  method: "post",
  operationId: "reportCspViolation",
  path: "/csp-report",
  tags: ["Instance"],
  security: [],
  summary: "Receive Content-Security-Policy reports",
  description:
    "Where browsers send policy violation reports (report-uri as application/csp-report, or the Reporting API as application/reports+json). Signed out. Each report is logged as one line with the directive, the blocked resource's origin and the page's path, never a query string or code sample. Bodies over 16 KB are refused and each address may send 30 a minute; reports past that are dropped. Always answers 204 so a browser never retries.",
  // No body schema on purpose: the route reads the raw text itself, size
  // first, so a validator never parses an oversized or malformed report.
  responses: {
    204: { description: "Received (or dropped)" },
    413: errorResponse("The body is over 16 KB"),
  },
});

export const cspReportRoutes = apiRouter<BaseVariables>().openapi(
  reportRoute,
  async (c) => {
    const raw = await readBody(c);
    if (raw === null) return c.body(null, 413);
    const decision = await limiter.consume(clientIp(c));
    if (decision && !decision.allowed) return c.body(null, 204);
    for (const report of parseReports(raw)) {
      console.warn(
        `CSP ${report.disposition}: ${report.directive} blocked ${report.blocked || "(unknown)"} on ${report.page || "(unknown page)"}`,
      );
    }
    return c.body(null, 204);
  },
);

export default cspReportRoutes;
