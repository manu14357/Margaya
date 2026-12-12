import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { hidingStock } from "../inventory/hidden-stock";
import { apiRouter, type BaseVariables } from "../openapi";
import { userLocale } from "../pdf/service";
import { pdfLocale } from "../pdf/text";
import { requestHiddenProjectIds } from "../project/visibility";
import { loadWorkspaceTask } from "../record-link/service";
import { maySeeSalesPrices } from "../sales/platform";
import { allowedOrigins } from "../scan/resolve";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { trashTask } from "../trash/task-trash";
import { withSafePosting } from "../utils/posting";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  projectsCappedAgainst,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { jobCosts } from "./costs";
import {
  changeVisit,
  dispatchBoard,
  jobOfVisit,
  planVisit,
  removeVisit,
} from "./dispatch";
import "./document-source";
import { recordAnswer, reviseEstimate } from "./estimate";
import { estimateEmailDraft, sendEstimateByEmail } from "./estimate-email";
import { renderEstimatePdf } from "./estimate-pdf";
import { floorFind, floorParts } from "./floor";
import { invoiceJob } from "./invoice";
import {
  cancelJob,
  completeJob,
  deleteJob,
  moveJob,
  reopenJob,
  updateJob,
  writeWork,
} from "./lifecycle";
import { saveEstimateLines } from "./lines";
import {
  type JobReader,
  type JobSort,
  jobDetail,
  jobOfTask,
  listJobs,
  reportedUnitOfTask,
} from "./queries";
import "./records";
import {
  addPartRoute,
  answerEstimateRoute,
  boardRoute,
  cancelRoute,
  completeRoute,
  costsRoute,
  createJobRoute,
  deleteRoute,
  estimateEmailRoute,
  estimatePdfRoute,
  estimateRoute,
  findRoute,
  getRoute,
  holdRoute,
  invoiceRoute,
  listRoute,
  partsRoute,
  planVisitRoute,
  removeVisitRoute,
  reopenRoute,
  resumeRoute,
  returnPartRoute,
  reviseEstimateRoute,
  sendEstimateRoute,
  startRoute,
  startTimerRoute,
  stopTimerRoute,
  taskJobRoute,
  updatePartRoute,
  updateRoute,
  updateVisitRoute,
  workRoute,
} from "./routes";
import {
  createServiceJob,
  loadServiceJob,
  newJobProject,
  prepareJobTask,
  SERVICE_JOB_NOT_FOUND,
} from "./service";
import "./share";
import "./subscribers";
import { addUsed, takeBackUsed, updateUsed } from "./used";
import { startJobTimer, stopJobTimer } from "./work";

// Mounted at /service. Paths: /{workspaceId}/jobs…, /{workspaceId}/tasks…,
// /{workspaceId}/dispatch…, /{workspaceId}/floor…. What each route
// (routes.ts) does.

type Variables = BaseVariables & { workspaceId: string };

/** Hidden here also: projects whose role for the caller reads no jobs. */
async function reader(c: Context): Promise<JobReader> {
  const [hidden, capped] = await Promise.all([
    requestHiddenProjectIds(c),
    projectsCappedAgainst(c, { service_job: ["read"] }),
  ]);
  return {
    workspaceId: c.get("workspaceId"),
    hiddenProjectIds: [...hidden, ...capped],
  };
}

async function detailOf(c: Context, jobId: string) {
  const [who, can] = await Promise.all([
    reader(c),
    workspacePermissionChecker(c),
  ]);
  return jobDetail({ ...who, userId: c.get("userId"), can }, jobId);
}

const callOf = (c: Context, jobId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  jobId,
});

const inProject = (
  c: Context,
  projectId: string,
  permissions: { service_job: string[]; task: string[] },
  forbidden: string,
) =>
  assertProjectPermission(c, projectId, permissions, {
    notFound: "Project not found",
    forbidden,
  });

/** Naming a price needs the right to see one. */
async function assertMayPrice(c: Context, names: boolean) {
  if (names && !(await maySeeSalesPrices(c))) {
    throw new HTTPException(403, {
      message: "Your role can't see or set prices",
    });
  }
}

async function localeOf(c: Context, asked: string | undefined) {
  return asked ? pdfLocale(asked) : userLocale(c.get("userId"));
}

