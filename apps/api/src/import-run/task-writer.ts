import { and, asc, eq, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { ColumnGroup } from "../column/groups";
import db from "../database";
import { columnTable } from "../database/schema";
import {
  type JiraProject,
  loadImportedKeys,
  loadMembers,
} from "../jira-import/context";
import {
  ensureCycles,
  ensureModules,
  ensureWorkspaceLabels,
  lookupId,
} from "../jira-import/groups";
import type { ImportMember } from "../jira-import/mapping";
import type { PlannedRelation, PlannedTask } from "../jira-import/plan";
import {
  createImportedTask,
  type ImportedTaskExtra,
  type ImportSource,
  type ImportTarget,
  type ResolvedStatus,
  updateImportedTask,
} from "../jira-import/write";
import {
  loadImportFacts,
  MAX_IMPORT_TASKS,
  planImportExtras,
} from "../task/import-extras";
import { PLANNED_STATUS, taskGroupOf } from "../task/scope";
import createTaskRelation from "../task-relation/controllers/create-task-relation";
import { ImportFailure } from "./failure";
import type { ImportReportBuilder } from "./report";

// Writes the tasks of a background import, batch by batch, through the
// file importers' writer: one transaction per task, so a failing item is
// reported and the others still import. A dry run goes through the same
// decisions (imported before, no title, twice in the source) and writes
// nothing.

const RELATION_EXISTS = "This relation already exists";
const MAX_UNEXPECTED_FAILURES = 20;

export type BoardColumn = {
  id: string;
  slug: string;
  name: string;
  group: ColumnGroup;
};

export type TaskImportItem = {
  /** How the report names the item: an issue number or key. */
  ref: string;
  /** The source's own id; a re-run finds the task through it. */
  key: string;
  planned: PlannedTask;
  /** People of the item with no matching member. */
  unmatched: readonly string[];
  /** A task that already stands for the item, found another way. */
  knownTaskId?: string;
  /** Leave the item alone whatever the mode, and say why in the report. */
  skipReason?: string;
  /** What comes along, for the report: "history", "attachments"… */
  details?: Record<string, number>;
  extra?: ImportedTaskExtra;
};

export const IMPORT_TASK_LIMIT_REACHED = `An import writes at most ${MAX_IMPORT_TASKS.toLocaleString("en-US")} tasks. Run it again to continue: what was imported is skipped.`;

export async function loadBoardColumns(
  projectId: string,
): Promise<BoardColumn[]> {
  return db
    .select({
      id: columnTable.id,
      slug: columnTable.slug,
      name: columnTable.name,
      group: columnTable.group,
    })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, projectId),
        ne(columnTable.group, "triage"),
      ),
    )
    .orderBy(asc(columnTable.position));
}

export class TaskImportWriter {
  private readonly taskByKey = new Map<string, string>();
  private written = 0;
  private unexpected = 0;

  private constructor(
    private readonly input: {
      project: JiraProject;
      userId: string;
      source: ImportSource;
      mode: "skip" | "update";
      dryRun: boolean;
      report: ImportReportBuilder;
    },
    readonly columns: readonly BoardColumn[],
    readonly members: readonly ImportMember[],
  ) {}

  static async open(input: {
    project: JiraProject;
    userId: string;
    source: ImportSource;
    mode: "skip" | "update";
    dryRun: boolean;
    report: ImportReportBuilder;
  }) {
    const [columns, members] = await Promise.all([
      loadBoardColumns(input.project.id),
      loadMembers(input.project.workspaceId),
    ]);
    return new TaskImportWriter(input, columns, members);
  }

  private resolveStatus(slug: string): ResolvedStatus {
    const column = this.columns.find((candidate) => candidate.slug === slug);
    if (column) {
      return {
        status: column.slug,
        columnId: column.id,
        group: taskGroupOf(column.slug, column),
      };
    }
    if (slug !== PLANNED_STATUS) {
      this.input.report.warnings.add(
        "Unknown columns in the status mapping go to the backlog",
        slug,
      );
    }
    return {
      status: PLANNED_STATUS,
      columnId: null,
      group: taskGroupOf(PLANNED_STATUS, null),
    };
  }

  /** Keys of `keys` imported into the project before, with their task. */
  imported(keys: readonly string[]) {
    return loadImportedKeys(this.input.project.id, keys, this.input.source.id);
  }

