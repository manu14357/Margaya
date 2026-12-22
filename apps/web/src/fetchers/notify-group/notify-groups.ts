import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Which workspace groups hear of a module event (module settings).

type ListApi = (typeof client)["workspace"][":workspaceId"]["notify-groups"];
type TopicApi = ListApi[":topic"];

export type NotifyGroupList = InferResponseType<ListApi["$get"], 200>;
export type NotifyGroupTopic = NotifyGroupList["topics"][number];
export type NotifyTopic = NotifyGroupTopic["topic"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listNotifyGroups(
  workspaceId: string,
): Promise<NotifyGroupList> {
  const response = await client.workspace[":workspaceId"]["notify-groups"].$get(
    { param: { workspaceId } },
  );
  await ok(response);
  return (await response.json()) as NotifyGroupList;
}

export async function setNotifyGroups(
  workspaceId: string,
  topic: NotifyTopic,
  groupIds: string[],
): Promise<NotifyGroupTopic> {
  const api: TopicApi =
    client.workspace[":workspaceId"]["notify-groups"][":topic"];
  const response = await api.$put({
    param: { workspaceId, topic },
    json: { groupIds },
  });
  await ok(response);
  return (await response.json()) as NotifyGroupTopic;
}
