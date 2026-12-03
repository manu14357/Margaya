import { z } from "zod";
import { ImportFailure } from "../import-run/failure";

// Reads a repository's issues page by page over GraphQL, where the issue
// list never contains pull requests. Every answer is checked against a
// schema with bounds, and GitHub's rate limits are respected: a short wait
// is waited out, a long one stops the run with the time to try again.

export const ISSUES_PER_PAGE = 25;
export const LABELS_PER_ISSUE = 30;
export const ASSIGNEES_PER_ISSUE = 10;
export const COMMENTS_FIRST_PAGE = 30;
export const COMMENTS_PER_PAGE = 100;
export const MAX_COMMENTS_PER_ISSUE = 1000;

const MAX_RETRIES = 3;
const RETRY_DELAYS_MS = [2000, 5000, 10_000];
/** The longest a run sits out a rate limit before it stops instead. */
export const MAX_RATE_WAIT_MS = 10 * 60 * 1000;
/** Requests kept in hand, so the limit is never hit mid-run. */
const RATE_RESERVE = 10;

export type GithubReader = {
  graphql: (
    query: string,
    variables: Record<string, unknown>,
  ) => Promise<unknown>;
};

export type ReaderHooks = {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** How often a failed request is tried again; 3 unless set. */
  retries?: number;
};

