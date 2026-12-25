// Building blocks for projects and tasks, shared by the areas.

import { rowsOf } from "./client.mjs";
import { at, day } from "./dates.mjs";

/** The markup of an @mention in a comment. */
export function mention(ctx, who) {
  return `<margaya-mention id="${ctx.uid(who)}" label="${ctx.as(who).name}"></margaya-mention>`;
}

/** Replaces {maya} with a mention of Maya. */
export function withMentions(ctx, text) {
  return text.replace(/\{([a-z]+)\}/g, (_, who) => mention(ctx, who));
}

/**
 * Makes a project with its features, columns and estimates. Returns ids:
 * { id, slug, columns: { slug: id }, points: { value: id } }.
 */
export function makeProject(ctx, key, spec) {
  return ctx.scene(`project.${key}`, async (s) => {
    const project = await s.post(spec.by ?? "daniel", "/project", {
      name: spec.name,
      workspaceId: ctx.id,
      icon: spec.icon,
      slug: spec.slug,
      visibility: spec.visibility ?? "open",
      ...(spec.template ? { template: spec.template } : {}),
      ...(spec.estimate ? { estimate: spec.estimate } : {}),
    });
    if (spec.features) {
      await s.patch("daniel", `/project/${project.id}/features`, spec.features);
    }
    await s.put("daniel", `/project/${project.id}`, {
      name: spec.name,
      icon: spec.icon,
      slug: spec.slug,
      description: spec.description,
      isPublic: false,
      leadUserId: ctx.uid(spec.lead),
    });
    let columns = await s.get("daniel", `/column/${project.id}`);
    if (spec.backlog && !columns.some((c) => c.group === "backlog")) {
      const backlog = await s.post("daniel", `/column/${project.id}`, {
        name: "Backlog",
        group: "backlog",
      });
      columns = await s.get("daniel", `/column/${project.id}`);
      await s.put("daniel", `/column/reorder/${project.id}`, {
        columns: [
          backlog,
          ...columns.filter((column) => column.id !== backlog.id),
        ].map((column, position) => ({ id: column.id, position })),
      });
    }
    const estimates = spec.estimate
      ? await s.get("daniel", `/estimate/${project.id}`)
      : null;
    const system = estimates?.estimates?.[0];
    return {
      id: project.id,
      slug: project.slug,
      columns: Object.fromEntries(columns.map((c) => [c.slug, c.id])),
      points: Object.fromEntries(
        (system?.points ?? []).map((point) => [point.value, point.id]),
      ),
    };
  });
}

/**
 * Tasks of a project, side by side. A row is
 * [key, title, status, priority, assignees, labels, start, due, extra].
 * extra: { points, text, by, sub: [row…], fields, milestone }.
 */
export async function makeTasks(ctx, projectKey, rows, { by = "daniel" } = {}) {
  const project = ctx.find(`project.${projectKey}`);
  if (!project) return {};
  const labels = ctx.find("labels") ?? {};
  const made = {};
  const one = async (row, parentId) => {
    const [key, title, status, priority, who, tags, start, due, extra = {}] =
      row;
    const task = await ctx.scene(`task.${projectKey}.${key}`, async (s) => {
      const creator = extra.by ?? by;
      const created = await s.post(creator, `/task/${project.id}`, {
        title,
        description: extra.text ?? "",
        priority,
        status,
        assigneeIds: ctx.uids(...who),
        ...(start === null ? {} : { startDate: at(start, 9) }),
        ...(due === null ? {} : { dueDate: at(due, 17) }),
        ...(extra.points
          ? { estimatePointId: project.points[extra.points] }
          : {}),
        ...(parentId ? { parentId } : {}),
        ...(extra.milestone ? { isMilestone: true } : {}),
        ...(extra.fields ? { customFields: extra.fields } : {}),
      });
      for (const label of tags) {
        await s.put(
          creator === by ? by : "daniel",
          `/label/${labels[label]}/task`,
          {
            taskId: created.id,
          },
        );
      }
      return { id: created.id, number: created.number };
    });
    if (!task) return;
    made[key] = task;
    // Sub-tasks one after the other, so they keep their order.
    for (const sub of extra.sub ?? []) await one(sub, task.id);
  };
  // In order, so numbers and board positions follow the list.
  for (const row of rows) await one(row, null);
  return made;
}

