import { and, eq, sql } from "drizzle-orm";
import { activityTable } from "../database/schema";
import { ImportReportBuilder } from "../import-run/report";
import type { ImportRunHandle } from "../import-run/runs";
import {
  type TaskImportItem,
  TaskImportWriter,
} from "../import-run/task-writer";
import type { ImportReport } from "../import-run/types";
import type { ReceivedUpload } from "../import-run/upload";
import {
  IMPORTED_ACTIVITY,
  JIRA_SOURCE,
  loadEstimateLookup,
  loadJiraProject,
} from "../jira-import/context";
import type { JiraIssue } from "../jira-import/issues";
import { withJiraImportLock } from "../jira-import/lock";
import {
  createMemberMatcher,
  suggestPriority,
  suggestStatus,
} from "../jira-import/mapping";
import {
  attachmentNote,
  type PlanContext,
  planIssue,
  planRelations,
} from "../jira-import/plan";
import type { JiraPermissions } from "../jira-import/preview";
import {
  type ImportedTaskExtra,
  JIRA_IMPORT_SOURCE,
} from "../jira-import/write";
import type { JiraExportIssue, JiraHistoryEntry, ReadNotes } from "./issue";
import { linksByIssue, openExport } from "./read";
import type { JiraExportOptions } from "./schema";

// One import of a JSON or XML export, dry or real. The file is read from
// disk a batch of issues at a time; each batch is planned and written
// before the next is read, so the file's size never sits in memory. Only
// what links issues to each other (key, id, parent, links) is kept to the
// end, where sub-tasks and links are written.

const BUSY =
  "Another import into this project is running. Try again when it finishes.";
/** Distinct statuses and priorities listed for the mapping step. */
const MAX_MAPPING_NAMES = 500;
/** Issues whose parent and links are remembered for the last step. */
const MAX_LINKED_ISSUES = 200_000;
const HISTORY_INSERT_ROWS = 500;
/** The eventData field holding a history entry's hash, for re-import dedup. */
const HISTORY_HASH_FIELD = "importHistory";

type LinkedIssue = Pick<JiraIssue, "key" | "id" | "parent" | "links">;

function historyLine(entry: JiraHistoryEntry) {
  return `${entry.field}: ${entry.from || "—"} → ${entry.to || "—"}`;
}

/**
 * Writes an issue's change history in the task's transaction. Each entry is
 * an activity row of the importers' kind, never one of the built-in change
 * kinds: the feed shows it as imported, under its original author's name
 * and time, and a re-run adds only the entries it has not written before.
 */
function writeHistory(
  history: readonly JiraHistoryEntry[],
  userId: string,
  written: (count: number) => void,
): ImportedTaskExtra {
  return async (tx, taskId) => {
    const existing = await tx
      .select({
        hash: sql<
          string | null
        >`${activityTable.eventData}->>${HISTORY_HASH_FIELD}`,
      })
      .from(activityTable)
      .where(
        and(
          eq(activityTable.taskId, taskId),
          eq(activityTable.type, IMPORTED_ACTIVITY),
          eq(activityTable.externalSource, JIRA_SOURCE),
        ),
      );
    const seen = new Set(existing.map((row) => row.hash));
    const fresh = history.filter((entry) => {
      if (seen.has(entry.hash)) return false;
      seen.add(entry.hash);
      return true;
    });
    for (let from = 0; from < fresh.length; from += HISTORY_INSERT_ROWS) {
      await tx.insert(activityTable).values(
        fresh.slice(from, from + HISTORY_INSERT_ROWS).map((entry) => ({
          taskId,
          type: IMPORTED_ACTIVITY,
          userId,
          content: historyLine(entry),
          externalUserName: entry.author || null,
          externalSource: JIRA_SOURCE,
          eventData: {
            source: JIRA_SOURCE,
            history: { field: entry.field, from: entry.from, to: entry.to },
            [HISTORY_HASH_FIELD]: entry.hash,
          },
          ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
        })),
      );
    }
    written(fresh.length);
  };
}

class NameCounts {
  private readonly counts = new Map<string, number>();
  readonly facts = new Map<string, string>();

  add(name: string, fact = "") {
    if (!name) return;
    const known = this.counts.get(name);
    if (known === undefined && this.counts.size >= MAX_MAPPING_NAMES) return;
    this.counts.set(name, (known ?? 0) + 1);
    if (fact && !this.facts.has(name)) this.facts.set(name, fact);
  }

