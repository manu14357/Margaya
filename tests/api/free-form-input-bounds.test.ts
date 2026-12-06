import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));

const { externalImportOptions } = await import(
  "../../apps/api/src/external-import/schema"
);
const { statusFor: externalStatusFor } = await import(
  "../../apps/api/src/external-import/plan"
);
const { mappedValue } = await import("../../apps/api/src/jira-import/mapping");
const { priorityFor, statusFor: jiraStatusFor } = await import(
  "../../apps/api/src/jira-import/plan"
);
const { jiraImportOptions, MAX_MAPPING_ENTRIES } = await import(
  "../../apps/api/src/jira-import/schema"
);
const { createNotificationBody, MAX_NOTIFICATION_EVENT_BYTES } = await import(
  "../../apps/api/src/notification/schema"
);

// Free-form request maps are bounded to what they need, and names from an
// import file never pick up inherited object keys.

const many = (count: number) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`s${index}`, "to-do"]),
  );

describe("import mappings", () => {
  it("accepts ordinary maps and refuses oversized ones", () => {
    for (const schema of [jiraImportOptions, externalImportOptions]) {
      expect(
        schema.safeParse({
          statusMap: { "To Do": "backlog" },
          priorityMap: { High: "urgent" },
        }).success,
      ).toBe(true);
      expect(
        schema.safeParse({ statusMap: many(MAX_MAPPING_ENTRIES) }).success,
      ).toBe(true);
      expect(
        schema.safeParse({ statusMap: many(MAX_MAPPING_ENTRIES + 1) }).success,
      ).toBe(false);
      expect(
        schema.safeParse({ statusMap: { "To Do": "x".repeat(129) } }).success,
      ).toBe(false);
      expect(
        schema.safeParse({ statusMap: { ["x".repeat(1_001)]: "done" } })
          .success,
      ).toBe(false);
    }
  });

  it("reads only the user's own choices, never inherited keys", () => {
    const map = { "To Do": "backlog" };
    expect(mappedValue(map, "To Do")).toBe("backlog");
    expect(mappedValue(map, "constructor")).toBeUndefined();
    expect(mappedValue(map, "toString")).toBeUndefined();
    expect(mappedValue(undefined, "To Do")).toBeUndefined();

    const columns = [
      { slug: "to-do", name: "To Do", group: "unstarted" as const },
    ];
    const jiraOptions = jiraImportOptions.parse({
      statusMap: { "To Do": "to-do" },
      priorityMap: { High: "urgent" },
    });
    const jiraContext = { columns, options: jiraOptions } as Parameters<
      typeof jiraStatusFor
    >[1];
    expect(
      jiraStatusFor(
        {
          status: "constructor",
          statusCategory: "toString",
        } as Parameters<typeof jiraStatusFor>[0],
        jiraContext,
      ),
    ).toBe("planned");
    expect(
      priorityFor(
        { priority: "constructor" } as Parameters<typeof priorityFor>[0],
        jiraOptions,
      ),
    ).toBe("no-priority");

    const externalContext = {
      columns,
      options: externalImportOptions.parse({
        statusMap: { Doing: "to-do" },
      }),
    } as Parameters<typeof externalStatusFor>[1];
    expect(
      externalStatusFor(
        { status: "constructor", statusCategory: "" } as Parameters<
          typeof externalStatusFor
        >[0],
        externalContext,
      ),
    ).toBe("planned");
  });
});

describe("notification eventData", () => {
  it("is bounded in size", () => {
    expect(
      createNotificationBody.safeParse({
        type: "info",
        eventData: { taskId: "t1" },
      }).success,
    ).toBe(true);
    expect(
      createNotificationBody.safeParse({ type: "info", eventData: null })
        .success,
    ).toBe(true);
    expect(
      createNotificationBody.safeParse({
        type: "info",
        eventData: { blob: "x".repeat(MAX_NOTIFICATION_EVENT_BYTES) },
      }).success,
    ).toBe(false);
  });
});
