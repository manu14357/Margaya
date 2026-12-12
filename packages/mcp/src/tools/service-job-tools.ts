import { z } from "zod";

// Service job tools (Service app): read only. This file is kept
// byte-identical in apps/api/src/mcp/service-job-tools.ts (the HTTP MCP
// server) and packages/mcp/src/tools/service-job-tools.ts (the stdio
// package); it depends on zod only.
//
// Every answer is built from the named fields below, so a new field of the
// API stays out until it is added here. No price, cost or contact detail is
// answered, and no tool moves a job or answers an estimate: people do that
// in the app.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type JobToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type ServiceJobToolAdapters<Result> = {
  register: JobToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);

const NAMED = ["id", "name"] as const;
const JOB_FIELDS = [
  "id",
  "number",
  "title",
  "status",
  "holdReason",
  "coverage",
  "workSite",
  "estimateStatus",
  "customerReference",
  "priority",
  "dueDate",
  "overdue",
  "taskId",
  "createdAt",
] as const;
const DETAIL_FIELDS = [
  "billing",
  "problem",
  "findings",
  "resolution",
  "customerMessage",
  "signedByName",
  "invoiced",
  "startedAt",
  "completedAt",
  "cancelledAt",
] as const;
const LINE_FIELDS = ["kind", "description", "quantity"] as const;

function pick(value: unknown, fields: readonly string[]): Json {
  const source = (value ?? {}) as Json;
  return Object.fromEntries(
    fields
      .filter((field) => source[field] !== undefined)
      .map((field) => [field, source[field]]),
  );
}

const list = (value: unknown) => (Array.isArray(value) ? value : []);

const visitOf = (value: unknown) => ({
  ...pick(value, ["day", "hours"]),
  user: pick((value as Json).user, NAMED),
});

const jobOf = (value: unknown) => {
  const job = (value ?? {}) as Json;
  return {
    ...pick(job, JOB_FIELDS),
    customer: pick(job.customer, ["id", "number", "name"]),
    unit: job.unit ? pick(job.unit, ["id", "name", "serialNumber"]) : null,
    project: pick(job.project, NAMED),
    assignees: list(job.assignees).map((person) => pick(person, NAMED)),
    nextVisit: job.nextVisit ? visitOf(job.nextVisit) : null,
  };
};

const lineOf = (value: unknown) => {
  const line = (value ?? {}) as Json;
  return {
    ...pick(line, LINE_FIELDS),
    item: line.item
      ? pick(line.item, ["id", "number", "revision", "name", "unit"])
      : null,
  };
};

const detailOf = (value: unknown) => {
  const job = (value ?? {}) as Json;
  const estimate = (job.estimate ?? {}) as Json;
  return {
    ...jobOf(job),
    ...pick(job, DETAIL_FIELDS),
    task: pick(job.task, ["id", "key", "status"]),
    estimate: {
      ...pick(estimate, ["status", "sentAt", "answeredAt"]),
      lines: list(estimate.lines).map(lineOf),
    },
    used: list(job.used).map(lineOf),
    workedSeconds: pick(job.time, ["seconds"]).seconds ?? 0,
    visits: list(job.visits).map(visitOf),
  };
};

const path = (workspaceId: string, rest: string) =>
  `/api/service/${encodeURIComponent(workspaceId)}/${rest}`;

export function registerServiceJobTools<Result>({
  register,
  client,
  run,
}: ServiceJobToolAdapters<Result>) {
  register(
    "search_service_jobs",
    {
      description:
        "Find service jobs: number, title, status, customer, unit, coverage, due date, who is on them and who goes there next. status takes open, in_progress, on_hold, completed and cancelled, plus active (not finished yet) and overdue, separated by commas. Returns up to limit jobs from offset, and total. Prices and costs are never included. Needs service_job:read; the Service app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe("Number, title, customer, unit or customer reference."),
        status: z.string().trim().max(200).optional(),
        customerId: id.optional(),
        unitId: id.optional(),
        projectId: id.optional(),
        personId: id
          .optional()
          .describe('A member\'s id, or "me" for your own jobs.'),
        limit: z.number().int().min(1).max(50).default(25),
        offset: z.number().int().min(0).max(100_000).default(0),
      }),
    },
    ({ workspaceId, ...filter }) =>
      run(async () => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(filter)) {
          if (value !== undefined) params.set(key, String(value));
        }
        const result = (await client.json(
          path(workspaceId, `jobs?${params}`),
        )) as Json;
        return { jobs: list(result.jobs).map(jobOf), total: result.total };
      }),
  );

  register(
    "get_service_job",
    {
      description:
        "One service job: the customer and unit, the problem, findings and resolution, the estimate's lines and whether it was approved, the parts used, the time worked in seconds, the planned visits and its task. Prices and costs are never included. Needs service_job:read; the Service app must be on.",
      inputSchema: z.object({ workspaceId: id, jobId: id }),
    },
    ({ workspaceId, jobId }) =>
      run(async () =>
        detailOf(
          await client.json(
            path(workspaceId, `jobs/${encodeURIComponent(jobId)}`),
          ),
        ),
      ),
  );
}
