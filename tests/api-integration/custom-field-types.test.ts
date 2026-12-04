import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { refreshFormulaValues } from "../../apps/api/src/custom-field/formula-values";
import db, { schema } from "../../apps/api/src/database";
import {
  startExportRunner,
  stopExportRunner,
} from "../../apps/api/src/task-export/runner";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { exportScene, parseCsv } from "./helpers/task-exports";
import { idsByGroup, queryScene } from "./helpers/task-query";

type User = typeof schema.userTable.$inferSelect;
type Field = typeof schema.customFieldDefinitionTable.$inferSelect & {
  formula: { result: string; expression: unknown } | null;
};

beforeEach(async () => {
  // Exports run by hand below, not on the background runner.
  stopExportRunner();
  await resetTestDatabase();
});

afterAll(() => {
  startExportRunner();
});

async function scene() {
  const s = await queryScene();
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    user: User = s.owner,
  ) => {
    mockAuthenticatedSession(user);
    return s.app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  };
  const ok = async <T>(method: string, path: string, body?: unknown) => {
    const response = await call(method, path, body);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return JSON.parse(text) as T;
  };
  const fails = async (
    method: string,
    path: string,
    body: unknown,
    status: number,
    message?: RegExp,
    user?: User,
  ) => {
    const response = await call(method, path, body, user);
    const text = await response.text();
    expect(response.status, text).toBe(status);
    if (message) expect(text).toMatch(message);
  };
  const field = (body: Record<string, unknown>) =>
    ok<Field>("POST", "/custom-field", { projectId: s.project.id, ...body });
  const setValue = (taskId: string, fieldId: string, value: string) =>
    ok<{ value: string }>("PUT", "/custom-field/value", {
      taskId,
      fieldId,
      value,
    });
  const stored = async (taskId: string, fieldId: string) => {
    const [row] = await db
      .select({ value: schema.customFieldValueTable.value })
      .from(schema.customFieldValueTable)
      .where(
        and(
          eq(schema.customFieldValueTable.taskId, taskId),
          eq(schema.customFieldValueTable.fieldId, fieldId),
        ),
      );
    return row?.value ?? null;
  };
  return { ...s, call, ok, fails, field, setValue, stored };
}

