import { describe, expect, it } from "vitest";
import {
  classify,
  GITHUB_MESSAGES,
  type GithubReader,
  MAX_COMMENTS_PER_ISSUE,
  probeRepository,
  readIssuePages,
  readMoreComments,
} from "../../../apps/api/src/github-issue-import/reader";
import { ImportFailure } from "../../../apps/api/src/import-run/failure";
import { comment, issue } from "./fixtures";

const repository = { owner: "studio-north", name: "website" };

type Call = { query: string; variables: Record<string, unknown> };

/** A reader that answers from a script and records what it was asked. */
function scripted(
  answers: Array<unknown | (() => unknown)>,
): GithubReader & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async graphql(query, variables) {
      calls.push({ query, variables });
      const next = answers.shift();
      if (next === undefined) throw new Error("no answer scripted");
      const value = typeof next === "function" ? next() : next;
      if (value instanceof Error || (value as { throw?: unknown })?.throw) {
        throw (value as { throw?: unknown }).throw ?? value;
      }
      return value;
    },
  };
}

function page(
  numbers: number[],
  {
    cursor = null as string | null,
    total = numbers.length,
    remaining = 4000,
    resetAt = "2026-12-01T00:10:00Z",
  } = {},
) {
  return {
    rateLimit: { remaining, resetAt },
    repository: {
      databaseId: 9001,
      nameWithOwner: "studio-north/website",
      pullRequests: { totalCount: 3 },
      issues: {
        totalCount: total,
        pageInfo: { hasNextPage: cursor !== null, endCursor: cursor },
        nodes: numbers.map((number) => issue({ number })),
      },
    },
  };
}

function clock(start = Date.parse("2026-12-01T00:00:00Z")) {
  const waits: number[] = [];
  let now = start;
  return {
    waits,
    hooks: {
      now: () => now,
      sleep: async (ms: number) => {
        waits.push(ms);
        now += ms;
      },
    },
  };
}

async function collect(reader: GithubReader, hooks = clock().hooks) {
  const pages = [];
  for await (const read of readIssuePages(reader, repository, "all", hooks)) {
    pages.push(read);
  }
  return pages;
}

const httpError = (status: number, headers: Record<string, string> = {}) => ({
  throw: Object.assign(new Error(`HTTP ${status}`), {
    status,
    response: { headers },
  }),
});
const graphqlError = (type: string) => ({
  throw: Object.assign(new Error(type), { errors: [{ type }] }),
});

describe("readIssuePages", () => {
  it("follows the cursor to the last page and only asks for issues", async () => {
    const reader = scripted([
      page([1, 2], { cursor: "c1", total: 3 }),
      page([3], { total: 3 }),
    ]);
    const pages = await collect(reader);
    expect(
      pages.map((read) => read.issues.map((entry) => entry.number)),
    ).toEqual([[1, 2], [3]]);
    expect(pages[0]).toMatchObject({
      repositoryId: 9001,
      nameWithOwner: "studio-north/website",
      total: 3,
      pullRequests: 3,
      emails: true,
    });
    expect(reader.calls.map((call) => call.variables.cursor)).toEqual([
      null,
      "c1",
    ]);
    expect(reader.calls[0]?.variables.states).toEqual(["OPEN", "CLOSED"]);
    // Pull requests are counted, never listed.
    expect(reader.calls[0]?.query).toContain("pullRequests { totalCount }");
    expect(reader.calls[0]?.query).not.toMatch(/pullRequests\s*\(/);
  });

  it("asks for one state when told to", async () => {
    const reader = scripted([page([])]);
    for await (const _ of readIssuePages(reader, repository, "closed")) {
      // Nothing to read.
    }
    expect(reader.calls[0]?.variables.states).toEqual(["CLOSED"]);
  });

  it("tries again after a failed request, then gives up readably", async () => {
    const timer = clock();
    const reader = scripted([httpError(502), new Error("socket"), page([1])]);
    const pages = await collect(reader, timer.hooks);
    expect(pages).toHaveLength(1);
    expect(timer.waits).toEqual([2000, 5000]);

    const down = scripted([
      httpError(500),
      httpError(500),
      httpError(500),
      httpError(500),
    ]);
    await expect(collect(down)).rejects.toThrow(GITHUB_MESSAGES.unreachable);
    expect(down.calls).toHaveLength(4);
  });

  it("waits out a short rate limit before the next page", async () => {
    const timer = clock();
    const reader = scripted([
      page([1], {
        cursor: "c1",
        remaining: 3,
        resetAt: "2026-12-01T00:02:00Z",
      }),
      page([2]),
    ]);
    const pages = await collect(reader, timer.hooks);
    expect(pages).toHaveLength(2);
    expect(timer.waits).toEqual([121_000]);
  });

  it("stops with the time to try again when the limit resets late", async () => {
    const timer = clock();
    const reader = scripted([
      page([1], {
        cursor: "c1",
        remaining: 0,
        resetAt: "2026-12-01T00:45:00Z",
      }),
    ]);
    const read: number[] = [];
    const run = (async () => {
      for await (const next of readIssuePages(
        reader,
        repository,
        "all",
        timer.hooks,
      )) {
        read.push(...next.issues.map((entry) => entry.number));
      }
    })();
    await expect(run).rejects.toThrow(/used up until 00:45 UTC/);
    await expect(run).rejects.toBeInstanceOf(ImportFailure);
    // The page read before the limit was handed on first.
    expect(read).toEqual([1]);
    expect(timer.waits).toEqual([]);
  });

  it("honours retry-after and a used-up limit in an error answer", async () => {
    const timer = clock();
    const reader = scripted([
      httpError(403, { "retry-after": "30" }),
      httpError(429, {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Date.parse("2026-12-01T00:01:00Z") / 1000),
      }),
      page([1]),
    ]);
    expect(await collect(reader, timer.hooks)).toHaveLength(1);
    expect(timer.waits).toEqual([30_000, 31_000]);

    const late = scripted([httpError(403, { "retry-after": "3600" })]);
    await expect(collect(late)).rejects.toThrow(/used up until 01:00 UTC/);
  });

  it("goes on without emails for a token that may not read them", async () => {
    const reader = scripted([
      graphqlError("INSUFFICIENT_SCOPES"),
      page([1], { cursor: "c1" }),
      page([2]),
    ]);
    const pages = await collect(reader);
    expect(pages.map((read) => read.emails)).toEqual([false, false]);
    expect(reader.calls[0]?.query).toContain(" email");
    expect(reader.calls[1]?.query).not.toContain(" email");
    expect(reader.calls[2]?.query).not.toContain(" email");
  });

  it("names a refused token, a missing repository and a bad answer", async () => {
    await expect(collect(scripted([httpError(401)]))).rejects.toThrow(
      GITHUB_MESSAGES.access,
    );
    await expect(
      collect(scripted([graphqlError("NOT_FOUND")])),
    ).rejects.toThrow(GITHUB_MESSAGES.notFound);
    await expect(
      collect(scripted([{ rateLimit: null, repository: null }])),
    ).rejects.toThrow(GITHUB_MESSAGES.notFound);
    await expect(
      collect(scripted([graphqlError("FORBIDDEN")])),
    ).rejects.toThrow(GITHUB_MESSAGES.refused);
    await expect(collect(scripted([{ repository: "nope" }]))).rejects.toThrow(
      GITHUB_MESSAGES.invalid,
    );
    // More issues in a page than were asked for.
    await expect(
      collect(scripted([page(Array.from({ length: 26 }, (_, i) => i + 1))])),
    ).rejects.toThrow(GITHUB_MESSAGES.invalid);
  });

  it("refuses a cursor that does not move", async () => {
    const reader = scripted([
      page([1], { cursor: "c1" }),
      page([2], { cursor: "c1" }),
    ]);
    await expect(collect(reader)).rejects.toThrow(GITHUB_MESSAGES.invalid);
  });
});

