import { and, eq, inArray } from "drizzle-orm";
import db from "../database";
import { accountTable, externalLinkTable, taskTable } from "../database/schema";
import { ImportReportBuilder } from "../import-run/report";
import type { ImportRunHandle } from "../import-run/runs";
import {
  type TaskImportItem,
  TaskImportWriter,
} from "../import-run/task-writer";
import type { ImportReport } from "../import-run/types";
import { loadJiraProject } from "../jira-import/context";
import { withJiraImportLock } from "../jira-import/lock";
import { createMemberMatcher, type ImportMember } from "../jira-import/mapping";
import type { ImportedTaskExtra } from "../jira-import/write";
import {
  createPersonMatcher,
  GITHUB_SOURCE,
  ISSUE_STATE_NAMES,
  ISSUE_STATES,
  type IssueState,
  issueKey,
  planIssue,
  stateOf,
  suggestedStatus,
} from "./plan";
import {
  type GithubComment,
  type GithubIssue,
  MAX_COMMENTS_PER_ISSUE,
  type ReaderHooks,
  readIssuePages,
  readMoreComments,
} from "./reader";
import type { GithubImportOptions } from "./schema";
import type { GithubImportSource } from "./source";

// One GitHub issue import, dry or real: a page of issues is read, planned
// and written before the next is asked for, so a repository of any size
// uses the memory of one page. Re-runs skip (or update) what an earlier run
// or the repository sync already brought in.

const BUSY =
  "Another import into this project is running. Try again when it finishes.";

export type GithubImportPermissions = {
  update: boolean;
  comments: boolean;
  cycles: boolean;
};

/** Members by the id of the GitHub account they signed in or connected with. */
async function loadGithubAccounts(members: readonly ImportMember[]) {
  const byGithubId = new Map<string, ImportMember>();
  if (members.length === 0) return byGithubId;
  const byId = new Map(members.map((member) => [member.id, member]));
  const rows = await db
    .select({
      accountId: accountTable.accountId,
      userId: accountTable.userId,
    })
    .from(accountTable)
    .where(
      and(
        eq(accountTable.providerId, "github"),
        inArray(accountTable.userId, [...byId.keys()]),
      ),
    );
  for (const row of rows) {
    const member = byId.get(row.userId);
    if (member) byGithubId.set(row.accountId, member);
  }
  return byGithubId;
}

type LinkedTask = { taskId: string; projectId: string };

/**
 * Issue number → the task the connection already links it to. The task may
 * have been moved to another project since: it still stands for the issue.
 */
async function loadLinkedTasks(
  integrationId: string,
  numbers: readonly number[],
) {
  const linked = new Map<number, LinkedTask>();
  if (numbers.length === 0) return linked;
  const rows = await db
    .select({
      externalId: externalLinkTable.externalId,
      taskId: externalLinkTable.taskId,
      projectId: taskTable.projectId,
    })
    .from(externalLinkTable)
    .innerJoin(taskTable, eq(taskTable.id, externalLinkTable.taskId))
    .where(
      and(
        eq(externalLinkTable.integrationId, integrationId),
        eq(externalLinkTable.resourceType, "issue"),
        inArray(externalLinkTable.externalId, numbers.map(String)),
      ),
    );
  for (const row of rows) {
    linked.set(Number(row.externalId), {
      taskId: row.taskId,
      projectId: row.projectId,
    });
  }
  return linked;
}

/**
 * Links a new task to its issue in the task's own transaction: the sync
 * sees the link when the task's creation is announced, and opens no second
 * issue for it.
 */
function linkToIssue(
  integrationId: string,
  issue: GithubIssue,
): ImportedTaskExtra {
  return async (tx, taskId) => {
    const [existing] = await tx
      .select({ id: externalLinkTable.id })
      .from(externalLinkTable)
      .where(
        and(
          eq(externalLinkTable.integrationId, integrationId),
          eq(externalLinkTable.resourceType, "issue"),
          eq(externalLinkTable.externalId, String(issue.number)),
        ),
      )
      .limit(1);
    if (existing) return;
    await tx.insert(externalLinkTable).values({
      taskId,
      integrationId,
      resourceType: "issue",
      externalId: String(issue.number),
      url: issue.url,
      title: issue.title,
      metadata: JSON.stringify({
        state: issue.state.toLowerCase(),
        createdFrom: "github-import",
        author: issue.author?.login,
      }),
    });
  };
}