describe("multi-select fields", () => {
  it("stores options in option order and refuses unknown ones", async () => {
    const s = await scene();
    const colours = await s.field({
      name: "Colours",
      type: "multi_select",
      options: ["Red", "Green", "Blue"],
    });
    const task = await s.createTask();
    const saved = await s.setValue(
      task.id,
      colours.id,
      '["Blue","Red","Blue"]',
    );
    expect(saved.value).toBe('["Red","Blue"]');
    await s.fails(
      "PUT",
      "/custom-field/value",
      { taskId: task.id, fieldId: colours.id, value: '["Pink"]' },
      400,
      /Invalid option/,
    );
    await s.fails(
      "PUT",
      "/custom-field/value",
      { taskId: task.id, fieldId: colours.id, value: "Red" },
      400,
      /JSON array/,
    );
    expect((await s.setValue(task.id, colours.id, "[]")).value).toBe("");
  });

  it("needs options, renames each element and keeps removed ones", async () => {
    const s = await scene();
    await s.fails(
      "POST",
      "/custom-field",
      { projectId: s.project.id, name: "Tags", type: "multi_select" },
      400,
      /at least one option/,
    );
    const tags = await s.field({
      name: "Tags",
      type: "multi_select",
      options: ["Red", "Blue"],
      defaultValue: '["Blue"]',
    });
    const task = await s.createTask();
    await s.setValue(task.id, tags.id, '["Red","Blue"]');
    const edited = await s.ok<Field>("PATCH", `/custom-field/${tags.id}`, {
      options: ["Crimson", "Blue"],
      renamedOptions: [{ from: "Red", to: "Crimson" }],
    });
    expect(edited.options).toEqual(["Crimson", "Blue"]);
    expect(await s.stored(task.id, tags.id)).toBe('["Crimson","Blue"]');

    // Removing an option keeps it on the task; it can stay, not be added.
    // The default held the removed option, so it is cleared with it.
    await s.ok("PATCH", `/custom-field/${tags.id}`, {
      options: ["Crimson"],
      defaultValue: null,
    });
    expect(
      (await s.setValue(task.id, tags.id, '["Blue","Crimson"]')).value,
    ).toBe('["Crimson","Blue"]');
    const other = await s.createTask();
    await s.fails(
      "PUT",
      "/custom-field/value",
      { taskId: other.id, fieldId: tags.id, value: '["Blue"]' },
      400,
    );
  });

  it("filters by any element, groups per element and lists elements", async () => {
    const s = await scene();
    const tags = await s.field({
      name: "Tags",
      type: "multi_select",
      options: ["Red", "Blue", "Green"],
    });
    const both = await s.createTask();
    const red = await s.createTask();
    const none = await s.createTask();
    await s.setValue(both.id, tags.id, '["Red","Blue"]');
    await s.setValue(red.id, tags.id, '["Red"]');
    const condition = (operator: string, values: string[]) => ({
      key: "customField",
      operator,
      values,
      fieldId: tags.id,
    });
    expect(await s.ids(condition("in", ["Blue"]))).toEqual([both.id]);
    expect(await s.ids(condition("in", ["Red"]))).toEqual(
      [both.id, red.id].sort(),
    );
    expect(await s.ids(condition("in", ["none"]))).toEqual([none.id]);
    expect(await s.ids(condition("notIn", ["Blue"]))).toEqual(
      [red.id, none.id].sort(),
    );

    const grouped = await s.query({
      display: { groupBy: `customField:${tags.id}` },
    });
    const groups = idsByGroup(grouped);
    expect(groups["value:Red"]?.sort()).toEqual([both.id, red.id].sort());
    expect(groups["value:Blue"]).toEqual([both.id]);
    expect(groups.none).toEqual([none.id]);
    expect(grouped.groups.map((group) => group.key)).toEqual([
      "value:Red",
      "value:Blue",
      "none",
    ]);

    const filterValues = await s.ok<{ fieldId: string; values: string[] }[]>(
      "GET",
      `/custom-field/project/${s.project.id}/filter-values`,
    );
    expect(
      filterValues.find((entry) => entry.fieldId === tags.id)?.values.sort(),
    ).toEqual(["Blue", "Red"]);
  });
});

describe("person fields", () => {
  it("takes members who can see the project and keeps former ones", async () => {
    const s = await scene();
    const approvers = await s.field({ name: "Approvers", type: "person" });
    const task = await s.createTask();
    const saved = await s.setValue(
      task.id,
      approvers.id,
      JSON.stringify([s.ben.id, s.cara.id, s.ben.id]),
    );
    expect(JSON.parse(saved.value)).toEqual([s.ben.id, s.cara.id]);

    // Someone of another workspace.
    const stranger = (await createWorkspaceMember()).user;
    await s.fails(
      "PUT",
      "/custom-field/value",
      {
        taskId: task.id,
        fieldId: approvers.id,
        value: JSON.stringify([stranger.id]),
      },
      400,
      /can see this project/,
    );

    // Cara leaves: she stays on the task, but can't be added again.
    await db
      .delete(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, s.cara.id));
    await s.setValue(task.id, approvers.id, JSON.stringify([s.cara.id]));
    const other = await s.createTask();
    await s.fails(
      "PUT",
      "/custom-field/value",
      {
        taskId: other.id,
        fieldId: approvers.id,
        value: JSON.stringify([s.cara.id]),
      },
      400,
    );
  });

  it("refuses people who can't see a restricted project", async () => {
    const s = await scene();
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.project.id));
    const approvers = await s.field({ name: "Approvers", type: "person" });
    const task = await s.createTask();
    await s.fails(
      "PUT",
      "/custom-field/value",
      {
        taskId: task.id,
        fieldId: approvers.id,
        value: JSON.stringify([s.ben.id]),
      },
      400,
      /can see this project/,
    );
    // The owner sees every project.
    await s.setValue(task.id, approvers.id, JSON.stringify([s.owner.id]));
  });

  it("can't be required or have a default, and groups with names", async () => {
    const s = await scene();
    await s.fails(
      "POST",
      "/custom-field",
      {
        projectId: s.project.id,
        name: "Owner",
        type: "person",
        required: true,
        defaultValue: JSON.stringify([s.ben.id]),
      },
      400,
      /can't be required/,
    );
    const approvers = await s.field({ name: "Approvers", type: "person" });
    const task = await s.createTask();
    await s.setValue(task.id, approvers.id, JSON.stringify([s.ben.id]));
    const grouped = await s.query({
      display: { groupBy: `customField:${approvers.id}` },
    });
    expect(idsByGroup(grouped)[`value:${s.ben.id}`]).toEqual([task.id]);
    expect(grouped.meta.users.map((user) => user.name)).toContain("Ben");
    expect(
      await s.ids({
        key: "customField",
        operator: "in",
        values: [s.ben.id],
        fieldId: approvers.id,
      }),
    ).toEqual([task.id]);
  });
});

