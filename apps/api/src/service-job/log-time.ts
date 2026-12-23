import { HTTPException } from "hono/http-exception";
import db from "../database";
import { idempotent } from "../idempotency/middleware";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { assertProjectFeatureEnabled } from "../project/features";
import { requireServiceApp } from "../service/platform";
import createTimeEntry from "../time-entry/controllers/create-time-entry";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { serviceJobAccess } from "./access";
import { assertOpen, type JobCall } from "./action";
import { loadServiceJob } from "./service";

// Time a technician logs on a job after the fact: how long, ending when.
// The phone queues it while offline and sends it later with an
// Idempotency-Key, so a replay never logs it twice.

const MAX_MINUTES = 24 * 60;

export async function logJobTime(
  call: JobCall & { minutes: number; endedAt?: Date; note?: string | null },
): Promise<{ seconds: number }> {
  const job = await loadServiceJob(db, call.workspaceId, call.jobId);
  assertOpen(job, "log_time");
  await assertProjectFeatureEnabled(job.projectId, "timeTracking");
  const endTime = call.endedAt ?? new Date();
  if (endTime.getTime() > Date.now() + 5 * 60 * 1000) {
    throw new HTTPException(400, { message: "endedAt: not in the future" });
  }
  const startTime = new Date(endTime.getTime() - call.minutes * 60 * 1000);
  await createTimeEntry({
    taskId: job.taskId,
    userId: call.userId,
    description: call.note?.trim() || undefined,
    startTime,
    endTime,
    billable: job.coverage === "billable",
  });
  return { seconds: call.minutes * 60 };
}

const jobParam = z.object({ workspaceId: z.string(), jobId: z.string() });
const logTimeBody = z
  .object({
    minutes: z.number().int().min(1).max(MAX_MINUTES),
    endedAt: z.iso.datetime({ offset: true }).optional().openapi({
      description: "When the work ended. Left out: now.",
    }),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .openapi("LogServiceJobTimeRequest");

const logTimeRoute = createRoute({
  method: "post",
  operationId: "logServiceJobTime",
  path: "/{workspaceId}/jobs/{jobId}/time",
  tags: ["Service"],
  summary: "Log time on a service job",
  description:
    "How long you worked on it, ending now or when you say; it goes on the job's task as your time. Honours Idempotency-Key, for changes made offline. Needs service_job:update and task:update, and time tracking on in the job's project.",
  middleware: [
    serviceJobAccess(),
    // Task:update as for any other time entry.
    requireWorkspacePermission({ service_job: ["update"], task: ["update"] }),
    requireServiceApp(),
    idempotent(),
  ],
  request: {
    params: jobParam,
    body: {
      required: true,
      content: { "application/json": { schema: logTimeBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The time logged",
      z.object({ seconds: z.number().int() }).openapi("LoggedServiceJobTime"),
    ),
    400: errorResponse("An invalid field"),
    403: errorResponse(
      "Missing service_job:update or task:update, time tracking off, or the app is off",
    ),
    404: errorResponse(
      "Unknown service job, or one in a project you can't see",
    ),
    409: errorResponse(
      "The job is finished or cancelled, or the week is locked",
    ),
  },
});

export const serviceJobTime = apiRouter<
  BaseVariables & { workspaceId: string }
>().openapi(logTimeRoute, async (c) => {
  const { jobId } = c.req.valid("param");
  const body = c.req.valid("json");
  const logged = await logJobTime({
    workspaceId: c.get("workspaceId"),
    userId: c.get("userId"),
    jobId,
    minutes: body.minutes,
    endedAt: body.endedAt ? new Date(body.endedAt) : undefined,
    note: body.note,
  });
  return c.json(logged, 200);
});
