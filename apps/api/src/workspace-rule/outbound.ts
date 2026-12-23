import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import * as v from "valibot";
import db from "../database";
import {
  integrationTable,
  projectTable,
  webhookDeliveryTable,
  workspaceTable,
  workspaceWebhookTable,
} from "../database/schema";
import {
  postToDiscord,
  sanitizeDiscordContent,
} from "../plugins/discord/client";
import { discordConfigSchema } from "../plugins/discord/config";
import { postToMattermost } from "../plugins/mattermost/client";
import { mattermostConfigSchema } from "../plugins/mattermost/config";
import { postToSlack } from "../plugins/slack/client";
import { slackConfigSchema } from "../plugins/slack/config";
import { postToTelegram } from "../plugins/telegram/client";
import { telegramConfigSchema } from "../plugins/telegram/config";
import { kickWebhookDispatcher } from "../webhook/dispatch/dispatcher";
import { serializeEnvelope } from "../webhook/envelope";
import {
  DEFAULT_MAX_ATTEMPTS,
  MAX_DELIVERY_SUMMARY_LENGTH,
  WEBHOOK_ENTITY_TYPES,
  type WebhookEntityType,
} from "../webhook/types";

// The two rule actions that leave the instance. Both reuse what an admin
// already connected, so a rule never stores a URL, token or secret:
// post_to_chat sends through a project's chat integration (its client checks
// the destination and times out), and send_webhook queues a delivery on a
// workspace webhook, signed, destination-checked, retried and logged like
// the webhook's other deliveries. Texts carry the record's number and title
// and the rule's name, never an amount. Errors become fixed codes: an
// outbound error may hold the destination.

export const CHAT_TYPES = [
  "slack",
  "discord",
  "mattermost",
  "telegram",
] as const;
export type ChatType = (typeof CHAT_TYPES)[number];
export const RULE_WEBHOOK_EVENT = "automation.rule_fired";
const MAX_CHAT_TEXT = 1000;

/** Chat integrations of live projects in the workspace, for pickers. */
export async function chatDestinations(workspaceId: string) {
  const rows = await db
    .select({
      id: integrationTable.id,
      type: integrationTable.type,
      projectId: projectTable.id,
      projectName: projectTable.name,
    })
    .from(integrationTable)
    .innerJoin(projectTable, eq(projectTable.id, integrationTable.projectId))
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
        eq(integrationTable.isActive, true),
        inArray(integrationTable.type, [...CHAT_TYPES]),
      ),
    )
    .orderBy(asc(projectTable.name), asc(integrationTable.type));
  return rows.map((row) => ({ ...row, type: row.type as ChatType }));
}

/** Workspace webhooks by name; the URL's host only, never its path. */
export async function webhookDestinations(workspaceId: string) {
  const rows = await db
    .select({
      id: workspaceWebhookTable.id,
      name: workspaceWebhookTable.name,
      url: workspaceWebhookTable.url,
      isActive: workspaceWebhookTable.isActive,
    })
    .from(workspaceWebhookTable)
    .where(eq(workspaceWebhookTable.workspaceId, workspaceId))
    .orderBy(asc(workspaceWebhookTable.createdAt));
  return rows.map((row) => {
    let host = "";
    try {
      host = new URL(row.url).host;
    } catch {
      host = "";
    }
    return { id: row.id, name: row.name, host, isActive: row.isActive };
  });
}

export class OutboundError extends Error {}