describe("url and date-time fields", () => {
  it("only stores http and https addresses", async () => {
    const s = await scene();
    const link = await s.field({ name: "Evidence", type: "url" });
    const task = await s.createTask();
    expect(
      (await s.setValue(task.id, link.id, "https://Example.com/a?b=1")).value,
    ).toBe("https://example.com/a?b=1");
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "example.com",
      "https://user:secret@example.com",
    ]) {
      await s.fails(
        "PUT",
        "/custom-field/value",
        { taskId: task.id, fieldId: link.id, value },
        400,
        /http/,
      );
    }
    await s.fails(
      "POST",
      "/custom-field",
      {
        projectId: s.project.id,
        name: "Bad default",
        type: "url",
        defaultValue: "javascript:alert(1)",
      },
      400,
    );
  });

  it("stores date-times in UTC and sorts by time", async () => {
    const s = await scene();
    const stopped = await s.field({ name: "Stopped", type: "datetime" });
    const late = await s.createTask();
    const early = await s.createTask();
    expect(
      (await s.setValue(late.id, stopped.id, "2026-12-04T09:00:00+05:30"))
        .value,
    ).toBe("2026-12-04T03:30:00.000Z");
    await s.setValue(early.id, stopped.id, "2026-12-04T01:00:00Z");
    await s.fails(
      "PUT",
      "/custom-field/value",
      { taskId: early.id, fieldId: stopped.id, value: "2026-12-04T01:00" },
      400,
      /offset/,
    );
    const sortedResult = await s.query({
      display: {
        orderBy: { field: `customField:${stopped.id}`, direction: "asc" },
      },
    });
    const order = sortedResult.groups.flatMap((group) => group.taskIds ?? []);
    expect(order.indexOf(early.id)).toBeLessThan(order.indexOf(late.id));
  });
});

