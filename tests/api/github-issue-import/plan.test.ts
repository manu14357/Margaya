import { describe, expect, it } from "vitest";
import {
  createPersonMatcher,
  type GithubPlanContext,
  issueKey,
  planIssue,
  stateOf,
  suggestedStatus,
} from "../../../apps/api/src/github-issue-import/plan";
import { createMemberMatcher } from "../../../apps/api/src/jira-import/mapping";
import { WarningLog } from "../../../apps/api/src/jira-import/warnings";
import { comment, issue } from "./fixtures";

const columns = [
  { slug: "to-do", name: "To Do", group: "unstarted" },
  { slug: "in-progress", name: "In Progress", group: "started" },
  { slug: "done", name: "Done", group: "completed" },
  { slug: "dropped", name: "Dropped", group: "cancelled" },
] as const;

const ada = { id: "u-ada", name: "Ada Lovelace", email: "ada@example.com" };
const ben = { id: "u-ben", name: "ben-k", email: "ben@example.com" };
const cara = { id: "u-cara", name: "Cara", email: "cara@example.com" };

const people = createPersonMatcher(
  createMemberMatcher([ada, ben, cara]),
  new Map([["4242", cara]]),
);

function context(
  overrides: Partial<GithubPlanContext> = {},
): GithubPlanContext {
  return {
    repository: "Studio-North/website",
    columns,
    options: {
      state: "all",
      mode: "skip",
      importComments: true,
      milestonesAsCycles: true,
    },
    matchAssignee: people.any,
    matchAuthor: people.verified,
    commentsAllowed: true,
    cycles: true,
    linked: false,
    ...overrides,
  };
}

