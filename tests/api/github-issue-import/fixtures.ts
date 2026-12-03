import type {
  GithubComment,
  GithubIssue,
} from "../../../apps/api/src/github-issue-import/reader";

// Issues as the reader hands them on, written for these tests.

export function comment(
  body: string,
  login = "a-reviewer",
  index = 1,
): GithubComment {
  return {
    body,
    url: `https://github.com/studio-north/website/issues/1#issuecomment-${index}`,
    createdAt: "2026-11-02T10:00:00Z",
    author: { __typename: "User", login },
  };
}

export function issue(overrides: Partial<GithubIssue> = {}): GithubIssue {
  return {
    number: 12,
    title: "Fix the footer",
    body: "The footer overlaps the form.",
    url: "https://github.com/studio-north/website/issues/12",
    state: "OPEN",
    stateReason: null,
    createdAt: "2026-10-01T08:00:00Z",
    updatedAt: "2026-10-05T08:00:00Z",
    closedAt: null,
    author: { __typename: "User", login: "a-contributor", databaseId: 900 },
    milestone: null,
    labels: { totalCount: 0, nodes: [] },
    assignees: { nodes: [] },
    comments: {
      totalCount: 0,
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: [],
    },
    ...overrides,
  };
}