describe("formula fields", () => {
  it("computes on create and when an input changes, and refuses values", async () => {
    const s = await scene();
    const qty = await s.field({ name: "Quantity", type: "number" });
    const cost = await s.field({ name: "Unit cost", type: "number" });
    const task = await s.createTask();
    await s.setValue(task.id, qty.id, "3");
    await s.setValue(task.id, cost.id, "2.5");

    const total = await s.field({
      name: "Total",
      type: "formula",
      formula: {
        expression: {
          type: "arithmetic",
          op: "add",
          left: {
            type: "arithmetic",
            op: "multiply",
            left: { type: "field", fieldId: qty.id },
            right: { type: "field", fieldId: cost.id },
          },
          right: { type: "number", value: 10 },
        },
      },
    });
    expect(total.formula?.result).toBe("number");
    expect(await s.stored(task.id, total.id)).toBe("17.5");

    await s.setValue(task.id, qty.id, "4");
    expect(await s.stored(task.id, total.id)).toBe("20");
    await s.setValue(task.id, cost.id, "");
    expect(await s.stored(task.id, total.id)).toBe("");

    await s.fails(
      "PUT",
      "/custom-field/value",
      { taskId: task.id, fieldId: total.id, value: "99" },
      400,
      /calculated/,
    );
    await s.fails(
      "PUT",
      "/custom-field/value/bulk",
      { taskIds: [task.id], fieldId: total.id, value: "99" },
      400,
      /calculated/,
    );
  });

  it("adds business days to a task date and follows date edits", async () => {
    const s = await scene();
    const task = await s.createTask({
      dueDate: new Date("2026-12-04T00:00:00Z"),
    });
    const deadline = await s.field({
      name: "Claim deadline",
      type: "formula",
      formula: {
        expression: {
          type: "addDays",
          date: { type: "taskDate", date: "dueDate" },
          days: { type: "number", value: 3 },
          unit: "businessDays",
        },
      },
    });
    expect(deadline.formula?.result).toBe("date");
    // Friday + 3 working days is Wednesday.
    expect(await s.stored(task.id, deadline.id)).toBe("2026-12-09");

    await db
      .update(schema.taskTable)
      .set({ dueDate: new Date("2026-12-07T00:00:00Z") })
      .where(eq(schema.taskTable.id, task.id));
    await refreshFormulaValues({
      projectId: s.project.id,
      taskIds: [task.id],
      changedTaskDates: ["dueDate"],
    });
    expect(await s.stored(task.id, deadline.id)).toBe("2026-12-10");

    // A holiday on the Tuesday pushes it one more day.
    await db
      .update(schema.workspaceTable)
      .set({ holidays: ["2026-12-08"] })
      .where(eq(schema.workspaceTable.id, s.workspaceId));
    await refreshFormulaValues({
      projectId: s.project.id,
      calendarChanged: true,
    });
    expect(await s.stored(task.id, deadline.id)).toBe("2026-12-11");
  });

  it("sorts and filters by a number formula", async () => {
    const s = await scene();
    const qty = await s.field({ name: "Quantity", type: "number" });
    const double = await s.field({
      name: "Double",
      type: "formula",
      formula: {
        expression: {
          type: "arithmetic",
          op: "multiply",
          left: { type: "field", fieldId: qty.id },
          right: { type: "number", value: 2 },
        },
      },
    });
    const ten = await s.createTask();
    const nine = await s.createTask();
    await s.setValue(ten.id, qty.id, "5");
    await s.setValue(nine.id, qty.id, "4.5");
    const result = await s.query({
      display: {
        orderBy: { field: `customField:${double.id}`, direction: "asc" },
      },
    });
    const order = result.groups.flatMap((group) => group.taskIds ?? []);
    // Numeric, not text, order: 9 before 10.
    expect(order.indexOf(nine.id)).toBeLessThan(order.indexOf(ten.id));
    expect(
      await s.ids({
        key: "customField",
        operator: "in",
        values: ["10"],
        fieldId: double.id,
      }),
    ).toEqual([ten.id]);
  });

  it("refuses chains, wrong types, defaults and deleting an input", async () => {
    const s = await scene();
    const qty = await s.field({ name: "Quantity", type: "number" });
    const notes = await s.field({ name: "Notes", type: "text" });
    const double = await s.field({
      name: "Double",
      type: "formula",
      formula: {
        expression: {
          type: "arithmetic",
          op: "multiply",
          left: { type: "field", fieldId: qty.id },
          right: { type: "number", value: 2 },
        },
      },
    });
    const create = (formula: unknown, extra: Record<string, unknown> = {}) =>
      s.fails(
        "POST",
        "/custom-field",
        {
          projectId: s.project.id,
          name: "F",
          type: "formula",
          formula,
          ...extra,
        },
        400,
      );
    await create({
      expression: {
        type: "arithmetic",
        op: "add",
        left: { type: "field", fieldId: double.id },
        right: { type: "number", value: 1 },
      },
    });
    await create({
      expression: {
        type: "arithmetic",
        op: "add",
        left: { type: "field", fieldId: notes.id },
        right: { type: "number", value: 1 },
      },
    });
    await create(
      { expression: { type: "number", value: 1 } },
      { required: true },
    );
    await create(undefined);
    await create({ expression: { type: "script", source: "process.exit()" } });

    await s.fails(
      "DELETE",
      `/custom-field/${qty.id}`,
      undefined,
      400,
      /Double/,
    );
    // Replacing the formula frees the input.
    await s.ok("PATCH", `/custom-field/${double.id}`, {
      formula: { expression: { type: "number", value: 7 } },
    });
    await s.ok("DELETE", `/custom-field/${qty.id}`);
  });

  it("keeps field management to project:update", async () => {
    const s = await scene();
    await s.fails(
      "POST",
      "/custom-field",
      {
        projectId: s.project.id,
        name: "F",
        type: "formula",
        formula: { expression: { type: "number", value: 1 } },
      },
      403,
      undefined,
      s.ben,
    );
    const tags = await s.field({
      name: "Tags",
      type: "multi_select",
      options: ["A"],
    });
    const task = await s.createTask();
    await s.fails(
      "PUT",
      "/custom-field/value",
      { taskId: task.id, fieldId: tags.id, value: '["A"]' },
      403,
      undefined,
      s.viewer,
    );
  });
});