describe("planIssue", () => {
  it("turns an open issue into a task with its dates and origin", () => {
    const warnings = new WarningLog();
    const item = planIssue(issue(), [], context(), warnings);
    expect(item.ref).toBe("#12");
    expect(item.key).toBe("studio-north/website#12");
    expect(item.planned).toMatchObject({
      title: "Fix the footer",
      status: "to-do",
      priority: "no-priority",
      assigneeIds: [],
      labels: [],
      cycleName: null,
      resolvedAt: null,
    });
    expect(item.planned.createdAt?.toISOString()).toBe(
      "2026-10-01T08:00:00.000Z",
    );
    expect(item.planned.description).toBe(
      [
        "The footer overlaps the form.",
        "_Opened on GitHub by @a-contributor._",
        "_Imported from [Studio-North/website#12](https://github.com/studio-north/website/issues/12)._",
      ].join("\n\n"),
    );
    expect(warnings.list()).toEqual([]);
  });

  it("maps closed states to columns, and lets the status map win", () => {
    const closed = issue({
      state: "CLOSED",
      stateReason: "COMPLETED",
      closedAt: "2026-10-04T08:00:00Z",
    });
    const dropped = issue({ state: "CLOSED", stateReason: "NOT_PLANNED" });
    expect(stateOf(closed)).toBe("closed");
    expect(stateOf(dropped)).toBe("notPlanned");
    expect(suggestedStatus("closed", columns)).toBe("done");
    expect(suggestedStatus("notPlanned", columns)).toBe("dropped");
    // No cancelled column: not planned falls back to a completed one.
    expect(suggestedStatus("notPlanned", columns.slice(0, 3))).toBe("done");

    const plan = (value: typeof closed, ctx = context()) =>
      planIssue(value, [], ctx, new WarningLog()).planned;
    expect(plan(closed).status).toBe("done");
    expect(plan(closed).resolvedAt?.toISOString()).toBe(
      "2026-10-04T08:00:00.000Z",
    );
    expect(plan(dropped).status).toBe("dropped");
    const mapped = context({
      options: {
        ...context().options,
        statusMap: { open: "in-progress", closed: "planned" },
      },
    });
    expect(plan(issue(), mapped).status).toBe("in-progress");
    expect(plan(closed, mapped).status).toBe("planned");
    expect(plan(dropped, mapped).status).toBe("dropped");
  });

  it("reads the sync's status and priority labels and keeps the others", () => {
    const item = planIssue(
      issue({
        labels: {
          totalCount: 5,
          nodes: [
            { name: "bug" },
            { name: "status:in-progress" },
            { name: "priority:high" },
            { name: " bug " },
            { name: "x".repeat(80) },
          ],
        },
      }),
      [],
      context(),
      new WarningLog(),
    );
    expect(item.planned.status).toBe("in-progress");
    expect(item.planned.priority).toBe("high");
    expect(item.planned.labels).toEqual(["bug", "x".repeat(50)]);
  });

  it("ignores a status label that names no column", () => {
    const item = planIssue(
      issue({
        labels: { totalCount: 1, nodes: [{ name: "status:somewhere" }] },
      }),
      [],
      context(),
      new WarningLog(),
    );
    expect(item.planned.status).toBe("to-do");
  });

  it("matches people by GitHub account, email and name, and names the rest", () => {
    const warnings = new WarningLog();
    const item = planIssue(
      issue({
        author: {
          __typename: "User",
          login: "ada-l",
          email: "Ada@Example.com",
        },
        assignees: {
          nodes: [
            { login: "someone-else", databaseId: 4242 },
            { login: "ben-k" },
            { login: "ghost_user", name: "Nobody *Here*" },
            { login: "cara-again", databaseId: 4242 },
          ],
        },
      }),
      [],
      context(),
      warnings,
    );
    expect(item.planned.assigneeIds).toEqual(["u-cara", "u-ben"]);
    expect(item.planned.assigneeId).toBe("u-cara");
    expect(item.planned.reporterId).toBe("u-ada");
    expect(item.unmatched).toEqual(["@ghost_user"]);
    expect(item.planned.description).toContain(
      "_Assigned on GitHub to @ghost\\_user (no matching workspace member)._",
    );
    expect(item.planned.description).not.toContain("Opened on GitHub");
    expect(warnings.list()).toHaveLength(1);
  });

  it("names a member as the creator only on GitHub's word", () => {
    const plan = (author: Parameters<typeof issue>[0]) =>
      planIssue(issue(author), [], context(), new WarningLog()).planned;
    // A connected account and a public email are GitHub's word.
    expect(
      plan({ author: { login: "whoever", databaseId: 4242 } }).reporterId,
    ).toBe("u-cara");
    expect(
      plan({ author: { login: "whoever", email: "ben@example.com" } })
        .reporterId,
    ).toBe("u-ben");
    // A login or a profile name anyone can pick is not.
    for (const author of [
      { login: "ben-k" },
      { login: "x", name: "Ada Lovelace" },
      { login: "x", name: "Mallory <ada@example.com>" },
      { login: "x", email: "Mallory <ada@example.com>" },
    ]) {
      const planned = plan({ author });
      expect(planned.reporterId, JSON.stringify(author)).toBeNull();
      expect(planned.description).toContain("Opened on GitHub by @");
    }
    // The same names still assign: assigning claims nothing.
    expect(
      plan({ assignees: { nodes: [{ login: "x", name: "Ada Lovelace" }] } })
        .assigneeIds,
    ).toEqual(["u-ada"]);
  });

  it("turns a milestone into a cycle, or names it when cycles are out", () => {
    const withMilestone = issue({ milestone: { title: " Launch " } });
    const asCycle = planIssue(withMilestone, [], context(), new WarningLog());
    expect(asCycle.planned.cycleName).toBe("Launch");
    expect(asCycle.details?.milestones).toBe(1);
    expect(asCycle.planned.description).not.toContain("Milestone");

    const warnings = new WarningLog();
    const asText = planIssue(
      withMilestone,
      [],
      context({ cycles: false }),
      warnings,
    );
    expect(asText.planned.cycleName).toBeNull();
    expect(asText.details?.milestones).toBe(0);
    expect(asText.planned.description).toContain("_Milestone: Launch._");
    expect(warnings.list()[0]?.message).toContain("Milestones are named");
  });

  it("keeps comments with author and time, without bots and empty ones", () => {
    const first = [
      comment("Looks good", "a-reviewer", 1),
      { ...comment("Deployed", "release[bot]", 2) },
      comment("   ", "a-reviewer", 3),
    ];
    const item = planIssue(
      issue({
        comments: {
          totalCount: 4,
          pageInfo: { hasNextPage: true, endCursor: "30" },
          nodes: first,
        },
      }),
      [comment("One more", "ada-l", 4)],
      context(),
      new WarningLog(),
    );
    expect(
      item.planned.comments.map((entry) => [entry.author, entry.content]),
    ).toEqual([
      ["a-reviewer", "Looks good"],
      ["ada-l", "One more"],
    ]);
    expect(item.planned.comments[0]?.createdAt?.toISOString()).toBe(
      "2026-11-02T10:00:00.000Z",
    );
    const hashes = item.planned.comments.map((entry) => entry.hash);
    expect(new Set(hashes).size).toBe(2);
  });

  it("leaves comments out without the right to name their authors", () => {
    const warnings = new WarningLog();
    const withComments = issue({
      comments: {
        totalCount: 1,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [comment("Looks good")],
      },
    });
    const refused = planIssue(
      withComments,
      [],
      context({ commentsAllowed: false }),
      warnings,
    );
    expect(refused.planned.comments).toEqual([]);
    expect(warnings.list()[0]?.message).toContain("Comments skipped");

    const off = planIssue(
      withComments,
      [],
      context({
        options: { ...context().options, importComments: false },
      }),
      new WarningLog(),
    );
    expect(off.planned.comments).toEqual([]);
  });

  it("writes no origin link for a task linked to its issue", () => {
    const item = planIssue(
      issue({ author: null, body: null }),
      [],
      context({ linked: true }),
      new WarningLog(),
    );
    expect(item.planned.description).toBe("");
  });

  it("keys issues by repository and number, whatever the case", () => {
    expect(issueKey("Studio-North/Website", 7)).toBe("studio-north/website#7");
  });
});
