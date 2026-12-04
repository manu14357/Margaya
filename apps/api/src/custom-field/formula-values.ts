import { and, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import {
  customFieldDefinitionTable,
  customFieldValueTable,
  projectTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  evaluateFormula,
  type FormulaDefinition,
  formulaFieldIds,
  formulaTaskDates,
  formulaUsesBusinessDays,
  type TaskDate,
} from "./formula";

// Formula values are computed on write and stored like any other value, so
// lists sort, filter and group by them and exports and analytics read them
// with no extra work. Whatever changes an input (a field value, a task date,
// the formula itself, the workspace calendar) recomputes the formulas that
// read it. Only values that actually change are written.

type Database = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export type FormulaRefresh = {
  projectId: string;
  /** Only these tasks; all of the project's when left out. */
  taskIds?: readonly string[];
  /** Only these formula fields. */
  formulaFieldIds?: readonly string[];
  /** Only formulas reading one of these fields. */
  changedFieldIds?: readonly string[];
  /** Only formulas reading one of these task dates. */
  changedTaskDates?: readonly TaskDate[];
  /** Only formulas counting working days. */
  calendarChanged?: boolean;
  /** Told of each value that changes (automation rules compare old and new). */
  onChange?: (change: FieldValueChange) => void;
};

export type FieldValueChange = {
  taskId: string;
  fieldId: string;
  from: string | null;
  to: string;
};

const CHUNK = 500;

type FormulaField = { id: string; definition: FormulaDefinition };

async function formulasToRefresh(
  executor: Database,
  refresh: FormulaRefresh,
): Promise<FormulaField[]> {
  const rows = await executor
    .select({
      id: customFieldDefinitionTable.id,
      formula: customFieldDefinitionTable.formula,
    })
    .from(customFieldDefinitionTable)
    .where(
      and(
        eq(customFieldDefinitionTable.projectId, refresh.projectId),
        eq(customFieldDefinitionTable.type, "formula"),
      ),
    );
  return rows
    .filter((row) => row.formula !== null)
    .filter(
      (row) =>
        !refresh.formulaFieldIds || refresh.formulaFieldIds.includes(row.id),
    )
    .filter((row) => {
      const reads: boolean[] = [];
      if (refresh.changedFieldIds) {
        const ids = formulaFieldIds(row.formula);
        reads.push(refresh.changedFieldIds.some((id) => ids.includes(id)));
      }
      if (refresh.changedTaskDates) {
        const dates = formulaTaskDates(row.formula);
        reads.push(refresh.changedTaskDates.some((date) => dates.has(date)));
      }
      if (refresh.calendarChanged) {
        reads.push(formulaUsesBusinessDays(row.formula));
      }
      // With several reasons given, any one of them is enough.
      return reads.length === 0 || reads.some(Boolean);
    })
    .map((row) => ({
      id: row.id,
      definition: row.formula as FormulaDefinition,
    }));
}

/**
 * Recomputes the project's formula values that `refresh` may have changed.
 * Returns the ids of tasks whose stored values changed (the caller decides
 * what to announce). Runs in `executor` when given, so a transaction sees
 * its own writes.
 */
export async function refreshFormulaValues(
  refresh: FormulaRefresh,
  executor: Database = db,
): Promise<string[]> {
  if (refresh.taskIds && refresh.taskIds.length === 0) return [];
  const formulas = await formulasToRefresh(executor, refresh);
  if (formulas.length === 0) return [];

  const [workspace] = await executor
    .select({
      timeZone: workspaceTable.timezone,
      workingDays: workspaceTable.workingDays,
      holidays: workspaceTable.holidays,
    })
    .from(projectTable)
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(eq(projectTable.id, refresh.projectId))
    .limit(1);
  if (!workspace) return [];
  const calendar = {
    workingDays: workspace.workingDays,
    holidays: workspace.holidays,
  };

  const inputIds = [
    ...new Set(formulas.flatMap((f) => formulaFieldIds(f.definition))),
  ];
  const inputTypes = new Map<string, string>();
  if (inputIds.length > 0) {
    const inputs = await executor
      .select({
        id: customFieldDefinitionTable.id,
        type: customFieldDefinitionTable.type,
      })
      .from(customFieldDefinitionTable)
      .where(
        and(
          eq(customFieldDefinitionTable.projectId, refresh.projectId),
          inArray(customFieldDefinitionTable.id, inputIds),
        ),
      );
    for (const input of inputs) inputTypes.set(input.id, input.type);
  }
  const readIds = [...inputIds, ...formulas.map((f) => f.id)];

  let taskIds = refresh.taskIds ? [...new Set(refresh.taskIds)] : null;
  if (!taskIds) {
    const rows = await executor
      .select({ id: taskTable.id })
      .from(taskTable)
      .where(eq(taskTable.projectId, refresh.projectId));
    taskIds = rows.map((row) => row.id);
  }

  const changed = new Set<string>();
  for (let start = 0; start < taskIds.length; start += CHUNK) {
    const chunk = taskIds.slice(start, start + CHUNK);
    const tasks = await executor
      .select({
        id: taskTable.id,
        startDate: taskTable.startDate,
        dueDate: taskTable.dueDate,
        createdAt: taskTable.createdAt,
        completedAt: taskTable.completedAt,
      })
      .from(taskTable)
      .where(
        and(
          eq(taskTable.projectId, refresh.projectId),
          inArray(taskTable.id, chunk),
        ),
      );
    if (tasks.length === 0) continue;
    const values = await executor
      .select({
        taskId: customFieldValueTable.taskId,
        fieldId: customFieldValueTable.fieldId,
        value: customFieldValueTable.value,
      })
      .from(customFieldValueTable)
      .where(
        and(
          inArray(
            customFieldValueTable.taskId,
            tasks.map((task) => task.id),
          ),
          inArray(customFieldValueTable.fieldId, readIds),
        ),
      );
    const byTask = new Map<string, Map<string, string | null>>();
    for (const row of values) {
      let map = byTask.get(row.taskId);
      if (!map) {
        map = new Map();
        byTask.set(row.taskId, map);
      }
      map.set(row.fieldId, row.value);
    }

    const writes: { taskId: string; fieldId: string; value: string }[] = [];
    for (const task of tasks) {
      const stored = byTask.get(task.id) ?? new Map<string, string | null>();
      const fields = new Map<string, { type: string; value: string | null }>();
      for (const [id, type] of inputTypes) {
        fields.set(id, { type, value: stored.get(id) ?? null });
      }
      for (const formula of formulas) {
        const next = evaluateFormula(formula.definition, {
          fields,
          taskDates: task,
          timeZone: workspace.timeZone,
          calendar,
        });
        const current = stored.has(formula.id)
          ? (stored.get(formula.id) ?? "")
          : null;
        if (current === null ? next === "" : current === next) continue;
        writes.push({ taskId: task.id, fieldId: formula.id, value: next });
        changed.add(task.id);
        refresh.onChange?.({
          taskId: task.id,
          fieldId: formula.id,
          from: current,
          to: next,
        });
      }
    }
    if (writes.length > 0) {
      await executor
        .insert(customFieldValueTable)
        .values(writes)
        .onConflictDoUpdate({
          target: [customFieldValueTable.taskId, customFieldValueTable.fieldId],
          set: { value: sql`excluded.value` },
        });
    }
  }
  return [...changed];
}

/**
 * Recomputes the formulas one or a few tasks' changes may move, then tells
 * automation rules which values changed ("custom field changed" fires for
 * formulas too). Whole-project recomputes (a formula edited, the calendar
 * changed) use refreshFormulaValues and fire no rules.
 */
export async function refreshTaskFormulas(
  refresh: FormulaRefresh & { taskIds: readonly string[] },
): Promise<string[]> {
  const changes: FieldValueChange[] = [];
  const changed = await refreshFormulaValues({
    ...refresh,
    onChange: (change) => changes.push(change),
  });
  if (changes.length > 0) {
    await publishEvent("custom_field.task_values_changed", {
      projectId: refresh.projectId,
      changes,
    });
  }
  return changed;
}

/** The project of a task, for refreshes that only know the task. */
export async function projectOfTask(taskId: string): Promise<string | null> {
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  return task?.projectId ?? null;
}