export async function runGithubIssueImport({
  run,
  projectId,
  userId,
  source,
  options,
  permissions,
  hooks = {},
}: {
  run: ImportRunHandle;
  projectId: string;
  userId: string;
  source: GithubImportSource;
  options: GithubImportOptions;
  permissions: GithubImportPermissions;
  hooks?: ReaderHooks;
}): Promise<ImportReport> {
  const report = new ImportReportBuilder();
  run.keepReport(() => report.build());
  const project = await loadJiraProject(projectId);
  const cycles =
    options.milestonesAsCycles && project.cyclesEnabled && permissions.cycles;

  return withJiraImportLock(
    project.id,
    async () => {
      const writer = await TaskImportWriter.open({
        project,
        userId,
        source: GITHUB_SOURCE,
        mode: options.mode,
        dryRun: run.dryRun,
        report,
      });
      const people = createPersonMatcher(
        createMemberMatcher(writer.members),
        await loadGithubAccounts(writer.members),
      );
      const wantComments =
        !run.dryRun && options.importComments && permissions.comments;
      const states: Record<IssueState, number> = {
        open: 0,
        closed: 0,
        notPlanned: 0,
      };
      if (source.syncsElsewhere) {
        report.warnings.add(
          "This project syncs with another GitHub repository: every imported task also opens an issue there",
        );
      }

      let done = 0;
      let first = true;
      for await (const page of readIssuePages(
        source.reader,
        source.repository,
        options.state,
        hooks,
      )) {
        if (first) {
          first = false;
          report.detail("pullRequestsSkipped", page.pullRequests);
          if (!page.emails) {
            report.warnings.add(
              "This token can't read email addresses: people are matched by their GitHub account or name only",
            );
          }
        }
        await run.checkAccess();
        const numbers = page.issues.map((issue) => issue.number);
        const [linked, imported] = await Promise.all([
          source.linkIntegrationId
            ? loadLinkedTasks(source.linkIntegrationId, numbers)
            : new Map<number, LinkedTask>(),
          writer.imported(
            numbers.map((number) => issueKey(source.nameWithOwner, number)),
          ),
        ]);

        const items: TaskImportItem[] = [];
        for (const issue of page.issues) {
          states[stateOf(issue)] += 1;
          const key = issueKey(source.nameWithOwner, issue.number);
          const link = linked.get(issue.number);
          // A task of another project is not this import's to touch, and a
          // second task for its issue would make the sync open a new issue.
          const elsewhere = Boolean(link && link.projectId !== project.id);
          const knownTaskId =
            imported.get(key) ?? (elsewhere ? undefined : link?.taskId);
          const written =
            !elsewhere && (!knownTaskId || options.mode === "update");

          let more: GithubComment[] = [];
          if (written && wantComments && issue.comments.pageInfo.hasNextPage) {
            const rest = await readMoreComments(
              source.reader,
              source.repository,
              issue,
              hooks,
            );
            more = rest.comments;
            if (rest.truncated) {
              report.warnings.add(
                `Only the first ${MAX_COMMENTS_PER_ISSUE.toLocaleString("en-US")} comments of an issue are imported`,
                `#${issue.number}`,
              );
            }
          }
          const item = planIssue(
            issue,
            more,
            {
              repository: source.nameWithOwner,
              columns: writer.columns,
              options,
              matchAssignee: people.any,
              matchAuthor: people.verified,
              commentsAllowed: permissions.comments,
              cycles,
              linked: Boolean(source.linkIntegrationId),
            },
            report.warnings,
          );
          if (run.dryRun && options.importComments && permissions.comments) {
            // A check counts comments without reading past the first page.
            item.details = {
              ...item.details,
              comments: Math.max(
                0,
                issue.comments.totalCount - item.planned.comments.length,
              ),
            };
          }
          items.push({
            ...item,
            knownTaskId,
            skipReason: elsewhere
              ? "Its task was moved to another project"
              : undefined,
            extra: source.linkIntegrationId
              ? linkToIssue(source.linkIntegrationId, issue)
              : undefined,
          });
        }
        await writer.write(items);
        done += page.issues.length;
        run.progress(done, Math.max(page.total, done));
      }

      report.mapping = {
        statuses: ISSUE_STATES.filter((state) => states[state] > 0).map(
          (state) => ({
            name: ISSUE_STATE_NAMES[state],
            category: state,
            count: states[state],
            suggestedStatus: suggestedStatus(state, writer.columns),
          }),
        ),
        priorities: [],
        available: {
          update: permissions.update,
          comments: permissions.comments,
          cycles: project.cyclesEnabled && permissions.cycles,
          modules: false,
        },
      };
      return report.build();
    },
    BUSY,
  );
}
