import { markdownToJson } from "@margaya/editor-schema";
import { templateElements } from "@margaya/whiteboard";
import { createId } from "@paralleldrive/cuid2";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import * as Y from "yjs";
import { nextTimerRun } from "../automation-rule/schedule";
import {
  automationRuleDefinitionSchema,
  isTimedTrigger,
} from "../automation-rule/vocabulary";
import {
  formulaFromFieldKeys,
  parseFormulaDefinition,
} from "../custom-field/formula";
import { refreshFormulaValues } from "../custom-field/formula-values";
import {
  activityTable,
  automationRuleTable,
  columnTable,
  customFieldDefinitionTable,
  customFieldValueTable,
  cycleTable,
  cycleTaskTable,
  estimatePointTable,
  estimateTable,
  inspectionChecklistTable,
  inspectionChecklistVersionTable,
  inspectionRunTable,
  intakeFormTable,
  labelTable,
  moduleTable,
  moduleTaskTable,
  pageTable,
  pageTemplateTable,
  projectAutomationTable,
  projectTable,
  projectTemplateApplicationTable,
  projectUpdateReminderTable,
  savedViewTable,
  taskAssigneeTable,
  taskRecurrenceTable,
  taskRelationTable,
  taskTable,
  taskTemplateTable,
  whiteboardTable,
  workspaceTable,
} from "../database/schema";
import { arrangePoints } from "../estimate/positions";
import { normalizeSections } from "../inspection/definition";
import { createChecklistBody } from "../inspection/schema";
import { buildPageContent } from "../page/content";
import { PAGE_TEMPLATE_LIMIT } from "../page/templates";
import { generateLinkToken } from "../publication/token";
import type { Transaction } from "../task/assignee-writes";
import { shiftDate } from "../utils/calendar-date";
import { resolveTimezone, startOfLocalDayUtc } from "../utils/zoned-date";
import {
  assertViewDisplay,
  assertViewDisplayProperties,
  assertViewFilters,
} from "../view/validate";
import { DEFAULT_BOARD_SETTINGS, encodeBoardState } from "../whiteboard/board";
import { projectionsOf } from "../whiteboard/persistence";
import {
  type BuiltPage,
  buildInspectionChecklists,
  buildIntakeForm,
  buildPages,
  buildPageTemplates,
  buildProjectAutomation,
  buildRule,
  buildTaskTemplates,
  buildView,
  placeholderRefs,
  planRecurringTasks,
  planSampleData,
  type SamplePlan,
  type TemplateRefs,
  whiteboardLabels,
} from "./build";
import type { ResolvedTemplate } from "./resolve";
import type { AppliedTemplate } from "./types";

// ResolvedTemplate -> rows, inside the create-project transaction. One
// multi-row insert per kind, in dependency order, with ids generated here so
// references never depend on RETURNING order. No events: the caller
// publishes project.created (and label.changed) after commit, and sample and
// recurring tasks get one "create" history row each instead of
// task.created, which would fire the template's own rules and notify
// assignees.

export type PreparedTemplate = {
  resolved: ResolvedTemplate;
  pages: (BuiltPage & ReturnType<typeof buildPageContent>)[];
  whiteboards: {
    title: string;
    icon: string | null;
    state: Uint8Array;
    contentText: string;
    elementCount: number;
  }[];
};

function definitionBug(message: string): never {
  throw new HTTPException(500, {
    message: `Template definition error: ${message}`,
  });
}

/**
 * CPU work done before the transaction (no locks held): page documents,
 * whiteboard states, and a structural check of views and rules against the
 * real validators. A mismatch is a definition bug: it answers 500 before
 * anything is written.
 */