describe("export of the new types", () => {
  it("writes readable cells and keeps stored values in JSON", async () => {
    const s = await exportScene();
    const project = s.web.project.id;
    const fields = await db
      .insert(schema.customFieldDefinitionTable)
      .values([
        {
          projectId: project,
          name: "Tags",
          type: "multi_select",
          options: ["Red", "Blue"],
          position: 1,
        },
        { projectId: project, name: "Approvers", type: "person", position: 2 },
        { projectId: project, name: "Evidence", type: "url", position: 3 },
        {
          projectId: project,
          name: "Total",
          type: "formula",
          position: 4,
          formula: {
            result: "number",
            expression: { type: "number", value: 12.5 },
          },
        },
      ])
      .returning();
    const [tags, approvers, evidence, total] = fields;
    if (!tags || !approvers || !evidence || !total) throw new Error("fields");
    const task = await s.createTask();
    await db.insert(schema.customFieldValueTable).values([
      { taskId: task.id, fieldId: tags.id, value: '["Red","Blue"]' },
      {
        taskId: task.id,
        fieldId: approvers.id,
        value: JSON.stringify([s.mia.id, "user-gone"]),
      },
      { taskId: task.id, fieldId: evidence.id, value: "https://example.com/" },
      { taskId: task.id, fieldId: total.id, value: "12.5" },
    ]);

    const row = await s.runExport(s.mia, {
      format: "csv",
      projectIds: [project],
    });
    expect(row.status).toBe("completed");
    const raw = (await s.download(s.mia, row.id)).toString("utf8");
    const [header, ...rows] = parseCsv(raw.slice(1));
    const cell = (name: string) =>
      rows[0]?.[header?.indexOf(`Custom: ${name}`) ?? -1];
    expect(cell("Tags")).toBe("Red, Blue");
    expect(cell("Approvers")).toBe("Mia, Former member");
    expect(cell("Evidence")).toBe("https://example.com/");
    expect(cell("Total")).toBe("12.5");

    const jsonRow = await s.runExport(s.mia, {
      format: "json",
      projectIds: [project],
    });
    const document = JSON.parse(
      (await s.download(s.mia, jsonRow.id)).toString("utf8"),
    );
    const exported = document.tasks[0].customFields;
    expect(exported).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Tags",
          value: '["Red","Blue"]',
          items: ["Red", "Blue"],
        }),
        expect.objectContaining({
          name: "Approvers",
          items: ["Mia", "Former member"],
        }),
      ]),
    );
  });
});