/** 404 for a job the caller can't see, 403 for one they can't plan. */
async function assertMayDispatch(c: Context, jobId: string) {
  const job = await loadServiceJob(db, c.get("workspaceId"), jobId);
  await assertProjectPermission(
    c,
    job.projectId,
    { service_job: ["dispatch"] },
    {
      notFound: SERVICE_JOB_NOT_FOUND,
      forbidden: "Your role can't plan visits in this project",
    },
  );
}

async function visitCall(c: Context, visitId: string) {
  const call = callOf(c, await jobOfVisit(c.get("workspaceId"), visitId));
  await assertMayDispatch(c, call.jobId);
  return { ...call, visitId };
}

const pdfAnswer = (file: { bytes: Buffer; fileName: string }) =>
  new Response(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "no-store",
    },
  });

/** Where a new job's task goes, checked; its card is prepared first. */
async function cardFor(
  c: Context,
  input: { taskId?: string; projectId?: string; assigneeIds?: string[] },
) {
  const workspaceId: string = c.get("workspaceId");
  if (input.taskId) {
    const task = await loadWorkspaceTask(db, workspaceId, input.taskId);
    if (!task) throw new HTTPException(404, { message: "Task not found" });
    await inProject(
      c,
      task.projectId,
      { service_job: ["create"], task: ["update"] },
      "Your role can't change tasks in this project",
    );
    return {};
  }
  const projectId = await newJobProject(db, workspaceId, input.projectId);
  await inProject(
    c,
    projectId,
    { service_job: ["create"], task: ["create"] },
    "Your role can't create tasks in this project",
  );
  return {
    projectId,
    prepared: await prepareJobTask(db, {
      projectId,
      userId: c.get("userId"),
      assigneeIds: input.assigneeIds,
    }),
  };
}

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { sort, limit, offset, personId, ...filter } = c.req.valid("query");
    return c.json(
      await listJobs(
        await reader(c),
        {
          ...filter,
          personId: personId === "me" ? c.get("userId") : personId,
        },
        {
          sort: sort.replace("-", "") as JobSort,
          desc: sort.startsWith("-"),
          limit,
          offset,
        },
      ),
      200,
    );
  })
  .openapi(createJobRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { idempotencyKey, problem, ...body } = c.req.valid("json");
    const userId = c.get("userId");
    const card = await cardFor(c, body);
    const { result } = await withSafePosting(
      {
        workspaceId,
        userId,
        scope: "service.job_create",
        recordType: SERVICE_JOB_RECORD_TYPE,
        // There is no job to lock yet; the key makes a retry safe.
        recordId: "new",
        idempotencyKey,
        lock: async () => true,
      },
      (_, context) =>
        createServiceJob(context, {
          ...body,
          ...card,
          description: problem,
          workspaceId,
          userId,
        }),
    );
    return c.json(result, 200);
  })
  .openapi(taskJobRoute, async (c) => {
    const { workspaceId, taskId } = c.req.valid("param");
    const job = await jobOfTask(await reader(c), taskId);
    return c.json(
      {
        job,
        reportedUnit: job
          ? null
          : await reportedUnitOfTask(workspaceId, taskId),
      },
      200,
    );
  })
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.req.valid("param").jobId), 200),
  )
  .openapi(costsRoute, async (c) => {
    const { workspaceId, jobId } = c.req.valid("param");
    return c.json(
      await jobCosts(await loadServiceJob(db, workspaceId, jobId)),
      200,
    );
  })
  .openapi(updateRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const patch = c.req.valid("json");
    await assertMayPrice(
      c,
      patch.billRate !== undefined || patch.fixedPrice !== undefined,
    );
    await updateJob({ ...callOf(c, jobId), patch });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const { task } = c.req.valid("query");
    const call = callOf(c, jobId);
    if (task === "trash") {
      const job = await loadServiceJob(db, call.workspaceId, jobId);
      await inProject(
        c,
        job.projectId,
        { service_job: ["delete"], task: ["delete"] },
        "Your role can't delete tasks in this project",
      );
    }
    const { taskId } = await deleteJob(call);
    if (task === "trash") await trashTask(taskId, call.userId);
    return c.body(null, 204);
  })
  .openapi(startRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await moveJob({
      ...callOf(c, jobId),
      ...c.req.valid("json"),
      action: "start",
    });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(holdRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await moveJob({
      ...callOf(c, jobId),
      ...c.req.valid("json"),
      action: "hold",
    });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(resumeRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await moveJob({
      ...callOf(c, jobId),
      ...c.req.valid("json"),
      action: "resume",
    });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await reopenJob({ ...callOf(c, jobId), ...c.req.valid("json") });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(completeRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await completeJob({ ...callOf(c, jobId), ...c.req.valid("json") });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await cancelJob({ ...callOf(c, jobId), ...c.req.valid("json") });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(workRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await writeWork({ ...callOf(c, jobId), ...c.req.valid("json") });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(estimateRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await saveEstimateLines({ ...callOf(c, jobId), ...c.req.valid("json") });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(estimatePdfRoute, async (c) => {
    const { workspaceId, jobId } = c.req.valid("param");
    const { locale, paper } = c.req.valid("query");
    return pdfAnswer(
      await renderEstimatePdf({
        job: await loadServiceJob(db, workspaceId, jobId),
        locale: await localeOf(c, locale),
        paper,
      }),
    );
  })
  .openapi(estimateEmailRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const locale = await localeOf(c, c.req.valid("query").locale);
    return c.json(
      await estimateEmailDraft({ ...callOf(c, jobId), locale }),
      200,
    );
  })
  .openapi(sendEstimateRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const body = c.req.valid("json");
    const sent = await sendEstimateByEmail({
      ...callOf(c, jobId),
      ...body,
      locale: await localeOf(c, body.locale),
    });
    c.header("Cache-Control", "no-store");
    return c.json(sent, 200);
  })
  .openapi(answerEstimateRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await recordAnswer({ ...callOf(c, jobId), ...c.req.valid("json") });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(reviseEstimateRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await reviseEstimate({ ...callOf(c, jobId), ...c.req.valid("json") });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(addPartRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertMayPrice(c, body.unitPrice !== undefined);
    await hidingStock(c, () => addUsed({ ...callOf(c, jobId), ...body }));
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(updatePartRoute, async (c) => {
    const { jobId, lineId } = c.req.valid("param");
    await updateUsed({ ...callOf(c, jobId), ...c.req.valid("json"), lineId });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(returnPartRoute, async (c) => {
    const { jobId, lineId } = c.req.valid("param");
    await hidingStock(c, () =>
      takeBackUsed({ ...callOf(c, jobId), ...c.req.valid("json"), lineId }),
    );
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(startTimerRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await startJobTimer({
      ...callOf(c, jobId),
      stopWithinProjects: c.get("apiKey")?.projectIds,
    });
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(stopTimerRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    await stopJobTimer(callOf(c, jobId));
    return c.json(await detailOf(c, jobId), 200);
  })
  .openapi(invoiceRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const body = c.req.valid("json");
    const invoice = await invoiceJob({
      ...callOf(c, jobId),
      ...body,
      locale: await localeOf(c, body.locale),
    });
    return c.json(invoice, 200);
  })
  .openapi(boardRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { from, days } = c.req.valid("query");
    return c.json(
      await dispatchBoard(await reader(c), {
        from: from ?? (await workspaceToday(workspaceId)),
        days,
      }),
      200,
    );
  })
  .openapi(planVisitRoute, async (c) => {
    const { jobId, userId: personId, ...body } = c.req.valid("json");
    await assertMayDispatch(c, jobId);
    return c.json(
      await planVisit({ ...callOf(c, jobId), ...body, personId }),
      200,
    );
  })
  .openapi(updateVisitRoute, async (c) => {
    const { userId: personId, ...body } = c.req.valid("json");
    const call = await visitCall(c, c.req.valid("param").visitId);
    return c.json(await changeVisit({ ...call, ...body, personId }), 200);
  })
  .openapi(removeVisitRoute, async (c) => {
    const call = await visitCall(c, c.req.valid("param").visitId);
    return c.json(await removeVisit(call), 200);
  })
  .openapi(findRoute, async (c) => {
    const { q } = c.req.valid("query");
    return c.json(
      await floorFind(
        {
          ...(await reader(c)),
          jobsOnly: Boolean(c.get("apiKey")?.projectIds?.length),
          origins: allowedOrigins(c.req.header("origin")),
        },
        q,
      ),
      200,
    );
  })
  .openapi(partsRoute, async (c) => {
    const { q } = c.req.valid("query");
    return c.json(
      await floorParts(
        {
          ...(await reader(c)),
          origins: allowedOrigins(c.req.header("origin")),
        },
        q,
      ),
      200,
    );
  });

export default router;
