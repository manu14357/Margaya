import { commentHash } from "../external-import/types";
import type { TaskImportItem } from "../import-run/task-writer";
import {
  type ImportColumn,
  type ImportMember,
  PLANNED,
  suggestStatus,
} from "../jira-import/mapping";
import type { PlannedComment } from "../jira-import/plan";
import type { WarningLog } from "../jira-import/warnings";
import {
  extractIssuePriority,
  extractIssueStatus,
} from "../plugins/github/utils/extract-priority";
import type { GithubComment, GithubIssue, GithubPerson } from "./reader";
import type { GithubImportOptions } from "./schema";

// The pure half of the import: what one GitHub issue becomes, before any
// write.

const MAX_TITLE = 500;
const MAX_LABEL_NAME = 50;
const MAX_EXTERNAL_NAME = 120;

export const GITHUB_SOURCE = { id: "github", label: "GitHub" } as const;

export const ISSUE_STATES = ["open", "closed", "notPlanned"] as const;
export type IssueState = (typeof ISSUE_STATES)[number];

/** How the mapping step and the report name each state. */
export const ISSUE_STATE_NAMES: Record<IssueState, string> = {
  open: "Open",
  closed: "Closed",
  notPlanned: "Closed as not planned",
};

export type GithubPlanContext = {
  /** `owner/name`, as GitHub writes it now. */
  repository: string;
  columns: readonly ImportColumn[];
  options: GithubImportOptions;
  /** Who a task is assigned to: any match will do. */
  matchAssignee: (person: GithubPerson) => ImportMember | null;
  /**
   * Who a task says it was created by: only a match GitHub vouches for.
   * A profile name is free text, and must not put words in a member's
   * mouth.
   */
  matchAuthor: (person: GithubPerson) => ImportMember | null;
  commentsAllowed: boolean;
  /** Milestones become cycles: the option, the feature and the right. */
  cycles: boolean;
  /** The task is linked to its issue, so the description needs no link. */
  linked: boolean;
};

export function issueKey(repository: string, number: number) {
  return `${repository.toLowerCase()}#${number}`;
}

export function stateOf(issue: GithubIssue): IssueState {
  if (issue.state === "OPEN") return "open";
  return issue.stateReason === "NOT_PLANNED" ||
    issue.stateReason === "DUPLICATE"
    ? "notPlanned"
    : "closed";
}

export function suggestedStatus(
  state: IssueState,
  columns: readonly ImportColumn[],
) {
  if (state === "open") return suggestStatus("open", "unstarted", columns);
  if (state === "closed") return suggestStatus("closed", "completed", columns);
  return suggestStatus("cancelled", "cancelled", columns);
}

function statusFor(issue: GithubIssue, context: GithubPlanContext): string {
  // A status label written by the repository sync names the column itself.
  const labelled = extractIssueStatus(issue.labels.nodes);
  if (
    labelled &&
    (labelled === PLANNED ||
      context.columns.some((column) => column.slug === labelled))
  ) {
    return labelled;
  }
  const state = stateOf(issue);
  return (
    context.options.statusMap?.[state] ||
    suggestedStatus(state, context.columns)
  );
}

function isBot(person: GithubPerson | null) {
  return person?.__typename === "Bot" || person?.login.endsWith("[bot]");
}