const text = (max: number) => z.string().max(max);
const pageInfo = z.object({
  hasNextPage: z.boolean(),
  endCursor: text(2048).nullable(),
});
const person = z.object({
  __typename: text(64).optional(),
  login: text(255),
  databaseId: z.number().int().positive().nullish(),
  name: text(1024).nullish(),
  email: text(1024).nullish(),
});
const comment = z.object({
  body: text(1_000_000),
  url: text(4096),
  createdAt: z.iso.datetime(),
  author: person.nullable(),
});
const comments = z.object({
  totalCount: z.number().int().nonnegative(),
  pageInfo,
  nodes: z.array(comment).max(COMMENTS_PER_PAGE),
});
const issue = z.object({
  number: z.number().int().positive(),
  title: text(4096),
  body: text(1_000_000).nullable(),
  url: text(4096),
  state: z.enum(["OPEN", "CLOSED"]),
  stateReason: text(64).nullish(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  author: person.nullable(),
  milestone: z.object({ title: text(1024) }).nullable(),
  labels: z.object({
    totalCount: z.number().int().nonnegative(),
    nodes: z.array(z.object({ name: text(1024) })).max(LABELS_PER_ISSUE),
  }),
  assignees: z.object({ nodes: z.array(person).max(ASSIGNEES_PER_ISSUE) }),
  comments,
});
const rateLimit = z
  .object({ remaining: z.number().int(), resetAt: z.iso.datetime() })
  .nullish();
const issuesAnswer = z.object({
  rateLimit,
  repository: z
    .object({
      databaseId: z.number().int().positive(),
      nameWithOwner: text(512),
      pullRequests: z.object({ totalCount: z.number().int().nonnegative() }),
      issues: z.object({
        totalCount: z.number().int().nonnegative(),
        pageInfo,
        nodes: z.array(issue).max(ISSUES_PER_PAGE),
      }),
    })
    .nullable(),
});
const commentsAnswer = z.object({
  rateLimit,
  repository: z.object({ issue: z.object({ comments }).nullable() }).nullable(),
});
const probeAnswer = z.object({
  repository: z
    .object({
      databaseId: z.number().int().positive(),
      nameWithOwner: text(512),
    })
    .nullable(),
});

export type GithubPerson = z.infer<typeof person>;
export type GithubComment = z.infer<typeof comment>;
export type GithubIssue = z.infer<typeof issue>;

export type GithubRepository = {
  owner: string;
  name: string;
};

const RATE = "rateLimit { remaining resetAt }";
const PAGE = "pageInfo { hasNextPage endCursor }";
const COMMENT_FIELDS = "body url createdAt author { __typename login }";

function personFields(withEmail: boolean) {
  return `login databaseId name${withEmail ? " email" : ""}`;
}

export function issuesQuery(withEmail: boolean) {
  const user = personFields(withEmail);
  return `query ImportRunIssues($owner: String!, $repo: String!, $cursor: String, $states: [IssueState!]) {
    ${RATE}
    repository(owner: $owner, name: $repo) { databaseId nameWithOwner
      pullRequests { totalCount }
      issues(first: ${ISSUES_PER_PAGE}, after: $cursor, states: $states, orderBy: {field: CREATED_AT, direction: ASC}) {
        totalCount ${PAGE}
        nodes { number title body url state stateReason createdAt updatedAt closedAt
          author { __typename login ... on User { databaseId name${withEmail ? " email" : ""} } }
          milestone { title }
          labels(first: ${LABELS_PER_ISSUE}) { totalCount nodes { name } }
          assignees(first: ${ASSIGNEES_PER_ISSUE}) { nodes { ${user} } }
          comments(first: ${COMMENTS_FIRST_PAGE}) { totalCount ${PAGE} nodes { ${COMMENT_FIELDS} } }
        }
      }
    }
  }`;
}

export const commentsQuery = `query ImportRunIssueComments($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
  ${RATE}
  repository(owner: $owner, name: $repo) { issue(number: $number) {
    comments(first: ${COMMENTS_PER_PAGE}, after: $cursor) { totalCount ${PAGE} nodes { ${COMMENT_FIELDS} } }
  } }
}`;

export const probeQuery = `query ImportRunRepository($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) { databaseId nameWithOwner }
}`;

export const GITHUB_MESSAGES = {
  access:
    "GitHub didn't accept this access. Check the token and what it may read, or reconnect the repository.",
  notFound:
    "The repository wasn't found, or this access can't read its issues.",
  refused: "GitHub refused to read the repository with this access.",
  unreachable:
    "GitHub didn't answer. Run the import again: what was imported is skipped.",
  invalid:
    "GitHub sent an answer that can't be read. Run the import again: what was imported is skipped.",
};

export function rateLimitMessage(resetAt: number) {
  const time = new Date(resetAt).toISOString().slice(11, 16);
  return `GitHub's request limit for this access is used up until ${time} UTC. Run the import again after that: what was imported is skipped.`;
}

type Failure =
  | { kind: "access" | "notFound" | "refused" | "scopes" | "transient" }
  | { kind: "rate"; resetAt: number | null; waitMs: number | null };

function header(error: unknown, name: string): string | null {
  const headers = (
    error as { response?: { headers?: Record<string, unknown> } }
  )?.response?.headers;
  const value = headers?.[name];
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : null;
}

/** What went wrong with a request, from the shapes Octokit throws. */
export function classify(error: unknown): Failure {
  const errors = (error as { errors?: unknown })?.errors;
  if (Array.isArray(errors)) {
    const types = errors.map((entry) =>
      String((entry as { type?: unknown })?.type ?? ""),
    );
    if (types.includes("RATE_LIMITED")) {
      return { kind: "rate", resetAt: null, waitMs: null };
    }
    if (types.includes("INSUFFICIENT_SCOPES")) return { kind: "scopes" };
    if (types.includes("NOT_FOUND")) return { kind: "notFound" };
    return { kind: "refused" };
  }
  const status = (error as { status?: unknown })?.status;
  if (status === 401) return { kind: "access" };
  if (status === 404) return { kind: "notFound" };
  if (status === 403 || status === 429) {
    const retryAfter = Number(header(error, "retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      return { kind: "rate", resetAt: null, waitMs: retryAfter * 1000 };
    }
    if (header(error, "x-ratelimit-remaining") === "0") {
      const reset = Number(header(error, "x-ratelimit-reset")) * 1000;
      return {
        kind: "rate",
        resetAt: Number.isFinite(reset) && reset > 0 ? reset : null,
        waitMs: null,
      };
    }
    return status === 429
      ? { kind: "rate", resetAt: null, waitMs: null }
      : { kind: "refused" };
  }
  return { kind: "transient" };
}

/** Thrown for a token without the scope the email field needs. */
class ScopeError extends Error {}

function realSleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function ask(
  reader: GithubReader,
  query: string,
  variables: Record<string, unknown>,
  hooks: ReaderHooks,
): Promise<unknown> {
  const sleep = hooks.sleep ?? realSleep;
  const now = hooks.now ?? Date.now;
  const retries = hooks.retries ?? MAX_RETRIES;
  for (let attempt = 0; ; attempt++) {
    try {
      return await reader.graphql(query, variables);
    } catch (error) {
      const failure = classify(error);
      if (failure.kind === "scopes") throw new ScopeError();
      if (failure.kind === "access") {
        throw new ImportFailure(GITHUB_MESSAGES.access);
      }
      if (failure.kind === "notFound") {
        throw new ImportFailure(GITHUB_MESSAGES.notFound);
      }
      if (failure.kind === "refused") {
        throw new ImportFailure(GITHUB_MESSAGES.refused);
      }
      if (failure.kind === "rate") {
        const wait =
          failure.waitMs ??
          (failure.resetAt ? failure.resetAt - now() + 1000 : 60_000);
        if (wait > MAX_RATE_WAIT_MS || attempt >= retries) {
          throw new ImportFailure(rateLimitMessage(now() + Math.max(wait, 0)));
        }
        await sleep(Math.max(wait, 1000));
        continue;
      }
      if (attempt >= retries) {
        throw new ImportFailure(GITHUB_MESSAGES.unreachable);
      }
      await sleep(RETRY_DELAYS_MS[attempt] ?? 10_000);
    }
  }
}

/** Sits out a nearly used-up limit before the next request, or stops. */
async function respectLimit(
  limit: z.infer<typeof rateLimit>,
  hooks: ReaderHooks,
) {
  if (!limit || limit.remaining > RATE_RESERVE) return;
  const now = (hooks.now ?? Date.now)();
  const resetAt = Date.parse(limit.resetAt);
  const wait = resetAt - now + 1000;
  if (wait <= 0) return;
  if (wait > MAX_RATE_WAIT_MS)
    throw new ImportFailure(rateLimitMessage(resetAt));
  await (hooks.sleep ?? realSleep)(wait);
}

function nextCursor(info: z.infer<typeof pageInfo>, previous: string | null) {
  if (!info.hasNextPage) return null;
  if (!info.endCursor || info.endCursor === previous) {
    throw new ImportFailure(GITHUB_MESSAGES.invalid);
  }
  return info.endCursor;
}

/** The repository as GitHub names it now, or a failure the person can read. */
export async function probeRepository(
  reader: GithubReader,
  repository: GithubRepository,
  hooks: ReaderHooks = {},
) {
  const answer = probeAnswer.safeParse(
    await ask(
      reader,
      probeQuery,
      { owner: repository.owner, repo: repository.name },
      hooks,
    ),
  );
  if (!answer.success) throw new ImportFailure(GITHUB_MESSAGES.invalid);
  if (!answer.data.repository) {
    throw new ImportFailure(GITHUB_MESSAGES.notFound);
  }
  return answer.data.repository;
}

export type IssuePage = {
  repositoryId: number;
  nameWithOwner: string;
  /** Issues matching the state filter, in the whole repository. */
  total: number;
  pullRequests: number;
  issues: GithubIssue[];
  /** False when the token may not read email addresses. */
  emails: boolean;
};

/** Every issue of the repository, oldest first, a page at a time. */
export async function* readIssuePages(
  reader: GithubReader,
  repository: GithubRepository,
  state: "all" | "open" | "closed",
  hooks: ReaderHooks = {},
): AsyncGenerator<IssuePage> {
  const states =
    state === "all"
      ? ["OPEN", "CLOSED"]
      : [state === "open" ? "OPEN" : "CLOSED"];
  let withEmail = true;
  let cursor: string | null = null;
  for (;;) {
    const variables = {
      owner: repository.owner,
      repo: repository.name,
      cursor,
      states,
    };
    let raw: unknown;
    try {
      raw = await ask(reader, issuesQuery(withEmail), variables, hooks);
    } catch (error) {
      if (!(error instanceof ScopeError) || !withEmail) {
        if (error instanceof ScopeError) {
          throw new ImportFailure(GITHUB_MESSAGES.refused);
        }
        throw error;
      }
      // A token without the email scope still reads issues: go on without.
      withEmail = false;
      continue;
    }
    const answer = issuesAnswer.safeParse(raw);
    if (!answer.success) throw new ImportFailure(GITHUB_MESSAGES.invalid);
    const found = answer.data.repository;
    if (!found) throw new ImportFailure(GITHUB_MESSAGES.notFound);
    yield {
      repositoryId: found.databaseId,
      nameWithOwner: found.nameWithOwner,
      total: found.issues.totalCount,
      pullRequests: found.pullRequests.totalCount,
      issues: found.issues.nodes,
      emails: withEmail,
    };
    cursor = nextCursor(found.issues.pageInfo, cursor);
    if (!cursor || found.issues.nodes.length === 0) return;
    await respectLimit(answer.data.rateLimit, hooks);
  }
}

/**
 * The comments after an issue's first page, up to the per-issue limit.
 * `truncated` says the issue has more than were read.
 */
export async function readMoreComments(
  reader: GithubReader,
  repository: GithubRepository,
  issue: GithubIssue,
  hooks: ReaderHooks = {},
): Promise<{ comments: GithubComment[]; truncated: boolean }> {
  const more: GithubComment[] = [];
  let cursor = nextCursor(issue.comments.pageInfo, null);
  let read = issue.comments.nodes.length;
  while (cursor) {
    if (read >= MAX_COMMENTS_PER_ISSUE)
      return { comments: more, truncated: true };
    const answer = commentsAnswer.safeParse(
      await ask(
        reader,
        commentsQuery,
        {
          owner: repository.owner,
          repo: repository.name,
          number: issue.number,
          cursor,
        },
        hooks,
      ),
    );
    if (!answer.success) throw new ImportFailure(GITHUB_MESSAGES.invalid);
    const page = answer.data.repository?.issue?.comments;
    // The issue was deleted or moved meanwhile: keep what was read.
    if (!page || page.nodes.length === 0) break;
    more.push(...page.nodes);
    read += page.nodes.length;
    cursor = nextCursor(page.pageInfo, cursor);
    await respectLimit(answer.data.rateLimit, hooks);
  }
  return { comments: more, truncated: false };
}