  list() {
    return [...this.counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }
}

const TRUNCATED = {
  comments: "Only the first 1,000 comments of an issue are imported",
  history: "Only the first 1,000 history entries of an issue are imported",
  attachments: "Only the first 200 attachments of an issue are listed",
} as const;

const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function runJiraExportImport({
  run,
  upload,
  projectId,
  userId,
  options,
  permissions,
}: {
  run: ImportRunHandle;
  upload: Pick<ReceivedUpload, "path" | "size">;
  projectId: string;
  userId: string;
  options: JiraExportOptions;
  permissions: JiraPermissions;
}): Promise<ImportReport> {
  const report = new ImportReportBuilder();
  run.keepReport(() => report.build());
  const project = await loadJiraProject(projectId);

  return withJiraImportLock(
    project.id,
    async () => {
      const [writer, estimate] = await Promise.all([
        TaskImportWriter.open({
          project,
          userId,
          source: JIRA_IMPORT_SOURCE,
          mode: options.mode,
          dryRun: run.dryRun,
          report,
        }),
        loadEstimateLookup(project),
      ]);
      const matchMember = createMemberMatcher(writer.members);
      const context: PlanContext = {
        columns: writer.columns,
        options,
        matchMember,
        estimate: { enabled: project.estimatesEnabled, ...estimate },
        cyclesOn: project.cyclesEnabled,
        modulesOn: project.modulesEnabled,
        commentsAllowed: permissions.comments,
      };
      const notes: ReadNotes = {
        truncated: (what) => report.warnings.add(TRUNCATED[what]),
      };
      const statuses = new NameCounts();
      const priorities = new NameCounts();
      const linked: LinkedIssue[] = [];

      const toItem = (issue: JiraExportIssue): TaskImportItem => {
        const planned = planIssue(issue, context, report.warnings);
        if (issue.markdown) {
          // Already Markdown: the wiki markup conversion must not touch it.
          planned.description = [issue.description, attachmentNote(issue)]
            .filter(Boolean)
            .join("\n\n");
          planned.comments = planned.comments.map((comment, index) => ({
            ...comment,
            content: issue.comments[index]?.body ?? comment.content,
          }));
        }
        for (const bad of issue.badDates) {
          report.warnings.add("Unreadable dates are skipped", bad);
        }
        if (!issue.key) {
          report.warnings.add(
            "Issues without a key can't be matched on a later re-import",
          );
        }
        let history: readonly JiraHistoryEntry[] = [];
        if (issue.history.length > 0 && options.importHistory) {
          if (permissions.comments) history = issue.history;
          else {
            report.warnings.add(
              "History skipped: importing its authors needs the Manage workspace settings permission",
            );
          }
        }
        const unmatched = [
          issue.assignee && !planned.assigneeId ? issue.assignee : "",
          issue.reporter && !planned.reporterId ? issue.reporter : "",
        ].filter(Boolean);
        return {
          ref: issue.key || `#${issue.line}`,
          key: issue.key,
          planned,
          unmatched,
          details: {
            attachments: issue.attachments.length,
            // A check counts what a real run would write at most.
            ...(run.dryRun ? { history: history.length } : {}),
          },
          extra:
            history.length > 0
              ? writeHistory(history, userId, (count) =>
                  report.detail("history", count),
                )
              : undefined,
        };
      };

      const reader = await openExport(upload.path, notes);
      let done = 0;
      for await (const batch of reader.batches) {
        await run.checkAccess();
        for (const issue of batch.issues) {
          statuses.add(issue.status, issue.statusCategory);
          priorities.add(issue.priority);
          // Every issue: one without links of its own may be another's parent.
          if (linked.length < MAX_LINKED_ISSUES && issue.key) {
            linked.push({
              key: issue.key,
              id: issue.id,
              parent: issue.parent,
              links: issue.links,
            });
          }
        }
        await writer.write(batch.issues.map(toItem));
        done += batch.issues.length;
        // How many issues the file holds is not known until its end.
        run.progress(done, null);
        await pause();
      }

      // Links a JSON file lists apart from its issues, by issue id.
      const loose = linksByIssue(reader.looseLinks);
      if (loose.size > 0) {
        const keyById = new Map(linked.map((issue) => [issue.id, issue.key]));
        for (const issue of linked) {
          for (const entry of loose.get(issue.id) ?? []) {
            const target = keyById.get(entry.target) ?? entry.target;
            if (entry.parent) issue.parent = target;
            else if (entry.link) {
              issue.links = [...issue.links, { ...entry.link, key: target }];
            }
          }
        }
      }
      await writer.relate(planRelations(linked));
      run.progress(done, done);

      report.mapping = {
        statuses: statuses.list().map(({ name, count }) => ({
          name,
          count,
          category: statuses.facts.get(name) ?? null,
          suggestedStatus: suggestStatus(
            name,
            statuses.facts.get(name) ?? "",
            writer.columns,
          ),
        })),
        priorities: priorities.list().map(({ name, count }) => ({
          name,
          count,
          suggestedPriority: suggestPriority(name),
        })),
        available: {
          update: permissions.update,
          comments: permissions.comments,
          cycles: project.cyclesEnabled && permissions.cycles,
          modules: project.modulesEnabled && permissions.modules,
        },
      };
      return report.build();
    },
    BUSY,
  );
}
