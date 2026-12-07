import { afterEach, describe, expect, it, vi } from "vitest";
import { postToDiscord } from "../../../apps/api/src/plugins/discord/client";
import {
  GiteaApiError,
  giteaFetch,
} from "../../../apps/api/src/plugins/gitea/utils/gitea-api";
import { postToMattermost } from "../../../apps/api/src/plugins/mattermost/client";
import { postToSlack } from "../../../apps/api/src/plugins/slack/client";
import { readBodyHead } from "../../../apps/api/src/utils/read-body-head";

const slackUrl = ["https://hooks.slack.com/services", "T0", "B0", "x"].join(
  "/",
);
const discordUrl = ["https://discord.com/api/webhooks", "1", "t"].join("/");
// A public address literal, so the destination check needs no DNS.
const mattermostUrl = "https://93.184.216.34/hooks/abc";

/** A body that never ends, counting how many bytes were pulled from it. */
function endlessBody() {
  const chunk = new TextEncoder().encode("x".repeat(1024));
  const state = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulled += chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { body, state };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ["Slack", slackUrl, (url: string) => postToSlack(url, { text: "hi" })],
  [
    "Discord",
    discordUrl,
    (url: string) => postToDiscord(url, { content: "hi" }),
  ],
  [
    "Mattermost",
    mattermostUrl,
    (url: string) => postToMattermost(url, { text: "hi" }),
  ],
] as const)("%s client", (name, url, post) => {
  it("refuses to follow redirects", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));
    await post(url);
    expect(fetchSpy).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("reads only the head of an error body", async () => {
    const { body, state } = endlessBody();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(body, { status: 500 }),
    );
    const error = await post(url).then(
      () => null,
      (failure: unknown) => failure as Error,
    );
    expect(error?.message).toMatch(
      new RegExp(`^${name} webhook request failed \\(500\\): x+$`),
    );
    expect(error?.message.length).toBeLessThan(5 * 1024);
    expect(state.pulled).toBeLessThanOrEqual(8 * 1024);
    expect(state.cancelled).toBe(true);
  });
});

describe("Gitea client", () => {
  it("keeps only the head of an error body", async () => {
    const { body, state } = endlessBody();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(body, { status: 502 }),
    );
    const error = await giteaFetch("https://93.184.216.34", "t", "/user").then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(GiteaApiError);
    expect((error as GiteaApiError).status).toBe(502);
    expect((error as GiteaApiError).body?.length).toBeLessThanOrEqual(4 * 1024);
    expect(state.pulled).toBeLessThanOrEqual(8 * 1024);
    expect(state.cancelled).toBe(true);
  });
});

describe("readBodyHead", () => {
  it("returns a short body whole", async () => {
    expect(await readBodyHead(new Response("no_team"))).toBe("no_team");
  });

  it("cuts at the byte limit", async () => {
    const text = await readBodyHead(new Response("a".repeat(10_000)), 100);
    expect(text).toBe("a".repeat(100));
  });

  it("answers empty for a response without a body", async () => {
    expect(await readBodyHead(new Response(null, { status: 500 }))).toBe("");
  });
});
