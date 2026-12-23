import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/customers/customers";

// Opportunities: the tasks of the pipeline project, with what they may be
// worth. A value is null, with valueHidden, for someone without prices.

const api = () => client.sales[":workspaceId"].pipeline;
type Api = ReturnType<typeof api>;
type One = Api[":taskId"];

export type Pipeline = InferResponseType<Api["$get"], 200>;
export type PipelineStage = Pipeline["stages"][number];
export type Opportunity = InferResponseType<One["$get"], 200>;
export type OpportunityOutcome = Opportunity["outcome"];
export type PipelineQuery = InferRequestType<Api["$get"]>["query"];
export type CreateOpportunityInput = InferRequestType<Api["$post"]>["json"];
export type UpdateOpportunityInput = InferRequestType<One["$patch"]>["json"];
export type OpportunityOutcomeInput = InferRequestType<
  One["outcome"]["$post"]
>["json"];
type Requests = InferResponseType<Api["requests"]["$get"], 200>;
export type PipelineRequest = Requests["requests"][number];
export type FromRequestInput = InferRequestType<
  Api["from-request"]["$post"]
>["json"];
export type FromRequest = InferResponseType<Api["from-request"]["$post"], 200>;

export async function getPipeline(workspaceId: string, query: PipelineQuery) {
  return json<Pipeline>(await api().$get({ param: { workspaceId }, query }));
}

export async function setUpPipeline(workspaceId: string) {
  return json<InferResponseType<Api["setup"]["$post"], 200>>(
    await api().setup.$post({ param: { workspaceId } }),
  );
}

export async function getOpportunity(workspaceId: string, taskId: string) {
  return json<Opportunity>(
    await api()[":taskId"].$get({ param: { workspaceId, taskId } }),
  );
}

export async function createOpportunity(
  workspaceId: string,
  input: CreateOpportunityInput,
) {
  return json<Opportunity>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateOpportunity(
  workspaceId: string,
  taskId: string,
  input: UpdateOpportunityInput,
) {
  return json<Opportunity>(
    await api()[":taskId"].$patch({
      param: { workspaceId, taskId },
      json: input,
    }),
  );
}

export async function decideOpportunity(
  workspaceId: string,
  taskId: string,
  input: OpportunityOutcomeInput,
) {
  return json<Opportunity>(
    await api()[":taskId"].outcome.$post({
      param: { workspaceId, taskId },
      json: input,
    }),
  );
}

/** Requests from the pipeline's form or mailbox that wait for an answer. */
export async function listPipelineRequests(workspaceId: string) {
  return json<Requests>(await api().requests.$get({ param: { workspaceId } }));
}

/** Makes a customer, an opportunity and a draft quote from a request. */
export async function acceptPipelineRequest(
  workspaceId: string,
  input: FromRequestInput,
) {
  return json<FromRequest>(
    await api()["from-request"].$post({
      param: { workspaceId },
      json: input,
    }),
  );
}