describe("readMoreComments", () => {
  const commentsPage = (count: number, cursor: string | null, from = 0) => ({
    rateLimit: { remaining: 4000, resetAt: "2026-12-01T00:10:00Z" },
    repository: {
      issue: {
        comments: {
          totalCount: 2000,
          pageInfo: { hasNextPage: cursor !== null, endCursor: cursor },
          nodes: Array.from({ length: count }, (_, index) =>
            comment(`c${from + index}`, "a-reviewer", from + index),
          ),
        },
      },
    },
  });
  const first = (count: number) =>
    issue({
      comments: {
        totalCount: 2000,
        pageInfo: { hasNextPage: true, endCursor: "30" },
        nodes: Array.from({ length: count }, (_, index) =>
          comment(`c${index}`, "a-reviewer", index),
        ),
      },
    });

  it("reads the pages after the first", async () => {
    const reader = scripted([
      commentsPage(100, "130", 30),
      commentsPage(5, null, 130),
    ]);
    const result = await readMoreComments(reader, repository, first(30));
    expect(result.truncated).toBe(false);
    expect(result.comments).toHaveLength(105);
    expect(reader.calls.map((call) => call.variables.cursor)).toEqual([
      "30",
      "130",
    ]);
    expect(reader.calls[0]?.variables.number).toBe(12);
  });

  it("stops at the per-issue limit", async () => {
    const answers = Array.from({ length: 12 }, (_, index) =>
      commentsPage(100, String(130 + index * 100), 30 + index * 100),
    );
    const reader = scripted(answers);
    const result = await readMoreComments(reader, repository, first(30));
    expect(result.truncated).toBe(true);
    expect(30 + result.comments.length).toBeGreaterThanOrEqual(
      MAX_COMMENTS_PER_ISSUE,
    );
    expect(reader.calls.length).toBeLessThanOrEqual(10);
  });

  it("keeps what it has when the issue is gone", async () => {
    const reader = scripted([{ rateLimit: null, repository: { issue: null } }]);
    const result = await readMoreComments(reader, repository, first(30));
    expect(result).toEqual({ comments: [], truncated: false });
  });
});

describe("probeRepository", () => {
  it("answers with the repository's id and current name", async () => {
    const reader = scripted([
      {
        repository: { databaseId: 9001, nameWithOwner: "Studio-North/Website" },
      },
    ]);
    expect(await probeRepository(reader, repository)).toEqual({
      databaseId: 9001,
      nameWithOwner: "Studio-North/Website",
    });
    expect(reader.calls[0]?.variables).toEqual({
      owner: "studio-north",
      repo: "website",
    });
  });

  it("fails readably for a repository the access can't see", async () => {
    await expect(
      probeRepository(scripted([{ repository: null }]), repository),
    ).rejects.toThrow(GITHUB_MESSAGES.notFound);
    await expect(
      probeRepository(scripted([httpError(401)]), repository),
    ).rejects.toThrow(GITHUB_MESSAGES.access);
  });
});

describe("classify", () => {
  it("tells a plain 403 from a rate limit", () => {
    expect(classify(httpError(403).throw)).toEqual({ kind: "refused" });
    expect(classify(httpError(429).throw).kind).toBe("rate");
    expect(classify(httpError(404).throw)).toEqual({ kind: "notFound" });
    expect(classify(new Error("timeout"))).toEqual({ kind: "transient" });
    expect(classify(graphqlError("RATE_LIMITED").throw).kind).toBe("rate");
  });
});
