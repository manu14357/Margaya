import * as Sentry from "@sentry/node";
import { readBodyHead } from "../../utils/read-body-head";

export type SlackTextObject = {
  type: "mrkdwn" | "plain_text";
  text: string;
};

export type SlackBlock =
  | {
      type: "section";
      text: SlackTextObject;
      fields?: SlackTextObject[];
    }
  | {
      type: "context";
      elements: SlackTextObject[];
    };

export type SlackMessage = {
  text: string;
  /** Typed blocks, or Block Kit built by the Slack app (slack-app/blocks.ts). */
  blocks?: Array<SlackBlock | Record<string, unknown>>;
};

const SLACK_TIMEOUT_MS = 10_000;

export async function postToSlack(
  webhookUrl: string,
  message: SlackMessage,
): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), SLACK_TIMEOUT_MS);

  try {
    Sentry.addBreadcrumb({
      category: "integration",
      level: "info",
      data: { integration: "slack" },
    });
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
      // The URL is pinned to hooks.slack.com; a redirect could lead anywhere.
      redirect: "error",
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await readBodyHead(response);
      throw new Error(
        `Slack webhook request failed (${response.status}): ${errorText}`,
      );
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(
        `Slack webhook request timed out after ${SLACK_TIMEOUT_MS}ms`,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}
