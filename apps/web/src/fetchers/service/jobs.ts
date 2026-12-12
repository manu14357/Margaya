import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/lots/lots";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Service jobs, their estimate, parts and time, and who goes where. Prices
// are null without sales_price:read. Every route answers 403 APP_DISABLED
// while the Service app is off.

const root = () => client.service[":workspaceId"];
type Root = ReturnType<typeof root>;
type Api = Root["jobs"];
const one = () => root().jobs[":jobId"];
type One = ReturnType<typeof one>;
type Visits = Root["dispatch"]["visits"];
type Line = One["parts"][":lineId"];

export type ServiceJobList = InferResponseType<Api["$get"], 200>;
export type ServiceJobSummary = ServiceJobList["jobs"][number];
export type ServiceJobStatus = ServiceJobSummary["status"];
export type EstimateStatus = ServiceJobSummary["estimateStatus"];
export type ServiceCoverage = ServiceJobSummary["coverage"];
export type ServiceWorkSite = ServiceJobSummary["workSite"];
export type ServicePerson = ServiceJobSummary["assignees"][number];
export type ServiceVisit = NonNullable<ServiceJobSummary["nextVisit"]>;
export type ServiceJob = InferResponseType<One["$get"], 200>;
export type ServiceJobLine = ServiceJob["used"][number];
export type ServiceBilling = ServiceJob["billing"];
export type ServiceJobCosts = InferResponseType<One["costs"]["$get"], 200>;
export type ServiceJobQuery = InferRequestType<Api["$get"]>["query"];
export type CreateJobInput = InferRequestType<Api["$post"]>["json"];
export type CreatedJob = InferResponseType<Api["$post"], 200>;
export type UpdateJobInput = InferRequestType<One["$patch"]>["json"];
export type JobMoveInput = InferRequestType<One["start"]["$post"]>["json"];
export type CompleteJobInput = InferRequestType<
  One["complete"]["$post"]
>["json"];
export type CancelJobInput = InferRequestType<One["cancel"]["$post"]>["json"];
export type JobWorkInput = InferRequestType<One["work"]["$put"]>["json"];
export type EstimateInput = InferRequestType<One["estimate"]["$put"]>["json"];
export type EstimateDraft = InferResponseType<
  One["estimate"]["email"]["$get"],
  200
>;
export type SendEstimateInput = InferRequestType<
  One["estimate"]["send"]["$post"]
>["json"];
export type SentEstimate = InferResponseType<
  One["estimate"]["send"]["$post"],
  200
>;
export type AnswerEstimateInput = InferRequestType<
  One["estimate"]["answer"]["$post"]
>["json"];
export type AddPartInput = InferRequestType<One["parts"]["$post"]>["json"];
export type UpdatePartInput = InferRequestType<Line["$patch"]>["json"];
export type ReturnPartInput = InferRequestType<Line["return"]["$post"]>["json"];
export type InvoiceJobInput = InferRequestType<One["invoice"]["$post"]>["json"];
export type JobInvoice = InferResponseType<One["invoice"]["$post"], 200>;
export type DispatchBoard = InferResponseType<Root["dispatch"]["$get"], 200>;
export type PlanVisitInput = InferRequestType<Visits["$post"]>["json"];
export type UpdateVisitInput = InferRequestType<
  Visits[":visitId"]["$patch"]
>["json"];
export type PlannedVisit = InferResponseType<Visits["$post"], 200>;
export type ServiceFloorFind = InferResponseType<
  Root["floor"]["find"]["$get"],
  200
>;
export type ServiceFloorPart = InferResponseType<
  Root["floor"]["parts"]["$get"],
  200
>["items"][number];
export type ServiceSettings = InferResponseType<Root["settings"]["$get"], 200>;
export type ServiceSettingsPatch = InferRequestType<
  Root["settings"]["$patch"]
>["json"];
export type JobRef = { workspaceId: string; jobId: string };

export async function listJobs(workspaceId: string, query: ServiceJobQuery) {
  return json<ServiceJobList>(
    await root().jobs.$get({ param: { workspaceId }, query }),
  );
}

export async function getJob(param: JobRef) {
  return json<ServiceJob>(await one().$get({ param }));
}

export async function getTaskJob(workspaceId: string, taskId: string) {
  return json<{
    job: ServiceJobSummary | null;
    reportedUnit: { id: string; customerId: string } | null;
  }>(
    await root().tasks[":taskId"].job.$get({ param: { workspaceId, taskId } }),
  );
}

export async function getJobCosts(param: JobRef) {
  return json<ServiceJobCosts>(await one().costs.$get({ param }));
}