/** Comments: [taskId, who, text, reactions?]. */
export async function makeComments(ctx, key, comments) {
  await ctx.all(
    comments.map(
      ([taskId, who, text, reactions = {}], index) =>
        () =>
          ctx.scene(`comment.${key}.${index}`, async (s) => {
            if (!taskId) throw new Error("the task was not made");
            const comment = await s.post(who, `/comment/${taskId}`, {
              content: withMentions(ctx, text),
            });
            for (const [emoji, names] of Object.entries(reactions)) {
              for (const name of names) {
                await s.put(name, `/reaction/comment/${comment.id}/${emoji}`);
              }
            }
            return comment.id;
          }),
    ),
    1,
  );
}

const csvCell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

export const csv = (rows) =>
  rows.map((row) => row.map(csvCell).join(",")).join("\n");

/**
 * Finished work from the past weeks. Tasks made one by one always start
 * "now", so older work comes in through the task importer, which keeps the
 * dates it was made and finished: charts, cycles and reports get a real past.
 * Rows: [title, assignee, created, started, completed, priority, labels].
 */
export async function makeHistory(ctx, projectKey, rows) {
  return ctx.scene(`history.${projectKey}`, async (s) => {
    const project = ctx.need(`project.${projectKey}`);
    const content = csv([
      [
        "ID",
        "Title",
        "Status",
        "Assignee",
        "Priority",
        "Labels",
        "Created",
        "Started",
        "Completed",
        "Due Date",
      ],
      ...rows.map(
        ([title, who, created, started, completed, priority, labels], i) => [
          `OLD-${i + 1}`,
          title,
          completed === null ? "In Progress" : "Done",
          ctx.as(who).person.email,
          priority,
          labels ?? "",
          at(created, 9, 20),
          started === null ? "" : at(started, 10),
          completed === null ? "" : at(completed, 15, 40),
          completed === null ? "" : day(completed + 1),
        ],
      ),
    ]);
    const result = await s.post(
      "daniel",
      `/external-import/linear/${project.id}`,
      {
        content,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        options: { mode: "skip" },
      },
    );
    if (result.failed) {
      throw new Error(`${result.failed} rows: ${result.errors[0]?.message}`);
    }
    const tasks = await listTasks(ctx, project.id);
    const ids = {};
    for (const [title] of rows) {
      ids[title] = tasks.find((task) => task.title === title)?.id;
    }
    return ids;
  });
}

export async function listTasks(ctx, projectId) {
  const tasks = [];
  for (let page = 1; ; page += 1) {
    const board = await ctx.as("daniel").get(`/task/tasks/${projectId}`, {
      limit: 100,
      page,
      sortBy: "createdAt",
      sortOrder: "asc",
    });
    for (const column of board.data.columns) tasks.push(...column.tasks);
    tasks.push(...board.data.plannedTasks, ...board.data.archivedTasks);
    if (page >= board.pagination.totalPages) return tasks;
  }
}

/** A cycle with its tasks; past cycles too (tasks first, then the dates). */
export function makeCycle(ctx, projectKey, spec) {
  return ctx.scene(`cycle.${projectKey}.${spec.name}`, async (s) => {
    const project = ctx.need(`project.${projectKey}`);
    const cycle = await s.post("daniel", `/cycle/project/${project.id}`, {
      name: spec.name,
      description: spec.description,
      ownerId: ctx.uid(spec.owner),
    });
    const taskIds = spec.tasks.filter(Boolean);
    if (taskIds.length) {
      await s.post("daniel", `/cycle/${cycle.id}/tasks`, { taskIds });
    }
    await s.put("daniel", `/cycle/${cycle.id}`, {
      startDate: day(spec.start),
      endDate: day(spec.end),
    });
    return { id: cycle.id };
  });
}

export function makeModule(ctx, projectKey, spec) {
  return ctx.scene(`module.${projectKey}.${spec.name}`, async (s) => {
    const project = ctx.need(`project.${projectKey}`);
    const module = await s.post("daniel", `/module/project/${project.id}`, {
      name: spec.name,
      description: spec.description,
      status: spec.status,
      startDate: day(spec.start),
      targetDate: day(spec.target),
      leadId: ctx.uid(spec.lead),
      memberIds: ctx.uids(...spec.members),
    });
    await s.post("daniel", `/module/${module.id}/tasks`, {
      taskIds: spec.tasks.filter(Boolean),
    });
    for (const [url, title] of spec.links ?? []) {
      await s.post("daniel", `/module/${module.id}/links`, { url, title });
    }
    return { id: module.id };
  });
}

export { rowsOf };
