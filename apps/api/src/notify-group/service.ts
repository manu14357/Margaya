import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { notifyGroupSettingTable } from "../database/schema";
import { publishEvent } from "../events";
import { memberIdsWith } from "../utils/member-ids-with";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { groupMemberIds, groupsIn } from "../workspace-group/service";
import { NOTIFY_TOPIC_RULES, NOTIFY_TOPICS, type NotifyTopic } from "./topics";

export const UNKNOWN_GROUP = "Group not found in this workspace";

async function savedGroupIds(workspaceId: string) {
  const rows = await db
    .select({
      topic: notifyGroupSettingTable.topic,
      groupIds: notifyGroupSettingTable.groupIds,
    })
    .from(notifyGroupSettingTable)
    .where(eq(notifyGroupSettingTable.workspaceId, workspaceId));
  return new Map(rows.map((row) => [row.topic, row.groupIds]));
}

/**
 * Every topic with its groups (deleted groups drop out) and whether its app
 * is on; a topic of an app that is off sends nothing.
 */
export async function listNotifyGroups(workspaceId: string) {
  const [saved, enabled] = await Promise.all([
    savedGroupIds(workspaceId),
    enabledWorkspaceApps(workspaceId),
  ]);
  const groups = await groupsIn(db, workspaceId, [...saved.values()].flat());
  const on = new Set(enabled);
  return {
    topics: NOTIFY_TOPICS.map((topic) => {
      const ids = saved.get(topic) ?? [];
      return {
        topic,
        appKey: NOTIFY_TOPIC_RULES[topic].appKey,
        appEnabled: on.has(NOTIFY_TOPIC_RULES[topic].appKey),
        groups: groups.filter(({ id }) => ids.includes(id)),
      };
    }),
  };
}

export async function setNotifyGroups(input: {
  workspaceId: string;
  userId: string;
  topic: NotifyTopic;
  groupIds: string[];
}) {
  const ids = [...new Set(input.groupIds)];
  const found = await groupsIn(db, input.workspaceId, ids);
  if (found.length !== ids.length) {
    throw new HTTPException(400, { message: UNKNOWN_GROUP });
  }
  await db
    .insert(notifyGroupSettingTable)
    .values({
      workspaceId: input.workspaceId,
      topic: input.topic,
      groupIds: ids,
      updatedBy: input.userId,
    })
    .onConflictDoUpdate({
      target: [
        notifyGroupSettingTable.workspaceId,
        notifyGroupSettingTable.topic,
      ],
      set: { groupIds: ids, updatedBy: input.userId, updatedAt: new Date() },
    });
  await publishEvent("notify_group.updated", {
    workspaceId: input.workspaceId,
    userId: input.userId,
    topic: input.topic,
  });
  const list = await listNotifyGroups(input.workspaceId);
  return list.topics.find((one) => one.topic === input.topic) ?? null;
}

/**
 * Who hears of a topic's event: the people in its groups who are still
 * members and may read the record, minus `exclude` (the person who did it,
 * and anyone already told by the module itself). Empty while the app is off.
 */
export async function notifyGroupRecipients(
  workspaceId: string,
  topic: NotifyTopic,
  exclude: readonly (string | null | undefined)[] = [],
): Promise<string[]> {
  const [row] = await db
    .select({ groupIds: notifyGroupSettingTable.groupIds })
    .from(notifyGroupSettingTable)
    .where(
      and(
        eq(notifyGroupSettingTable.workspaceId, workspaceId),
        eq(notifyGroupSettingTable.topic, topic),
      ),
    )
    .limit(1);
  if (!row || row.groupIds.length === 0) return [];
  const rules = NOTIFY_TOPIC_RULES[topic];
  if (!(await enabledWorkspaceApps(workspaceId)).includes(rules.appKey)) {
    return [];
  }
  const people = await groupMemberIds(db, workspaceId, row.groupIds);
  if (people.length === 0) return [];
  const readers = new Set(await memberIdsWith(workspaceId, rules.read));
  const skip = new Set(exclude.filter(Boolean));
  return people.filter((id) => readers.has(id) && !skip.has(id));
}

/** Whether somebody chose groups for a topic, whoever is in them now. */
export async function topicHasGroups(
  workspaceId: string,
  topic: NotifyTopic,
): Promise<boolean> {
  return ((await savedGroupIds(workspaceId)).get(topic) ?? []).length > 0;
}
