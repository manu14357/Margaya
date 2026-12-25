import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { resetTestDatabase } from "./helpers/database";
import { json, taskDetailScene } from "./helpers/task-detail";

// Values of the right type that a record still can't be saved with: they
// answer 400 in plain words, never 500, and change nothing.

beforeEach(async () => {
  await resetTestDatabase();
});

const newTask = {
  title: "Pump",
  description: "",
  priority: "low",
  status: "to-do",
};

describe("API integration: value limits", () => {
  it("refuses a task without a title and keeps old untitled tasks editable", async () => {
    const { as, member, project, createTask } = await taskDetailScene();
    const call = as(member);
    const task = await createTask({ title: "" });
    for (const title of ["", "   ", "x".repeat(501)]) {
      const response = await call(
        `/task/${project.id}`,
        json("POST", { ...newTask, title }),
      );
      expect(response.status).toBe(400);
    }
    const created = await call(
      `/task/${project.id}`,
      json("POST", { ...newTask, title: "  Pump  " }),
    );
    expect(await created.json()).toMatchObject({ title: "Pump" });

    const blank = await call(
      `/task/title/${task.id}`,
      json("PUT", { title: " " }),
    );
    expect(blank.status).toBe(400);
    const full = {
      ...newTask,
      projectId: project.id,
      position: 1,
      priority: "high",
    };
    const echoed = await call(
      `/task/${task.id}`,
      json("PUT", { ...full, title: "" }),
    );
    expect(echoed.status).toBe(200);
    const emptied = await call(
      `/task/${task.id}`,
      json("PUT", { ...full, title: " " }),
    );
    expect(emptied.status).toBe(400);
  });

  it("answers 400 for text and dates the database can't hold", async () => {
    const { as, member, project, workspace, createTask } =
      await taskDetailScene();
    const task = await createTask();
    const call = as(member);
    const nul = await call(
      `/task/title/${task.id}`,
      json("PUT", { title: "a\u0000b" }),
    );
    expect(nul.status).toBe(400);
    expect(await nul.text()).toMatch(/control characters/);
    const search = await call(`/search?workspaceId=${workspace.id}&q=%00`);
    expect(search.status).toBe(400);
    for (const dueDate of ["2026-02-30", "+275760-01-01T00:00:00Z"]) {
      const response = await call(
        `/task/due-date/${task.id}`,
        json("PUT", { dueDate }),
      );
      expect(response.status).toBe(400);
    }
    const list = await call(`/task/tasks/${project.id}?dueBefore=soon`);
    expect(list.status).toBe(400);
  });

  it("keeps start before due and re-arms reminders in a bulk change", async () => {
    const { as, member, createTask } = await taskDetailScene();
    const call = as(member);
    const task = await createTask({
      startDate: new Date("2026-11-05T00:00:00Z"),
      dueDate: new Date("2026-11-06T00:00:00Z"),
    });
    await db
      .insert(schema.taskReminderSentTable)
      .values({ taskId: task.id, reminderType: "due" });
    const setDue = (value: string) =>
      call(
        "/task/bulk",
        json("PATCH", {
          taskIds: [task.id],
          operation: "updateDueDate",
          value,
        }),
      );
    const reminders = () =>
      db
        .select()
        .from(schema.taskReminderSentTable)
        .where(eq(schema.taskReminderSentTable.taskId, task.id));

    expect((await setDue("2026-11-01")).status).toBe(400);
    const single = await call(
      `/task/due-date/${task.id}`,
      json("PUT", { dueDate: "2026-11-01" }),
    );
    expect(single.status).toBe(400);
    expect((await setDue("2026-11-06")).status).toBe(200);
    expect(await reminders()).toHaveLength(1);
    expect((await setDue("2026-11-20")).status).toBe(200);
    expect(await reminders()).toHaveLength(0);
  });

  it("imports the good rows and says what is wrong with the others", async () => {
    const { as, admin, project } = await taskDetailScene();
    const row = (extra: object) => ({
      title: "Row",
      status: "to-do",
      ...extra,
    });
    const response = await as(admin)(
      `/task/import/${project.id}`,
      json("POST", {
        tasks: [
          row({}),
          row({ title: " " }),
          row({ dueDate: "2026-02-30" }),
          row({ startDate: "2026-03-02", dueDate: "2026-03-01" }),
        ],
      }),
    );
    expect(response.status).toBe(200);
    const { results } = (await response.json()) as {
      results: { successful: number; tasks: { error?: string }[] };
    };
    expect(results.successful).toBe(1);
    expect(results.tasks.map((task) => task.error)).toEqual([
      undefined,
      "The task has no title",
      'Invalid due date "2026-02-30"',
      "The start date is after the due date",
    ]);
  });

  it("refuses project names and keys that can't be used", async () => {
    const { as, admin, workspace, project } = await taskDetailScene();
    const call = as(admin);
    const create = (body: object) =>
      call(
        "/project",
        json("POST", {
          name: "Pumps",
          slug: "PMP",
          icon: "Layout",
          workspaceId: workspace.id,
          ...body,
        }),
      );
    for (const body of [
      { name: "  " },
      { slug: "" },
      { slug: "a b" },
      { slug: "a/b" },
      { slug: "X".repeat(51) },
    ]) {
      expect((await create(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await create({ slug: "НАС-1" })).status).toBe(200);

    // A project whose key predates the rule keeps it.
    await db
      .update(schema.projectTable)
      .set({ slug: "old key" })
      .where(eq(schema.projectTable.id, project.id));
    const update = (body: object) =>
      call(
        `/project/${project.id}`,
        json("PUT", {
          name: "Web",
          slug: "old key",
          icon: "Layout",
          description: "",
          isPublic: false,
          ...body,
        }),
      );
    expect((await update({})).status).toBe(200);
    expect((await update({ slug: "new key" })).status).toBe(400);
    expect((await update({ name: " " })).status).toBe(400);
  });

  it("refuses blank comments, blank field names and numbers that aren't", async () => {
    const { as, admin, project, createTask } = await taskDetailScene();
    const call = as(admin);
    const task = await createTask();
    const comment = await call(
      `/comment/${task.id}`,
      json("POST", { content: " \n " }),
    );
    expect(comment.status).toBe(400);
    const field = (name: string) =>
      call(
        "/custom-field",
        json("POST", { projectId: project.id, name, type: "number" }),
      );
    expect((await field("  ")).status).toBe(400);
    const { id: fieldId } = (await (await field("Weight")).json()) as {
      id: string;
    };
    const set = (value: string) =>
      call(
        "/custom-field/value",
        json("PUT", { taskId: task.id, fieldId, value }),
      );
    for (const value of ["Infinity", "1e400", "0x10", "1,5"]) {
      expect((await set(value)).status, value).toBe(400);
    }
    for (const value of ["-0.5", "1e3", ".5", "0"]) {
      expect((await set(value)).status, value).toBe(200);
    }
  });
});