  async write(items: readonly TaskImportItem[]) {
    const { project, userId, source, mode, dryRun, report } = this.input;
    const imported = await this.imported(items.map((item) => item.key));
    const target: ImportTarget = {
      projectId: project.id,
      workspaceId: project.workspaceId,
      userId,
      source,
    };

    // Decide first, so shared names are created for written items only.
    const todo: Array<{ item: TaskImportItem; existingId?: string }> = [];
    for (const item of items) {
      const title = item.planned.title || item.ref;
      if (item.skipReason) {
        report.add("skipped", item.ref, title, item.skipReason);
        continue;
      }
      if (item.key && this.taskByKey.has(item.key)) {
        report.add("failed", item.ref, title, "Appears twice in the source");
        continue;
      }
      const existingId =
        item.knownTaskId ?? (item.key ? imported.get(item.key) : undefined);
      if (existingId && mode === "skip") {
        report.add("skipped", item.ref, title, "Imported before");
        if (item.key) this.taskByKey.set(item.key, existingId);
        continue;
      }
      if (!item.planned.title) {
        report.add("failed", item.ref, item.ref, "It has no title");
        continue;
      }
      if (this.written >= MAX_IMPORT_TASKS) {
        throw new ImportFailure(IMPORT_TASK_LIMIT_REACHED);
      }
      this.written += 1;
      todo.push({ item, existingId });
    }

    const count = (item: TaskImportItem) => {
      for (const person of item.unmatched) report.unmatchedPerson(person);
      report.detail("labels", item.planned.labels.length);
      for (const [name, value] of Object.entries(item.details ?? {})) {
        report.detail(name, value);
      }
    };

    if (dryRun) {
      for (const { item, existingId } of todo) {
        report.add(
          existingId ? "updated" : "created",
          item.ref,
          item.planned.title,
        );
        count(item);
        report.detail("comments", item.planned.comments.length);
        if (item.key) this.taskByKey.set(item.key, existingId ?? "");
      }
      return;
    }

    const cycleIds = await ensureCycles(
      todo.flatMap(({ item }) => item.planned.cycleName ?? []),
      project,
      userId,
      report.warnings,
    );
    const moduleIds = await ensureModules(
      todo.flatMap(({ item }) => item.planned.moduleNames),
      project,
      userId,
      report.warnings,
    );
    await ensureWorkspaceLabels(
      todo.flatMap(({ item }) => item.planned.labels),
      project.workspaceId,
    );
    const extrasInputs = todo.map(({ item: { planned } }) => ({
      labels: planned.labels,
      cycleId: planned.cycleName
        ? (lookupId(cycleIds, planned.cycleName) ?? undefined)
        : undefined,
      moduleIds: planned.moduleNames.flatMap(
        (name) => lookupId(moduleIds, name) ?? [],
      ),
      estimatePointId: planned.estimatePointId ?? undefined,
    }));
    const facts = await loadImportFacts(project, extrasInputs);

    for (const [index, { item, existingId }] of todo.entries()) {
      const { planned } = item;
      const extras = planImportExtras(extrasInputs[index] ?? {}, facts);
      const status = this.resolveStatus(planned.status);
      try {
        if (existingId) {
          const updated = await updateImportedTask({
            target,
            taskId: existingId,
            planned,
            status,
            extras,
            extra: item.extra,
          });
          if (!updated) {
            report.add(
              "failed",
              item.ref,
              planned.title,
              "The task imported before is gone",
            );
            continue;
          }
          report.add("updated", item.ref, planned.title);
          report.detail("comments", updated.comments);
          if (item.key) this.taskByKey.set(item.key, existingId);
        } else {
          const created = await createImportedTask({
            target,
            key: item.key,
            planned,
            status,
            extras,
            extra: item.extra,
          });
          report.add("created", item.ref, planned.title);
          report.detail("comments", created.comments);
          if (item.key) this.taskByKey.set(item.key, created.taskId);
        }
        count(item);
        for (const warning of extras.warnings) report.warnings.add(warning);
      } catch (error) {
        if (error instanceof HTTPException && error.status >= 500) throw error;
        if (!(error instanceof HTTPException)) {
          // Something is broken rather than one item being odd: stop.
          this.unexpected += 1;
          if (this.unexpected > MAX_UNEXPECTED_FAILURES) throw error;
          console.error(
            `imports: an item of ${source.id} could not be written`,
            error,
          );
        }
        report.add(
          "failed",
          item.ref,
          planned.title,
          error instanceof HTTPException
            ? error.message
            : "It could not be written",
        );
      }
    }
  }

  /** Sub-tasks and links, once the tasks of both ends exist. */
  async relate(relations: readonly PlannedRelation[]) {
    const { project, userId, dryRun, report } = this.input;
    for (const relation of relations) {
      const sourceTaskId = this.taskByKey.get(relation.sourceKey);
      const targetTaskId = this.taskByKey.get(relation.targetKey);
      if (sourceTaskId === undefined || targetTaskId === undefined) continue;
      if (dryRun) {
        report.detail("relations");
        continue;
      }
      try {
        await createTaskRelation({
          sourceTaskId,
          targetTaskId,
          relationType: relation.relationType,
          userId,
          workspaceId: project.workspaceId,
        });
        report.detail("relations");
      } catch (error) {
        if (!(error instanceof HTTPException)) throw error;
        if (error.message === RELATION_EXISTS) continue;
        report.warnings.add(
          `Relations skipped: ${error.message}`,
          `${relation.sourceKey} → ${relation.targetKey}`,
        );
      }
    }
  }
}
