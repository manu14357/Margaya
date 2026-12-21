import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "./attendance";

// The suggestion box: your own ideas, and every idea for reviewers.

const list = () => client.people[":workspaceId"].suggestions;
const one = () => list()[":suggestionId"];
type List = ReturnType<typeof list>;
type One = ReturnType<typeof one>;

export type SuggestionList = InferResponseType<List["$get"], 200>;
export type Suggestion = SuggestionList["suggestions"][number];
export type SuggestionStatus = Suggestion["status"];
export type SuggestionQuery = InferRequestType<List["$get"]>["query"];
export type SuggestionInput = InferRequestType<List["$post"]>["json"];
export type SuggestionAnswerInput = InferRequestType<
  One["answer"]["$post"]
>["json"];
export type SuggestionTaskInput = InferRequestType<
  One["task"]["$post"]
>["json"];

type Ref = { workspaceId: string; suggestionId: string };

export async function listSuggestions(
  workspaceId: string,
  query: SuggestionQuery,
) {
  return json<SuggestionList>(
    await list().$get({ param: { workspaceId }, query }),
  );
}

export async function getSuggestion(param: Ref) {
  return json<Suggestion>(await one().$get({ param }));
}

export async function createSuggestion(
  workspaceId: string,
  input: SuggestionInput,
) {
  return json<{ id: string }>(
    await list().$post({ param: { workspaceId }, json: input }),
  );
}

export async function withdrawSuggestion(param: Ref) {
  return json(await one().$delete({ param }));
}

export async function answerSuggestion(
  param: Ref,
  input: SuggestionAnswerInput,
) {
  return json<Suggestion>(await one().answer.$post({ param, json: input }));
}

export async function closeSuggestion(param: Ref) {
  return json<Suggestion>(await one().close.$post({ param }));
}

export async function reopenSuggestion(param: Ref) {
  return json<Suggestion>(await one().reopen.$post({ param }));
}

export async function suggestionToTask(param: Ref, input: SuggestionTaskInput) {
  return json<Suggestion>(await one().task.$post({ param, json: input }));
}