async function chatIntegration(workspaceId: string, integrationId: string) {
  const [row] = await db
    .select({
      type: integrationTable.type,
      config: integrationTable.config,
      isActive: integrationTable.isActive,
    })
    .from(integrationTable)
    .innerJoin(projectTable, eq(projectTable.id, integrationTable.projectId))
    .where(
      and(
        eq(integrationTable.id, integrationId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
      ),
    )
    .limit(1);
  if (!row || !(CHAT_TYPES as readonly string[]).includes(row.type)) {
    throw new OutboundError("CHAT_NOT_FOUND");
  }
  if (!row.isActive) throw new OutboundError("CHAT_OFF");
  let config: unknown;
  try {
    config = JSON.parse(row.config);
  } catch {
    throw new OutboundError("CHAT_NOT_CONFIGURED");
  }
  return { type: row.type as ChatType, config };
}

/** Sends one plain line through the integration's own client. */
export async function postToChat(
  workspaceId: string,
  integrationId: string,
  text: string,
): Promise<void> {
  const { type, config } = await chatIntegration(workspaceId, integrationId);
  const line = text.slice(0, MAX_CHAT_TEXT);
  try {
    if (type === "slack") {
      const parsed = v.parse(slackConfigSchema, config);
      await postToSlack(parsed.webhookUrl, { text: line });
    } else if (type === "discord") {
      const parsed = v.parse(discordConfigSchema, config);
      await postToDiscord(parsed.webhookUrl, {
        content: sanitizeDiscordContent(line),
      });
    } else if (type === "mattermost") {
      const parsed = v.parse(mattermostConfigSchema, config);
      await postToMattermost(parsed.webhookUrl, { text: line });
    } else {
      const parsed = v.parse(telegramConfigSchema, config);
      await postToTelegram(parsed.botToken, {
        chat_id: parsed.chatId,
        text: line,
        disable_web_page_preview: true,
        ...(parsed.threadId ? { message_thread_id: parsed.threadId } : {}),
      });
    }
  } catch (error) {
    if (error instanceof v.ValiError) {
      throw new OutboundError("CHAT_NOT_CONFIGURED");
    }
    // The message can hold the URL or token: only the code goes on.
    throw new OutboundError("CHAT_SEND_FAILED");
  }
}

/**
 * Queues one delivery of `automation.rule_fired` on the workspace webhook,
 * whatever events it subscribes to: the rule names it on purpose. The
 * dispatcher signs, checks the destination and retries.
 */
export async function queueRuleWebhook(input: {
  workspaceId: string;
  webhookId: string;
  rule: { id: string; name: string };
  record: {
    type: string;
    id: string;
    number: string | null;
    title: string;
  };
  message: string | null;
  now: Date;
}): Promise<void> {
  const [row] = await db
    .select({
      id: workspaceWebhookTable.id,
      isActive: workspaceWebhookTable.isActive,
      workspaceName: workspaceTable.name,
      workspaceSlug: workspaceTable.slug,
    })
    .from(workspaceWebhookTable)
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, workspaceWebhookTable.workspaceId),
    )
    .where(
      and(
        eq(workspaceWebhookTable.id, input.webhookId),
        eq(workspaceWebhookTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new OutboundError("WEBHOOK_NOT_FOUND");
  if (!row.isActive) throw new OutboundError("WEBHOOK_OFF");
  const entityType: WebhookEntityType = (
    WEBHOOK_ENTITY_TYPES as readonly string[]
  ).includes(input.record.type)
    ? (input.record.type as WebhookEntityType)
    : "webhook";
  const data = {
    id: input.record.id,
    rule: input.rule,
    record: input.record,
    ...(input.message ? { message: input.message } : {}),
  };
  const id = createId();
  const { body } = serializeEnvelope({
    deliveryId: id,
    event: RULE_WEBHOOK_EVENT,
    occurredAt: input.now,
    webhookId: row.id,
    workspace: {
      id: input.workspaceId,
      name: row.workspaceName,
      slug: row.workspaceSlug,
    },
    project: null,
    actor: null,
    data,
    changes: null,
  });
  await db.insert(webhookDeliveryTable).values({
    id,
    webhookId: row.id,
    workspaceId: input.workspaceId,
    event: RULE_WEBHOOK_EVENT,
    entityType,
    entityId: input.record.id,
    projectId: null,
    summary:
      `${input.rule.name}: ${input.record.number ?? input.record.id}`.slice(
        0,
        MAX_DELIVERY_SUMMARY_LENGTH,
      ),
    status: "pending",
    trigger: "event",
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
    body,
    nextAttemptAt: input.now,
  });
  void kickWebhookDispatcher();
}