function escapeMarkdown(value: string) {
  return value.replace(/([\\`*_[\]<>#])/g, "\\$1");
}

function planComments(comments: readonly GithubComment[]): PlannedComment[] {
  return comments
    .filter((comment) => !isBot(comment.author) && comment.body.trim())
    .map((comment) => ({
      hash: commentHash([comment.url]),
      createdAt: new Date(comment.createdAt),
      author: (comment.author?.login ?? "GitHub user").slice(
        0,
        MAX_EXTERNAL_NAME,
      ),
      content: comment.body,
    }));
}

export function planIssue(
  issue: GithubIssue,
  moreComments: readonly GithubComment[],
  context: GithubPlanContext,
  warnings: WarningLog,
): TaskImportItem {
  const { options } = context;
  const ref = `#${issue.number}`;

  const assigneeIds: string[] = [];
  const unmatched: string[] = [];
  for (const person of issue.assignees.nodes) {
    const member = context.matchAssignee(person);
    if (!member) unmatched.push(`@${person.login}`);
    else if (!assigneeIds.includes(member.id)) assigneeIds.push(member.id);
  }
  const reporter =
    issue.author && !isBot(issue.author)
      ? context.matchAuthor(issue.author)
      : null;

  // What has no place on the task stays readable in its description.
  const notes: string[] = [];
  if (unmatched.length > 0) {
    notes.push(
      `Assigned on GitHub to ${unmatched.map(escapeMarkdown).join(", ")} (no matching workspace member).`,
    );
    warnings.add(
      "People without a matching workspace member are left unassigned and named in the description",
    );
  }
  if (issue.author && !reporter) {
    notes.push(`Opened on GitHub by @${escapeMarkdown(issue.author.login)}.`);
  }
  const milestone = issue.milestone?.title.trim() ?? "";
  if (milestone && !context.cycles) {
    notes.push(`Milestone: ${escapeMarkdown(milestone)}.`);
    if (options.milestonesAsCycles) {
      warnings.add(
        "Milestones are named in the description: cycles are off for this project, or you may not create them",
      );
    }
  }
  if (!context.linked) {
    notes.push(`Imported from [${context.repository}${ref}](${issue.url}).`);
  }
  const description = [
    (issue.body ?? "").trim(),
    notes.map((note) => `_${note}_`).join("\n\n"),
  ]
    .filter(Boolean)
    .join("\n\n");

  let comments: PlannedComment[] = [];
  const total = issue.comments.totalCount;
  if (total > 0 && options.importComments) {
    if (!context.commentsAllowed) {
      warnings.add(
        "Comments skipped: importing comment authors needs the Manage workspace settings permission",
      );
    } else {
      comments = planComments([...issue.comments.nodes, ...moreComments]);
    }
  }

  const labels = [
    ...new Set(
      issue.labels.nodes
        .map((label) => label.name.trim())
        .filter(
          (name) =>
            name &&
            !name.startsWith("priority:") &&
            !name.startsWith("status:"),
        )
        .map((name) => name.slice(0, MAX_LABEL_NAME)),
    ),
  ];
  if (issue.labels.totalCount > issue.labels.nodes.length) {
    warnings.add("Only the first 30 labels of an issue are imported", ref);
  }

  return {
    ref,
    key: issueKey(context.repository, issue.number),
    unmatched,
    details: {
      milestones: milestone && context.cycles ? 1 : 0,
    },
    planned: {
      title: issue.title.trim().slice(0, MAX_TITLE),
      description,
      status: statusFor(issue, context),
      priority: extractIssuePriority(issue.labels.nodes) ?? "no-priority",
      assigneeId: assigneeIds[0] ?? null,
      assigneeIds,
      reporterId: reporter?.id ?? null,
      labels,
      dueDate: null,
      createdAt: new Date(issue.createdAt),
      updatedAt: new Date(issue.updatedAt),
      resolvedAt: issue.closedAt ? new Date(issue.closedAt) : null,
      estimatePointId: null,
      cycleName: milestone && context.cycles ? milestone.slice(0, 100) : null,
      moduleNames: [],
      comments,
    },
  };
}

const EMAIL = /^[^\s<>@]+@[^\s<>@]+$/;

/**
 * Matches a GitHub person to a member. `verified` takes what GitHub vouches
 * for: the GitHub account a member signed in or connected with, then the
 * profile's public email (GitHub only shows an address its owner has
 * confirmed). `any` also takes the login or the profile name as a unique
 * member name.
 */
export function createPersonMatcher(
  matchMember: (value: string) => ImportMember | null,
  byGithubId: ReadonlyMap<string, ImportMember>,
) {
  const verified = (person: GithubPerson): ImportMember | null => {
    const linked = person.databaseId
      ? byGithubId.get(String(person.databaseId))
      : undefined;
    if (linked) return linked;
    const email = person.email?.trim() ?? "";
    return EMAIL.test(email) ? matchMember(email) : null;
  };
  const any = (person: GithubPerson): ImportMember | null =>
    verified(person) ??
    matchMember(person.login) ??
    (person.name ? matchMember(person.name) : null);
  return { verified, any };
}