export function prepareTemplate(resolved: ResolvedTemplate): PreparedTemplate {
  const refs = placeholderRefs();
  for (const view of resolved.definition.views ?? []) {
    const built = buildView(resolved, view, refs);
    try {
      assertViewFilters(built.filters, {
        scope: "project",
        workspaceId: "workspace-template-check",
        userId: refs.userId,
      });
      assertViewDisplay(built.display, "project");
      assertViewDisplayProperties(built.displayProperties, "project");
    } catch (error) {
      definitionBug(
        `view "${built.name}": ${error instanceof Error ? error.message : error}`,
      );
    }
  }
  for (const rule of resolved.definition.automationRules ?? []) {
    const built = buildRule(resolved, rule, refs);
    if (!built) continue;
    const { enabled: _enabled, ...definition } = built;
    const parsed = automationRuleDefinitionSchema.safeParse(definition);
    if (!parsed.success) {
      definitionBug(`rule "${built.name}": ${parsed.error.issues[0]?.message}`);
    }
  }

  for (const checklist of buildInspectionChecklists(resolved)) {
    const parsed = createChecklistBody.safeParse(checklist.body);
    if (!parsed.success) {
      definitionBug(
        `checklist "${checklist.key}": ${parsed.error.issues[0]?.message}`,
      );
    }
  }

  const pages = buildPages(resolved).map((page) => ({
    ...page,
    ...buildPageContent(markdownToJson(page.markdown)),
  }));
  const whiteboards = (resolved.definition.whiteboards ?? []).map((board) => {
    const elements = templateElements(
      board.board,
      whiteboardLabels(resolved, board.board),
    );
    const state = encodeBoardState(elements, { ...DEFAULT_BOARD_SETTINGS });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    const projections = projectionsOf(doc);
    doc.destroy();
    return {
      title: resolved.t(board.title).trim(),
      icon: board.icon ?? null,
      state: projections.state,
      contentText: projections.contentText,
      elementCount: projections.elementCount,
    };
  });
  return { resolved, pages, whiteboards };
}

export type ApplyInput = {
  projectId: string;
  workspaceId: string;
  userId: string;
  prepared: PreparedTemplate;
  /** label:create: new workspace labels may be inserted. */
  canCreateLabels: boolean;
  /** Write the sample tasks (the route checked task:create). */
  sampleData: boolean;
  /** Write the recurring tasks (asked for, and task:create holds). */
  recurringTasks: boolean;
  /** Why recurring tasks were left out when they were asked for. */
  recurringSkipReason?: "permission";
  /**
   * The creator's date for a template with an anchor date (validated
   * YYYY-MM-DD); omitted = today plus the template's default.
   */
  anchorDate?: string;
  /** The workspace's local date and zone, for sample dates. */
  today: string;
  timeZone: string;
  /** Workspace starters keep each project's examples short. */
  maxSampleTasks?: number;
};

export type ApplyResult = {
  applied: AppliedTemplate;
  sampleTaskIds: string[];
  /** Top-level recurring tasks (their sub-tasks are not listed). */
  recurringTaskIds: string[];
  /** Every task written, sub-tasks included: the project's last number. */
  taskCount: number;
  labelsInserted: boolean;
};

/** The date sample and recurring dates count from; null without an anchor. */
export function anchorDateFor(
  resolved: ResolvedTemplate,
  today: string,
  requested: string | undefined,
): string | null {
  const anchor = resolved.definition.anchorDate;
  if (!anchor) return null;
  return requested ?? shiftDate(today, anchor.defaultInDays);
}