export async function createJob(workspaceId: string, input: CreateJobInput) {
  return json<CreatedJob>(
    await root().jobs.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateJob(param: JobRef, input: UpdateJobInput) {
  return json<ServiceJob>(await one().$patch({ param, json: input }));
}

export async function deleteJob(param: JobRef, task: "keep" | "trash") {
  const response = await one().$delete({ param, query: { task } });
  // Nothing comes back: 204.
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function moveJob(
  param: JobRef,
  action: "start" | "hold" | "resume" | "reopen",
  input: JobMoveInput,
) {
  return json<ServiceJob>(await one()[action].$post({ param, json: input }));
}

export async function completeJob(param: JobRef, input: CompleteJobInput) {
  return json<ServiceJob>(await one().complete.$post({ param, json: input }));
}

export async function cancelJob(param: JobRef, input: CancelJobInput) {
  return json<ServiceJob>(await one().cancel.$post({ param, json: input }));
}

export async function saveJobWork(param: JobRef, input: JobWorkInput) {
  return json<ServiceJob>(await one().work.$put({ param, json: input }));
}

export async function saveEstimate(param: JobRef, input: EstimateInput) {
  return json<ServiceJob>(await one().estimate.$put({ param, json: input }));
}

export async function getEstimateDraft(param: JobRef, locale: string) {
  return json<EstimateDraft>(
    await one().estimate.email.$get({ param, query: { locale } }),
  );
}

/** The estimate as a PDF, in the reader's language. Binary, so plain fetch. */
export async function downloadEstimatePdf(param: JobRef, locale: string) {
  const url = one().estimate.pdf.$url({ param, query: {} });
  url.searchParams.set("locale", locale);
  const response = await fetch(url, {
    credentials: "include",
    headers: { "X-Margaya-Window-Id": windowId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      "estimate.pdf",
    ),
  };
}

export async function sendEstimate(param: JobRef, input: SendEstimateInput) {
  return json<SentEstimate>(
    await one().estimate.send.$post({ param, json: input }),
  );
}

export async function answerEstimate(
  param: JobRef,
  input: AnswerEstimateInput,
) {
  return json<ServiceJob>(
    await one().estimate.answer.$post({ param, json: input }),
  );
}

export async function reviseEstimate(param: JobRef) {
  return json<ServiceJob>(
    await one().estimate.revise.$post({ param, json: {} }),
  );
}

export async function addJobPart(param: JobRef, input: AddPartInput) {
  return json<ServiceJob>(await one().parts.$post({ param, json: input }));
}

export async function updateJobPart(
  param: JobRef & { lineId: string },
  input: UpdatePartInput,
) {
  return json<ServiceJob>(
    await one().parts[":lineId"].$patch({ param, json: input }),
  );
}

export async function returnJobPart(
  param: JobRef & { lineId: string },
  input: ReturnPartInput,
) {
  return json<ServiceJob>(
    await one().parts[":lineId"].return.$post({ param, json: input }),
  );
}

export async function moveJobTimer(param: JobRef, action: "start" | "stop") {
  return json<ServiceJob>(await one().timer[action].$post({ param }));
}

export async function invoiceJob(param: JobRef, input: InvoiceJobInput) {
  return json<JobInvoice>(await one().invoice.$post({ param, json: input }));
}

export async function getDispatchBoard(
  workspaceId: string,
  query: { from: string; days: number },
) {
  return json<DispatchBoard>(
    await root().dispatch.$get({
      param: { workspaceId },
      query: { from: query.from, days: String(query.days) },
    }),
  );
}

export async function planVisit(workspaceId: string, input: PlanVisitInput) {
  return json<PlannedVisit>(
    await root().dispatch.visits.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateVisit(
  param: { workspaceId: string; visitId: string },
  input: UpdateVisitInput,
) {
  return json<PlannedVisit>(
    await root().dispatch.visits[":visitId"].$patch({ param, json: input }),
  );
}

export async function deleteVisit(param: {
  workspaceId: string;
  visitId: string;
}) {
  return json<{ id: string }>(
    await root().dispatch.visits[":visitId"].$delete({ param }),
  );
}

export async function findOnFloor(workspaceId: string, q: string) {
  return json<ServiceFloorFind>(
    await root().floor.find.$get({ param: { workspaceId }, query: { q } }),
  );
}

export async function findFloorParts(workspaceId: string, q: string) {
  return json<{ items: ServiceFloorPart[] }>(
    await root().floor.parts.$get({ param: { workspaceId }, query: { q } }),
  );
}

export async function getServiceSettings(workspaceId: string) {
  return json<ServiceSettings>(
    await root().settings.$get({ param: { workspaceId } }),
  );
}

export async function saveServiceSettings(
  workspaceId: string,
  input: ServiceSettingsPatch,
) {
  return json<ServiceSettings>(
    await root().settings.$patch({ param: { workspaceId }, json: input }),
  );
}