export async function applyTemplate(
  tx: Transaction,
  input: ApplyInput,
): Promise<ApplyResult> {
  const { projectId, workspaceId, userId, prepared } = input;
  const { resolved } = prepared;
  const definition = resolved.definition;
  const skipped: AppliedTemplate["skipped"] = [];

  // 1. Columns.
  const columnIds = new Map<string, string>();
  const columnGroups = new Map<string, string>();
  await tx.insert(columnTable).values(
    resolved.columns.map((column) => {
      const id = createId();
      columnIds.set(column.key, id);
      columnGroups.set(column.key, column.group);
      return {
        id,
        projectId,
        name: column.name,
        slug: column.slug,
        position: column.position,
        icon: column.icon,
        color: column.color,
        group: column.group,
        isFinal: column.isFinal,
        requiresApproval: column.requiresApproval,
        locksTasks: column.locksTasks,
      };
    }),
  );

  // 2. Workspace labels, reused by name.
  const labelIds = new Map<string, string>();
  let labelsInserted = false;
  if (resolved.labels.length > 0) {
    if (input.canCreateLabels) {
      const inserted = await tx
        .insert(labelTable)
        .values(
          resolved.labels.map((label) => ({
            name: label.name,
            color: label.color,
            workspaceId,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: labelTable.id });
      labelsInserted = inserted.length > 0;
    }
    const existing = await tx
      .select({
        id: labelTable.id,
        name: labelTable.name,
        deletionStartedAt: labelTable.deletionStartedAt,
      })
      .from(labelTable)
      .where(
        and(
          eq(labelTable.workspaceId, workspaceId),
          isNull(labelTable.taskId),
          inArray(
            labelTable.name,
            resolved.labels.map((label) => label.name),
          ),
        ),
      );
    const byName = new Map(existing.map((row) => [row.name, row]));
    for (const label of resolved.labels) {
      const row = byName.get(label.name);
      if (row && !row.deletionStartedAt) labelIds.set(label.key, row.id);
      else {
        skipped.push({
          kind: "label",
          key: label.key,
          reason: row ? "deleting" : "permission",
        });
      }
    }
  }

  // 3. Custom fields.
  const fieldIds = new Map<string, string>();
  if (resolved.fields.length > 0) {
    await tx.insert(customFieldDefinitionTable).values(
      resolved.fields.map((field) => {
        const id = createId();
        fieldIds.set(field.key, id);
        return {
          id,
          projectId,
          name: field.name,
          type: field.type,
          required: field.required,
          defaultValue: field.defaultValue,
          options: field.options,
          position: field.position,
        };
      }),
    );
    // Formulas name fields by template key; they read the new field ids.
    for (const field of resolved.fields) {
      const id = fieldIds.get(field.key);
      if (!id || !field.formulaExpression) continue;
      const expression = formulaFromFieldKeys(field.formulaExpression, (key) =>
        fieldIds.get(key),
      );
      if (!expression) continue;
      // The definition was validated; parsing again derives its result.
      const typeOf = new Map(
        resolved.fields.map((f) => [fieldIds.get(f.key), f.type] as const),
      );
      const { definition: formula } = parseFormulaDefinition(
        { expression },
        (fieldId) => {
          const type = typeOf.get(fieldId);
          return type ? { type } : undefined;
        },
      );
      await tx
        .update(customFieldDefinitionTable)
        .set({ formula })
        .where(eq(customFieldDefinitionTable.id, id));
    }
  }

  // 4. Estimate system (active) and its points.
  const pointIds = new Map<string, string>();
  if (resolved.estimate) {
    const estimateId = createId();
    await tx.insert(estimateTable).values({
      id: estimateId,
      projectId,
      name: resolved.estimate.name,
      type: resolved.estimate.type,
      isActive: true,
      createdBy: userId,
    });
    const points = arrangePoints(
      resolved.estimate.type,
      resolved.estimate.points.map((point) => {
        if (!point.point) definitionBug(`estimate value "${point.value}"`);
        return { ...point.point, definitionValue: point.value, id: createId() };
      }),
    );
    await tx.insert(estimatePointTable).values(
      points.map((point) => {
        pointIds.set(point.definitionValue, point.id);
        return {
          id: point.id,
          estimateId,
          value: point.value,
          numericValue: point.numericValue,
          position: point.position,
        };
      }),
    );
  }

  // 5. Modules.
  const moduleIds = new Map<string, string>();
  const modules = definition.modules ?? [];
  if (modules.length > 0) {
    await tx.insert(moduleTable).values(
      modules.map((module, position) => {
        const id = createId();
        moduleIds.set(module.key, id);
        return {
          id,
          projectId,
          name: resolved.t(module.name).trim(),
          description: module.description
            ? resolved.t(module.description)
            : null,
          status: module.status ?? "backlog",
          position,
          createdBy: userId,
        };
      }),
    );
  }

  const refs: TemplateRefs = {
    userId,
    columnId: (key) => columnIds.get(key) ?? definitionBug(`column ${key}`),
    labelId: (key) => labelIds.get(key) ?? null,
    fieldId: (key) => fieldIds.get(key) ?? definitionBug(`field ${key}`),
    moduleId: (key) => moduleIds.get(key) ?? definitionBug(`module ${key}`),
    pointId: (value) => pointIds.get(value) ?? null,
  };

  // 6. Task templates.
  const taskTemplates = buildTaskTemplates(resolved, refs);
  if (taskTemplates.length > 0) {
    await tx
      .insert(taskTemplateTable)
      .values(
        taskTemplates.map((row) => ({ ...row, projectId, createdBy: userId })),
      );
  }

  // 7. Saved views.
  const views = (definition.views ?? []).map((view) =>
    buildView(resolved, view, refs),
  );
  if (views.length > 0) {
    await tx.insert(savedViewTable).values(
      views.map((view) => ({
        workspaceId,
        projectId,
        name: view.name,
        description: view.description,
        filters: view.filters,
        display: view.display,
        displayProperties: view.displayProperties,
        access: view.access,
        ownerId: userId,
      })),
    );
  }

  // 8. Automation rules (a rule naming a skipped label is skipped).
  const rules = (definition.automationRules ?? []).flatMap((rule, index) => {
    const built = buildRule(resolved, rule, refs);
    if (!built) {
      skipped.push({
        kind: "automationRule",
        key: String(index),
        reason: "permission",
      });
      return [];
    }
    return [built];
  });
  if (rules.length > 0) {
    // Timed rules (schedules, escalations) start with their first slot.
    const [zone] = rules.some((rule) => isTimedTrigger(rule.trigger.type))
      ? await tx
          .select({ timezone: workspaceTable.timezone })
          .from(workspaceTable)
          .where(eq(workspaceTable.id, workspaceId))
          .limit(1)
      : [];
    await tx.insert(automationRuleTable).values(
      rules.map((rule) => ({
        projectId,
        name: rule.name,
        enabled: rule.enabled,
        triggerType: rule.trigger.type,
        trigger: rule.trigger,
        conditions: rule.conditions ?? null,
        actions: rule.actions,
        createdBy: userId,
        updatedBy: userId,
        nextRunAt: rule.enabled
          ? nextTimerRun(
              rule.trigger,
              resolveTimezone(zone?.timezone),
              new Date(),
            )
          : null,
      })),
    );
  }

  // 9. Scheduled automations.
  const automation = buildProjectAutomation(resolved, refs);
  if (automation) {
    await tx.insert(projectAutomationTable).values({
      projectId,
      ...automation,
      cycleRolloverSince: automation.cycleRolloverEnabled
        ? shiftDate(input.today, -1)
        : null,
      updatedBy: userId,
    });
  }

  // 10. Request form, always off.
  const form = buildIntakeForm(resolved, refs);
  if (form) {
    await tx
      .insert(intakeFormTable)
      .values({ projectId, token: generateLinkToken(), ...form });
  }

  // 11. Update reminder.
  if (definition.updateReminder) {
    await tx.insert(projectUpdateReminderTable).values({
      projectId,
      enabled: definition.updateReminder.enabled,
      weekday: definition.updateReminder.weekday ?? 5,
    });
  }

  // 12. Pages, then page templates under the workspace cap.
  if (prepared.pages.length > 0) {
    const pageIds = new Map(
      prepared.pages.map((page) => [page.key, createId()]),
    );
    const now = new Date();
    await tx.insert(pageTable).values(
      prepared.pages.map((page) => ({
        id: pageIds.get(page.key) as string,
        workspaceId,
        projectId,
        parentId: page.parentKey ? (pageIds.get(page.parentKey) ?? null) : null,
        position: page.position,
        title: page.title,
        logoKind: page.logoKind,
        logoValue: page.logoValue,
        access: "public" as const,
        ownerId: userId,
        isFullWidth: page.isFullWidth,
        contentYjs: page.contentYjs,
        contentMarkdown: page.contentMarkdown,
        contentText: page.contentText,
        contentVersion: 1,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  const pageTemplates = buildPageTemplates(resolved);
  if (pageTemplates.length > 0) {
    const [{ total } = { total: 0 }] = await tx
      .select({ total: count() })
      .from(pageTemplateTable)
      .where(eq(pageTemplateTable.workspaceId, workspaceId));
    const room = Math.max(0, PAGE_TEMPLATE_LIMIT - Number(total));
    const now = new Date();
    if (room > 0) {
      await tx.insert(pageTemplateTable).values(
        pageTemplates.slice(0, room).map((template) => ({
          workspaceId,
          projectId,
          ...template,
          createdById: userId,
          createdAt: now,
          updatedAt: now,
        })),
      );
    }
    pageTemplates.slice(room).forEach((_, index) => {
      skipped.push({
        kind: "pageTemplate",
        key: String(room + index),
        reason: "limit",
      });
    });
  }

  // 13. Whiteboards (template boards hold no task cards).
  if (prepared.whiteboards.length > 0) {
    await tx.insert(whiteboardTable).values(
      prepared.whiteboards.map((board) => ({
        workspaceId,
        projectId,
        title: board.title,
        icon: board.icon,
        contentYjs: Buffer.from(board.state),
        contentText: board.contentText,
        elementCount: board.elementCount,
        createdById: userId,
        updatedById: userId,
      })),
    );
  }

  // 13b. Inspection checklists (version 1 each).
  const checklistIds = new Map<string, string>();
  const checklists = buildInspectionChecklists(resolved);
  if (checklists.length > 0) {
    const versions = checklists.map((checklist) => {
      const id = createId();
      checklistIds.set(checklist.key, id);
      return {
        checklistId: id,
        version: 1,
        sections: normalizeSections(checklist.body.sections),
        createdBy: userId,
      };
    });
    await tx.insert(inspectionChecklistTable).values(
      checklists.map((checklist) => ({
        id: checklistIds.get(checklist.key) as string,
        workspaceId,
        projectId,
        name: checklist.body.name,
        description: checklist.body.description,
        passScore: checklist.body.passScore,
        followUpMode: checklist.body.followUpMode,
        followUpDueDays: checklist.body.followUpDueDays,
        createdBy: userId,
      })),
    );
    await tx.insert(inspectionChecklistVersionTable).values(versions);
  }

  // 14. Sample data.
  const anchorDate = anchorDateFor(resolved, input.today, input.anchorDate);
  const samplePlan: SamplePlan = input.sampleData
    ? planSampleData(resolved, input.today, {
        maxTasks: input.maxSampleTasks,
        anchor: anchorDate,
      })
    : { tasks: [], relations: [], cycles: [] };
  const sampleTaskIds = await writeSampleData(tx, {
    input,
    plan: samplePlan,
    refs,
    columnGroups,
    labelIds,
    fieldIds,
    moduleIds,
  });

  // 15. Recurring tasks: real tasks, numbered after the examples.
  const recurringDefs = definition.recurringTasks ?? [];
  if (recurringDefs.length > 0 && !input.recurringTasks) {
    if (input.recurringSkipReason) {
      for (const task of recurringDefs) {
        skipped.push({
          kind: "recurringTask",
          key: task.key,
          reason: input.recurringSkipReason,
        });
      }
    }
  }
  const recurring = input.recurringTasks
    ? await writeRecurringTasks(tx, {
        input,
        anchor: anchorDate ?? input.today,
        samplePlan,
        refs,
        labelIds,
        fieldIds,
      })
    : { ids: [], taskCount: 0, byKey: new Map<string, string>() };
  const recurringTaskIds = recurring.ids;

  // Each recurring task's first instance waits with a pending run of its
  // checklists; the recurrence carries them to every next instance.
  const runRows = (definition.recurringTasks ?? []).flatMap((task) => {
    const taskId = recurring.byKey.get(task.key);
    if (!taskId) return [];
    return [...new Set(task.inspections ?? [])].flatMap((key) => {
      const checklistId = checklistIds.get(key);
      return checklistId
        ? [{ workspaceId, projectId, taskId, checklistId, createdBy: userId }]
        : [];
    });
  });
  if (runRows.length > 0) await tx.insert(inspectionRunTable).values(runRows);
  const taskCount = samplePlan.tasks.length + recurring.taskCount;
  if (taskCount > 0) {
    await tx
      .update(projectTable)
      .set({ lastTaskNumber: taskCount })
      .where(eq(projectTable.id, projectId));
  }

  // Sample and repeating tasks are written directly; their formulas follow.
  if (taskCount > 0) await refreshFormulaValues({ projectId }, tx);

  await tx.insert(projectTemplateApplicationTable).values({
    projectId,
    templateId: definition.id,
    templateVersion: definition.version,
    locale: resolved.locale,
    sampleTaskIds,
    appliedBy: userId,
  });

  return {
    applied: {
      id: definition.id,
      version: definition.version,
      locale: resolved.locale,
      sampleTaskCount: sampleTaskIds.length,
      recurringTaskCount: recurringTaskIds.length,
      anchorDate,
      skipped,
    },
    sampleTaskIds,
    recurringTaskIds,
    taskCount,
    labelsInserted,
  };
}

async function writeSampleData(
  tx: Transaction,
  {
    input,
    plan,
    refs,
    columnGroups,
    labelIds,
    fieldIds,
    moduleIds,
  }: {
    input: ApplyInput;
    plan: SamplePlan;
    refs: TemplateRefs;
    columnGroups: Map<string, string>;
    labelIds: Map<string, string>;
    fieldIds: Map<string, string>;
    moduleIds: Map<string, string>;
  },
): Promise<string[]> {
  const { projectId, workspaceId, userId, prepared, timeZone } = input;
  const { resolved } = prepared;
  if (plan.tasks.length === 0) return [];
  const now = new Date();
  const instant = (date: string | null) =>
    date ? startOfLocalDayUtc(date, timeZone) : null;

  const cycleIds = plan.cycles.map(() => createId());
  if (plan.cycles.length > 0) {
    await tx.insert(cycleTable).values(
      plan.cycles.map((cycle, index) => ({
        id: cycleIds[index] as string,
        projectId,
        name: cycle.name,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        ownerId: userId,
        createdBy: userId,
        // Same spacing as the cycle API: later cycles sort first.
        sortOrder: 65535 - index * 10000,
      })),
    );
  }

  const taskIds = new Map(plan.tasks.map((task) => [task.key, createId()]));
  const idOf = (key: string) => taskIds.get(key) as string;
  const slugOf = new Map(
    resolved.columns.map((column) => [column.key, column.slug]),
  );
  await tx.insert(taskTable).values(
    plan.tasks.map((task) => ({
      id: idOf(task.key),
      projectId,
      number: task.number,
      position: task.position,
      title: task.title,
      description: task.description,
      status: slugOf.get(task.columnKey) ?? "",
      columnId: refs.columnId(task.columnKey),
      priority: task.priority,
      startDate: instant(task.startDate),
      dueDate: instant(task.dueDate),
      isMilestone: task.isMilestone,
      completedAt:
        columnGroups.get(task.columnKey) === "completed" ? now : null,
      userId: task.assignCreator ? userId : null,
      createdBy: userId,
      estimatePointId: task.estimateValue
        ? refs.pointId(task.estimateValue)
        : null,
    })),
  );
  const assigned = plan.tasks.filter((task) => task.assignCreator);
  if (assigned.length > 0) {
    await tx.insert(taskAssigneeTable).values(
      assigned.map((task) => ({
        taskId: idOf(task.key),
        userId,
        position: 0,
      })),
    );
  }

  const labelColor = new Map(
    resolved.labels.map((label) => [label.key, label]),
  );
  const labelRows = plan.tasks.flatMap((task) =>
    task.labelKeys.flatMap((key) => {
      const label = labelColor.get(key);
      return label && labelIds.has(key)
        ? [
            {
              taskId: idOf(task.key),
              name: label.name,
              color: label.color,
              workspaceId,
            },
          ]
        : [];
    }),
  );
  if (labelRows.length > 0) await tx.insert(labelTable).values(labelRows);

  const valueRows = plan.tasks.flatMap((task) =>
    Object.entries(task.fieldValues).flatMap(([fieldKey, value]) => {
      const fieldId = fieldIds.get(fieldKey);
      return fieldId ? [{ taskId: idOf(task.key), fieldId, value }] : [];
    }),
  );
  if (valueRows.length > 0) {
    await tx.insert(customFieldValueTable).values(valueRows);
  }

  if (plan.relations.length > 0) {
    await tx.insert(taskRelationTable).values(
      plan.relations.map((relation) => ({
        sourceTaskId: idOf(relation.from),
        targetTaskId: idOf(relation.to),
        relationType: relation.type,
      })),
    );
  }

  const moduleRows = plan.tasks.flatMap((task) => {
    const moduleId = task.moduleKey ? moduleIds.get(task.moduleKey) : null;
    return moduleId
      ? [{ moduleId, taskId: idOf(task.key), createdBy: userId }]
      : [];
  });
  if (moduleRows.length > 0)
    await tx.insert(moduleTaskTable).values(moduleRows);

  const cycleRows = plan.tasks.flatMap((task) => {
    const cycleId =
      task.cycleIndex !== null ? cycleIds[task.cycleIndex] : undefined;
    return cycleId
      ? [{ taskId: idOf(task.key), cycleId, addedBy: userId }]
      : [];
  });
  if (cycleRows.length > 0) await tx.insert(cycleTaskTable).values(cycleRows);

  const recurring = plan.tasks.filter((task) => task.recurrence);
  if (recurring.length > 0) {
    await tx.insert(taskRecurrenceTable).values(
      recurring.map((task) => {
        const rule = task.recurrence as NonNullable<typeof task.recurrence>;
        return {
          taskId: idOf(task.key),
          frequency: rule.frequency,
          interval: rule.interval,
          weekdays: rule.weekdays,
          monthDay: rule.monthDay,
          trigger: rule.trigger,
          anchorDate: rule.anchorDate,
          nextRunDate: rule.nextRunDate,
          createdBy: userId,
        };
      }),
    );
  }

  await tx.insert(activityTable).values(
    plan.tasks.map((task) => ({
      taskId: idOf(task.key),
      type: "create",
      userId,
      content: null,
      eventData: { templateId: resolved.definition.id, sample: true },
    })),
  );

  return plan.tasks.map((task) => idOf(task.key));
}

/**
 * The template's recurring tasks (and their sub-tasks) with their repeat
 * rules. Their labels are task copies of the workspace labels, as for any
 * task; a label that was skipped is left off.
 */
async function writeRecurringTasks(
  tx: Transaction,
  {
    input,
    anchor,
    samplePlan,
    refs,
    labelIds,
    fieldIds,
  }: {
    input: ApplyInput;
    anchor: string;
    samplePlan: SamplePlan;
    refs: TemplateRefs;
    labelIds: Map<string, string>;
    fieldIds: Map<string, string>;
  },
): Promise<{ ids: string[]; taskCount: number; byKey: Map<string, string> }> {
  const { projectId, workspaceId, userId, prepared, timeZone } = input;
  const { resolved } = prepared;
  const needsCalendar = (resolved.definition.recurringTasks ?? []).some(
    (task) => task.recurrence.skipNonWorkingDays,
  );
  const [calendar] = needsCalendar
    ? await tx
        .select({
          workingDays: workspaceTable.workingDays,
          holidays: workspaceTable.holidays,
        })
        .from(workspaceTable)
        .where(eq(workspaceTable.id, workspaceId))
        .limit(1)
    : [];
  const planned = planRecurringTasks(resolved, anchor, {
    today: input.today,
    calendar: calendar
      ? {
          workingDays: calendar.workingDays ?? [1, 2, 3, 4, 5],
          holidays: calendar.holidays ?? [],
        }
      : undefined,
  });
  if (planned.length === 0) return { ids: [], taskCount: 0, byKey: new Map() };

  // After the examples, in numbers and in each column's order.
  const positions = new Map<string, number>();
  for (const task of samplePlan.tasks) {
    positions.set(task.columnKey, (positions.get(task.columnKey) ?? 0) + 1);
  }
  const nextPosition = (column: string) => {
    const position = positions.get(column) ?? 0;
    positions.set(column, position + 1);
    return position;
  };
  let number = samplePlan.tasks.length;
  const slugOf = new Map(
    resolved.columns.map((column) => [column.key, column.slug]),
  );
  const instant = (date: string | null) =>
    date ? startOfLocalDayUtc(date, timeZone) : null;

  type Row = {
    id: string;
    number: number;
    position: number;
    title: string;
    description: string | null;
    columnKey: string;
    priority: string;
    startDate: string | null;
    dueDate: string | null;
    assignCreator: boolean;
    parentId: string | null;
  };
  const rows: Row[] = [];
  const parents = new Map<string, string>();
  for (const task of planned) {
    const id = createId();
    parents.set(task.key, id);
    rows.push({
      id,
      number: ++number,
      position: nextPosition(task.columnKey),
      title: task.title,
      description: task.description,
      columnKey: task.columnKey,
      priority: task.priority,
      startDate: task.startDate,
      dueDate: task.dueDate,
      assignCreator: task.assignCreator,
      parentId: null,
    });
    for (const title of task.subtasks) {
      rows.push({
        id: createId(),
        number: ++number,
        position: nextPosition(task.columnKey),
        title,
        description: null,
        columnKey: task.columnKey,
        priority: "no-priority",
        startDate: null,
        dueDate: null,
        assignCreator: task.assignCreator,
        parentId: id,
      });
    }
  }

  await tx.insert(taskTable).values(
    rows.map((row) => ({
      id: row.id,
      projectId,
      number: row.number,
      position: row.position,
      title: row.title,
      description: row.description,
      status: slugOf.get(row.columnKey) ?? "",
      columnId: refs.columnId(row.columnKey),
      priority: row.priority,
      startDate: instant(row.startDate),
      dueDate: instant(row.dueDate),
      userId: row.assignCreator ? userId : null,
      createdBy: userId,
    })),
  );
  const assigned = rows.filter((row) => row.assignCreator);
  if (assigned.length > 0) {
    await tx
      .insert(taskAssigneeTable)
      .values(assigned.map((row) => ({ taskId: row.id, userId, position: 0 })));
  }
  const subtaskRows = rows.filter((row) => row.parentId);
  if (subtaskRows.length > 0) {
    await tx.insert(taskRelationTable).values(
      subtaskRows.map((row) => ({
        sourceTaskId: row.parentId as string,
        targetTaskId: row.id,
        relationType: "subtask",
      })),
    );
  }

  const labelsByKey = new Map(
    resolved.labels.map((label) => [label.key, label]),
  );
  const labelRows = planned.flatMap((task) =>
    task.labelKeys.flatMap((key) => {
      const label = labelsByKey.get(key);
      return label && labelIds.has(key)
        ? [
            {
              taskId: parents.get(task.key) as string,
              name: label.name,
              color: label.color,
              workspaceId,
            },
          ]
        : [];
    }),
  );
  if (labelRows.length > 0) await tx.insert(labelTable).values(labelRows);

  const valueRows = planned.flatMap((task) =>
    Object.entries(task.fieldValues).flatMap(([fieldKey, value]) => {
      const fieldId = fieldIds.get(fieldKey);
      return fieldId
        ? [{ taskId: parents.get(task.key) as string, fieldId, value }]
        : [];
    }),
  );
  if (valueRows.length > 0) {
    await tx.insert(customFieldValueTable).values(valueRows);
  }

  await tx.insert(taskRecurrenceTable).values(
    planned.map((task) => ({
      taskId: parents.get(task.key) as string,
      frequency: task.recurrence.frequency,
      interval: task.recurrence.interval,
      weekdays: task.recurrence.weekdays,
      monthDay: task.recurrence.monthDay,
      monthWeek: task.recurrence.monthWeek,
      monthWeekday: task.recurrence.monthWeekday,
      skipNonWorkingDays: task.recurrence.skipNonWorkingDays,
      resetSubtasks: task.recurrence.resetSubtasks,
      trigger: task.recurrence.trigger,
      anchorDate: task.recurrence.anchorDate,
      endDate: task.recurrence.endDate,
      nextRunDate: task.recurrence.nextRunDate,
      createdBy: userId,
    })),
  );

  await tx.insert(activityTable).values(
    rows.map((row) => ({
      taskId: row.id,
      type: "create",
      userId,
      content: null,
      eventData: { templateId: resolved.definition.id, recurring: true },
    })),
  );

  return {
    ids: planned.map((task) => parents.get(task.key) as string),
    taskCount: rows.length,
    byKey: parents,
  };
}
