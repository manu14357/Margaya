import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINDABLE_RECORD_TYPES,
  READABLE_RECORD_TYPES,
} from "../../apps/api/src/app-record/fact-types";
import { mcpToolAnnotations } from "../../apps/api/src/mcp/annotations";
import { mcpToolOutputSchema } from "../../apps/api/src/mcp/output";
import {
  FINDABLE_TYPES,
  READABLE_TYPES,
} from "../../apps/api/src/mcp/record-tools";
import {
  type McpToolRegistrar,
  registerMcpTools,
} from "../../apps/api/src/mcp/tools";
import { PROJECT_FEATURE_KEYS } from "../../apps/api/src/project/features";

type ToolCallback = (args: unknown) => Promise<{
  content: Array<{ text: string }>;
  isError?: boolean;
}>;

function collectTools() {
  const tools = new Map<string, ToolCallback>();
  const registrar: McpToolRegistrar = {
    registerTool: (name, _config, callback) => tools.set(name, callback),
  };
  registerMcpTools(registrar, "http://api.test", "test-token");
  return tools;
}

const tools = collectTools();

function call(name: string, args: unknown = {}) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`Tool ${name} is not registered`);
  return tool(args);
}

let apiFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  apiFetch = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", apiFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function lastRequest() {
  const [input, init] = apiFetch.mock.calls.at(-1) as [
    RequestInfo | URL,
    RequestInit | undefined,
  ];
  return {
    url: String(input),
    method: init?.method ?? "GET",
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
    auth: new Headers(init?.headers).get("authorization"),
  };
}

describe("MCP tool catalog", () => {
  it("says who the caller is without handing back the credential", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        session: { id: "s1", userId: "u1", token: "test-token" },
        user: { id: "u1", name: "Mia" },
      }),
    );
    const result = await call("whoami");
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      session: { id: "s1", userId: "u1" },
      user: { id: "u1", name: "Mia" },
    });
    expect(JSON.stringify(result)).not.toContain("test-token");

    // Signed out, the API answers null; that passes through.
    apiFetch.mockResolvedValueOnce(Response.json(null));
    expect((await call("whoami")).content[0]?.text).toBe("null");
  });

  it("resolves workspace members", async () => {
    await call("list_workspace_members", { workspaceId: "ws 1" });

    const request = lastRequest();
    expect(request.url).toBe("http://api.test/api/workspace/ws%201/members");
    expect(request.auth).toBe("Bearer test-token");
  });

  it("posts a comment, or a reply in a thread with parentId", async () => {
    await call("create_task_comment", { taskId: "t 1", content: "Hi" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/comment/t%201",
      method: "POST",
      body: { content: "Hi" },
    });

    await call("create_task_comment", {
      taskId: "t1",
      content: "Agreed",
      parentId: "c1",
    });
    expect(lastRequest().body).toEqual({ content: "Agreed", parentId: "c1" });
  });

  it("passes only the search filters that were supplied", async () => {
    await call("search", { q: "login bug" });
    expect(lastRequest().url).toBe("http://api.test/api/search?q=login+bug");

    await call("search", {
      q: "login bug",
      type: "tasks",
      projectId: "p1",
      limit: 5,
    });
    const url = new URL(lastRequest().url);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "login bug",
      type: "tasks",
      projectId: "p1",
      limit: "5",
    });
  });

  it("posts task queries to the query engine", async () => {
    await call("query_tasks", {
      workspaceId: "ws1",
      projectIds: ["p1"],
      filters: { key: "assignee", operator: "in", values: ["me"] },
      groupBy: "priority",
      orderBy: "dueDate",
      orderDirection: "asc",
      include: ["labels"],
      limit: 20,
      timeZone: "Asia/Kolkata",
    });

    const request = lastRequest();
    expect(request.url).toBe("http://api.test/api/task-query");
    expect(request.method).toBe("POST");
    expect(request.body).toEqual({
      workspaceId: "ws1",
      scope: { projectIds: ["p1"] },
      filters: { key: "assignee", operator: "in", values: ["me"] },
      display: {
        groupBy: "priority",
        orderBy: { field: "dueDate", direction: "asc" },
      },
      include: ["labels"],
      page: { limit: 20 },
      context: { timeZone: "Asia/Kolkata" },
    });
  });

  it("rejects an unknown task query grouping", async () => {
    const result = await call("query_tasks", {
      workspaceId: "ws1",
      groupBy: "colour",
    });
    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("rejects a search limit above the API maximum", async () => {
    const result = await call("search", { q: "x", limit: 500 });

    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("lists the columns whose slugs are valid task statuses", async () => {
    await call("list_project_columns", { projectId: "p1" });

    expect(lastRequest().url).toBe("http://api.test/api/column/p1");
  });

  it("deletes a task", async () => {
    await call("delete_task", { taskId: "t1" });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/t1",
      method: "DELETE",
    });
  });

  it("restores a task from the trash", async () => {
    await call("restore_task", { taskId: "t1" });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/trash/task/t1/restore",
      method: "POST",
    });
  });

  it("assigns and unassigns a task", async () => {
    await call("update_task_assignee", { taskId: "t1", userId: "u1" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/assignee/t1",
      method: "PUT",
      body: { userId: "u1" },
    });

    await call("update_task_assignee", { taskId: "t1", userId: null });
    expect(lastRequest().body).toEqual({ userId: null });
  });

  it("rejects an empty assignee id rather than sending it", async () => {
    const result = await call("update_task_assignee", {
      taskId: "t1",
      userId: "",
    });

    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("sets and clears a due date", async () => {
    await call("update_task_due_date", {
      taskId: "t1",
      dueDate: "2026-09-01T10:00:00Z",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/due-date/t1",
      method: "PUT",
      body: { dueDate: "2026-09-01T10:00:00Z" },
    });

    await call("update_task_due_date", { taskId: "t1" });
    expect(lastRequest().body).toEqual({});
  });

  it("rejects a due date that is not an ISO date-time", async () => {
    const result = await call("update_task_due_date", {
      taskId: "t1",
      dueDate: "next tuesday",
    });

    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("reads time entries for a task and by id", async () => {
    await call("list_task_time_entries", { taskId: "t1" });
    expect(lastRequest().url).toBe("http://api.test/api/time-entry/task/t1");

    await call("get_time_entry", { id: "te1" });
    expect(lastRequest().url).toBe("http://api.test/api/time-entry/te1");
  });

  it("creates a running time entry when endTime is omitted", async () => {
    await call("create_time_entry", {
      taskId: "t1",
      startTime: "2026-08-10T09:00:00Z",
    });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/time-entry",
      method: "POST",
      body: { taskId: "t1", startTime: "2026-08-10T09:00:00Z" },
    });
    expect(lastRequest().body).not.toHaveProperty("endTime");
  });

  it("updates a time entry", async () => {
    await call("update_time_entry", {
      id: "te1",
      startTime: "2026-08-10T09:00:00Z",
      endTime: "2026-08-10T10:30:00Z",
      description: "pairing",
    });

    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/time-entry/te1",
      method: "PUT",
      body: {
        startTime: "2026-08-10T09:00:00Z",
        endTime: "2026-08-10T10:30:00Z",
        description: "pairing",
      },
    });
  });

  it("reads task activity and notifications", async () => {
    await call("list_task_activity", { taskId: "t1" });
    expect(lastRequest().url).toBe("http://api.test/api/activity/t1");

    await call("list_notifications");
    expect(lastRequest().url).toBe("http://api.test/api/notification");
  });

  it("sets and patches the assignee list", async () => {
    await call("set_task_assignees", {
      taskId: "t 1",
      assigneeIds: ["u1", "u2"],
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/assignees/t%201",
      method: "PUT",
      body: { assigneeIds: ["u1", "u2"] },
    });

    await call("update_task_assignees", { taskId: "t1", add: ["u3"] });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/assignees/t1",
      method: "PATCH",
      body: { add: ["u3"] },
    });

    await call("update_task_assignees", {
      taskId: "t1",
      add: ["u3"],
      remove: ["u1"],
    });
    expect(lastRequest().body).toEqual({ add: ["u3"], remove: ["u1"] });
  });

  it("rejects more than 20 assignees before calling the API", async () => {
    const result = await call("set_task_assignees", {
      taskId: "t1",
      assigneeIds: Array.from({ length: 21 }, (_, i) => `u${i}`),
    });
    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("creates a task with an assignee list", async () => {
    await call("create_task", {
      projectId: "p1",
      title: "Shared",
      description: "",
      priority: "low",
      status: "to-do",
      assigneeIds: ["u1", "u2"],
      userId: "u9",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/p1",
      method: "POST",
    });
    expect(lastRequest().body).toMatchObject({ assigneeIds: ["u1", "u2"] });
    expect(lastRequest().body).not.toHaveProperty("userId");
  });

  it("creates a subtask by passing the parent with the create", async () => {
    await call("create_task", {
      projectId: "p1",
      title: "Child",
      description: "",
      priority: "low",
      status: "to-do",
      parentId: "t-parent",
    });
    expect(lastRequest().body).toMatchObject({ parentId: "t-parent" });
  });

  it("updates a task, echoing the first assignee unless a list is given", async () => {
    const existing = {
      id: "t1",
      title: "T",
      description: "D",
      status: "to-do",
      priority: "low",
      projectId: "p1",
      position: 3,
      userId: "u1",
      assigneeIds: ["u1", "u2"],
    };
    apiFetch.mockImplementation(async (_input, init?: RequestInit) =>
      Response.json(init?.method === "PUT" ? { ok: true } : existing),
    );

    await call("update_task", { taskId: "t1", status: "done" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task/t1",
      method: "PUT",
      body: { status: "done", userId: "u1" },
    });
    expect(lastRequest().body).not.toHaveProperty("assigneeIds");

    await call("update_task", { taskId: "t1", assigneeIds: ["u2"] });
    expect(lastRequest().body).toMatchObject({ assigneeIds: ["u2"] });
    expect(lastRequest().body).not.toHaveProperty("userId");

    await call("update_task", { taskId: "t1", assigneeIds: null });
    expect(lastRequest().body).toMatchObject({ assigneeIds: [] });
  });

  it("surfaces an API failure as a tool error", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({ message: "Task not found" }, { status: 404 }),
    );

    const result = await call("delete_task", { taskId: "missing" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Task not found");
  });

  it("accepts every relation name, inverse names included", () => {
    const schemas = new Map<string, { parse: (value: unknown) => unknown }>();
    registerMcpTools(
      {
        registerTool: (name, config) =>
          schemas.set(
            name,
            (config as { inputSchema: { parse: (value: unknown) => unknown } })
              .inputSchema,
          ),
      },
      "http://api.test",
      "test-token",
    );
    const schema = schemas.get("create_task_relation");
    const names = [
      "subtask",
      "blocks",
      "blocking",
      "blocked_by",
      "related",
      "duplicate",
      "start_before",
      "start_after",
      "finish_before",
      "finish_after",
    ];
    for (const relationType of names) {
      expect(() =>
        schema?.parse({ sourceTaskId: "a", targetTaskId: "b", relationType }),
      ).not.toThrow();
    }
    expect(() =>
      schema?.parse({
        sourceTaskId: "a",
        targetTaskId: "b",
        relationType: "depends_on",
      }),
    ).toThrow();
  });

  it("sets and clears a parent through the parent route", async () => {
    await call("set_task_parent", { taskId: "t 1", parentTaskId: "t2" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/task-relation/parent/t%201",
      method: "PUT",
      body: { parentTaskId: "t2" },
    });

    await call("set_task_parent", { taskId: "t1", parentTaskId: null });
    expect(lastRequest().body).toEqual({ parentTaskId: null });
  });
});

describe("project template tools", () => {
  it("lists templates, passing only the filters that were given", async () => {
    await call("list_project_templates");
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/project-template",
      method: "GET",
    });

    await call("list_project_templates", {
      category: "software",
      locale: "de-DE",
    });
    const url = new URL(lastRequest().url);
    expect(url.pathname).toBe("/api/project-template");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      category: "software",
      locale: "de-DE",
    });
  });

  it("creates a project from a template with the options given", async () => {
    await call("create_project_from_template", {
      workspaceId: "ws1",
      templateId: "kanban",
      name: "Website",
      slug: "WEB",
      icon: "Globe",
      sampleData: true,
      visibility: "restricted",
      features: { cycles: false, intake: true },
    });

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/project",
      method: "POST",
      auth: "Bearer test-token",
    });
    expect(lastRequest().body).toEqual({
      name: "Website",
      workspaceId: "ws1",
      icon: "Globe",
      slug: "WEB",
      visibility: "restricted",
      template: { id: "kanban", sampleData: true },
      features: { cycles: false, intake: true },
    });
  });

  it("passes an anchor date and turned-off repeating tasks through", async () => {
    await call("create_project_from_template", {
      workspaceId: "ws1",
      templateId: "product-launch",
      name: "Launch",
      slug: "NPI",
      icon: "Rocket",
      anchorDate: "2027-09-01",
      recurringTasks: false,
    });
    expect(lastRequest().body).toMatchObject({
      template: {
        id: "product-launch",
        recurringTasks: false,
        anchorDate: "2027-09-01",
      },
    });
  });

  it("uses the template's icon when none is given", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({ id: "bug tracker", icon: "Bug" }),
    );

    await call("create_project_from_template", {
      workspaceId: "ws1",
      templateId: "bug tracker",
      name: "Bugs",
      slug: "BUG",
      locale: "fr-FR",
    });

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(String(apiFetch.mock.calls[0]?.[0])).toBe(
      "http://api.test/api/project-template/bug%20tracker",
    );
    expect(lastRequest().body).toEqual({
      name: "Bugs",
      workspaceId: "ws1",
      icon: "Bug",
      slug: "BUG",
      template: { id: "bug tracker", locale: "fr-FR" },
    });
  });

  it("reports an unknown template without creating anything", async () => {
    apiFetch.mockResolvedValueOnce(
      new Response("Template not found", { status: 404 }),
    );

    const result = await call("create_project_from_template", {
      workspaceId: "ws1",
      templateId: "nope",
      name: "X",
      slug: "X",
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Template not found");
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("refuses bad input before calling the API", async () => {
    for (const args of [
      { workspaceId: "ws1", templateId: "kanban", name: "X" },
      { workspaceId: "ws1", templateId: "x".repeat(65), name: "X", slug: "X" },
      {
        workspaceId: "ws1",
        templateId: "kanban",
        name: "X",
        slug: "X",
        visibility: "secret",
      },
      {
        workspaceId: "ws1",
        templateId: "kanban",
        name: "X",
        slug: "X",
        features: { gantt: true },
      },
      {
        workspaceId: "ws1",
        templateId: "product-launch",
        name: "X",
        slug: "X",
        anchorDate: "1 Sept 2027",
      },
    ]) {
      const result = await call("create_project_from_template", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
    }
    expect(
      (await call("list_project_templates", { locale: "x".repeat(36) }))
        .isError,
    ).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("accepts every project feature switch the API knows", async () => {
    const features = Object.fromEntries(
      PROJECT_FEATURE_KEYS.map((key) => [key, true]),
    );
    const result = await call("create_project_from_template", {
      workspaceId: "ws1",
      templateId: "kanban",
      name: "X",
      slug: "X",
      icon: "Layout",
      features,
    });
    expect(result.isError).toBe(false);
    expect(lastRequest().body.features).toEqual(features);
  });

  it("keeps the stdio package's feature list in step with the API", () => {
    const source = readFileSync(
      fileURLToPath(
        new URL("../../packages/mcp/src/tools/register.ts", import.meta.url),
      ),
      "utf8",
    );
    const list = source.match(
      /const PROJECT_FEATURE_KEYS = \[([^\]]*)\] as const;/,
    )?.[1];
    expect(list).toBeDefined();
    expect([...(list ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1])).toEqual([
      ...PROJECT_FEATURE_KEYS,
    ]);
  });

  it("marks the listing read-only and the create as a plain write", () => {
    expect(mcpToolAnnotations("list_project_templates")).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    expect(mcpToolAnnotations("create_project_from_template")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
  });

  it("declares loose output schemas for both tools", () => {
    expect(
      mcpToolOutputSchema("list_project_templates")?.safeParse({
        revision: "r1",
        locale: "en-US",
        categories: [{ id: "software", name: "Software", icon: "Code" }],
        templates: [
          {
            id: "kanban",
            version: 1,
            categories: ["software"],
            name: "Kanban",
            suggestedKey: "KAN",
            counts: { statuses: 4 },
          },
        ],
      }).success,
    ).toBe(true);
    const created = mcpToolOutputSchema("create_project_from_template");
    const project = { id: "p1", workspaceId: "ws1", slug: "WEB", name: "W" };
    expect(
      created?.safeParse({
        ...project,
        template: { id: "kanban", version: 1, skipped: [] },
      }).success,
    ).toBe(true);
    expect(created?.safeParse(project).success).toBe(false);
  });
});

describe("stock document tools", () => {
  it("lists documents, passing only the filters that were given", async () => {
    await call("list_stock_documents", {
      workspaceId: "ws 1",
      kind: "receipt",
      status: "open",
      waiting: "inspection",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/inventory/ws%201/documents?kind=receipt&status=open&waiting=inspection",
      method: "GET",
    });
    await call("list_stock_documents", { workspaceId: "ws1" });
    expect(lastRequest().url).toBe(
      "http://api.test/api/inventory/ws1/documents",
    );
  });

  it("reads one document", async () => {
    await call("get_stock_document", { workspaceId: "ws1", documentId: "d/1" });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/inventory/ws1/documents/d%2F1",
      method: "GET",
    });
  });

  it("refuses an unknown status before calling the API", async () => {
    const result = await call("list_stock_documents", {
      workspaceId: "ws1",
      status: "gone",
    });
    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("marks both read-only", () => {
    for (const name of ["list_stock_documents", "get_stock_document"]) {
      expect(mcpToolAnnotations(name)).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
      });
    }
  });
});

describe("purchase order tools", () => {
  const priced = {
    id: "po1",
    number: "PO-00001",
    status: "released",
    supplier: { id: "su1", name: "Acme", status: "active" },
    currency: "USD",
    subtotal: "10",
    total: "12.5",
    approvedTotal: "12.5",
    taxAmount: "1",
    shippingCost: "1.5",
    internalNotes: "We pay 12.5",
    lines: [
      {
        id: "l1",
        description: "Bolt",
        quantity: "4",
        receivedQuantity: "1",
        unitPrice: "2.5",
        setupPrice: "0",
        amount: "10",
      },
    ],
    receipts: [{ id: "r1", number: "RC-1", status: "posted", cost: "2.5" }],
  };
  const PRICE_FIELDS =
    /price|total"|amount|subtotal|cost|internalNotes|12\.5|2\.5/i;

  it("lists orders, passing only the filters that were given", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({ orders: [priced], total: 1 }),
    );
    const result = await call("list_purchase_orders", {
      workspaceId: "ws 1",
      status: ["open", "late"],
      supplierId: "su1",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/purchasing/ws%201/orders?status=open%2Clate&supplierId=su1",
      method: "GET",
    });
    const answer = JSON.parse(result.content[0]?.text ?? "{}");
    expect(answer.orders[0]).toMatchObject({ number: "PO-00001" });
    expect(JSON.stringify(answer.orders)).not.toMatch(PRICE_FIELDS);
  });

  it("never returns a price, even when the API gives one", async () => {
    for (const name of ["get_purchase_order", "list_purchase_receipts"]) {
      apiFetch.mockResolvedValueOnce(Response.json(priced));
      const result = await call(name, { workspaceId: "ws1", orderId: "po/1" });
      expect(lastRequest().url).toBe(
        "http://api.test/api/purchasing/ws1/orders/po%2F1",
      );
      const text = result.content[0]?.text ?? "";
      expect(text).toContain("PO-00001");
      expect(text).toContain("Bolt");
      expect(text).not.toMatch(PRICE_FIELDS);
    }
  });

  it("creates a draft without any price", async () => {
    await call("create_purchase_order_draft", {
      workspaceId: "ws1",
      supplierId: "su1",
      lines: [{ itemId: "i1", quantity: "12.5", unitPrice: "1" }],
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/purchasing/ws1/orders",
      method: "POST",
      body: { supplierId: "su1", lines: [{ itemId: "i1", quantity: "12.5" }] },
    });
    expect(JSON.stringify(lastRequest().body)).not.toContain("unitPrice");
  });

  it("refuses a line with nothing to buy, or a bad quantity, before calling", async () => {
    for (const line of [
      { quantity: "1" },
      { itemId: "i1", quantity: "1e5" },
      { itemId: "i1", quantity: "-1" },
    ]) {
      const result = await call("create_purchase_order_draft", {
        workspaceId: "ws1",
        supplierId: "su1",
        lines: [line],
      });
      expect(result.isError).toBe(true);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("is the same file in the API and in the package", () => {
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/purchasing-tools.ts")).toBe(
      read("apps/api/src/mcp/purchasing-tools.ts"),
    );
  });

  it("marks the reads read-only and the draft a plain write", () => {
    for (const name of [
      "list_purchase_orders",
      "get_purchase_order",
      "list_purchase_receipts",
    ]) {
      expect(mcpToolAnnotations(name).readOnlyHint).toBe(true);
    }
    expect(mcpToolAnnotations("create_purchase_order_draft")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
  });
});

describe("lot tools (batches and serial numbers)", () => {
  const item = {
    id: "i1",
    number: "STEEL",
    revision: "",
    name: "Steel",
    unitCode: "EA",
    unitCost: "9.99",
  };
  const lot = {
    id: "l1",
    number: "HEAT-1",
    kind: "batch",
    status: "on_hold",
    expiresOn: "2027-01-01",
    onHand: "5",
    available: "0",
    item,
    unitCost: "9.99",
    createdBy: "Ann",
  };

  it("finds lots with only the filters that were given", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({ lots: [lot], nextCursor: "next", hasAny: true }),
    );
    const result = await call("search_lots", {
      workspaceId: "ws 1",
      q: "HEAT 1",
      view: "in_stock",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/lots/ws%201/lots?q=HEAT+1&view=in_stock",
      method: "GET",
    });
    const answer = JSON.parse(result.content[0]?.text ?? "{}");
    expect(answer).toMatchObject({
      lots: [{ number: "HEAT-1", item: { number: "STEEL" } }],
      nextCursor: "next",
    });
    expect(JSON.stringify(answer)).not.toContain("9.99");
  });

  it("reads one lot without costs, whatever the API adds", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        ...lot,
        notes: "Keep dry",
        stock: [{ site: { name: "Main" }, bin: null, onHand: "5", value: 50 }],
        holds: [{ id: "h1", source: "manual", reason: "Wet" }],
        properties: [],
        recalls: [],
        sourceDocument: null,
        workOrder: null,
      }),
    );
    const result = await call("get_lot", { workspaceId: "ws1", lotId: "l/1" });
    expect(lastRequest().url).toBe("http://api.test/api/lots/ws1/lots/l%2F1");
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Keep dry");
    expect(text).not.toMatch(/9\.99|"value": ?50/);
  });

  it("traces a lot one way or both", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        up: null,
        down: {
          lots: [{ ...lot, depth: 0 }],
          orders: [{ id: "o1", number: null, status: null, item: null }],
          links: [
            { kind: "issued", orderId: "o1", lotId: "l1", quantity: "5" },
          ],
          documents: null,
          stopped: "depth",
        },
      }),
    );
    const result = await call("trace_lot", {
      workspaceId: "ws1",
      lotId: "l1",
      direction: "down",
    });
    expect(lastRequest().url).toBe(
      "http://api.test/api/lots/ws1/trace/l1?direction=down",
    );
    const answer = JSON.parse(result.content[0]?.text ?? "{}");
    expect(answer.up).toBeNull();
    expect(answer.down).toMatchObject({
      workOrders: [{ id: "o1", number: null }],
      stopped: "depth",
    });
    expect(JSON.stringify(answer)).not.toContain("9.99");
  });

  it("only reads, and is the same file in the API and in the package", () => {
    for (const name of ["search_lots", "get_lot", "trace_lot"]) {
      expect(mcpToolAnnotations(name).readOnlyHint).toBe(true);
    }
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/lot-tools.ts")).toBe(
      read("apps/api/src/mcp/lot-tools.ts"),
    );
  });
});

describe("customer unit tools", () => {
  it("finds units with the named fields only", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        units: [
          {
            id: "u1",
            name: "Pump",
            serialNumber: "SN-1",
            status: "in_service",
            labourWarrantyEnds: "2027-01-01",
            warranty: { labour: true, parts: false },
            item: null,
            customer: { id: "c1", number: "C-1", name: "Acme", phone: "123" },
            site: null,
            notes: "Key under the mat",
          },
        ],
        nextCursor: null,
        hasAny: true,
      }),
    );
    const result = await call("search_service_units", {
      workspaceId: "ws 1",
      warranty: "covered",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/service/ws%201/units?warranty=covered",
      method: "GET",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      units: [{ serialNumber: "SN-1", warranty: { labour: true } }],
      nextCursor: null,
    });
    expect(text).not.toMatch(/mat|123/);
  });

  it("only reads, and is the same file in the API and in the package", () => {
    expect(mcpToolAnnotations("search_service_units").readOnlyHint).toBe(true);
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/service-unit-tools.ts")).toBe(
      read("apps/api/src/mcp/service-unit-tools.ts"),
    );
  });
});

describe("service job tools", () => {
  const job = {
    id: "j1",
    number: "SJ-1",
    title: "Pump leaks",
    status: "in_progress",
    holdReason: null,
    coverage: "billable",
    workSite: "depot",
    estimateStatus: "approved",
    customerReference: null,
    priority: "high",
    dueDate: null,
    overdue: false,
    taskId: "t1",
    createdAt: "2026-12-01T00:00:00.000Z",
    customer: { id: "c1", number: "C-1", name: "Acme", phone: "123" },
    unit: { id: "u1", name: "Pump", serialNumber: "SN-1" },
    project: { id: "p1", name: "Repairs" },
    assignees: [{ id: "m1", name: "Mia", image: null }],
    nextVisit: null,
  };

  it("finds jobs with the named fields only", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({ jobs: [{ ...job, billRate: "85.5" }], total: 1 }),
    );
    const result = await call("search_service_jobs", {
      workspaceId: "ws 1",
      status: "active",
      personId: "me",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/service/ws%201/jobs?status=active&personId=me&limit=25&offset=0",
      method: "GET",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      jobs: [{ number: "SJ-1", customer: { name: "Acme" } }],
      total: 1,
    });
    expect(text).not.toMatch(/85\.5|"123"/);
  });

  it("reads one job without prices, costs or contact details", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        ...job,
        billing: "time_materials",
        billRate: "85.5",
        fixedPrice: null,
        problem: "Leaks",
        contact: { id: "k1", name: "Bo", email: "bo@x.test", phone: "555" },
        task: { id: "t1", key: "REP-1", status: "doing", projectId: "p1" },
        estimate: {
          status: "approved",
          lines: [
            {
              kind: "labour",
              description: "Labour",
              quantity: "2",
              unitPrice: "85.5",
              amount: "171",
              item: null,
            },
          ],
          totals: { subtotal: "171", tax: "0", total: "171" },
        },
        used: [],
        time: { seconds: 7200, billableSeconds: 7200 },
        visits: [
          {
            id: "v1",
            day: "2026-12-12",
            hours: "2",
            note: "Gate code 4711",
            user: { id: "m1", name: "Mia" },
          },
        ],
      }),
    );
    const result = await call("get_service_job", {
      workspaceId: "w1",
      jobId: "j 1",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/service/w1/jobs/j%201",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      problem: "Leaks",
      workedSeconds: 7200,
      estimate: { status: "approved", lines: [{ quantity: "2" }] },
      visits: [{ day: "2026-12-12", user: { name: "Mia" } }],
    });
    expect(text).not.toMatch(/85\.5|171|bo@x|555|4711/);
  });

  it("only reads, and is the same file in the API and in the package", () => {
    for (const tool of ["search_service_jobs", "get_service_job"]) {
      expect(mcpToolAnnotations(tool).readOnlyHint, tool).toBe(true);
    }
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/service-job-tools.ts")).toBe(
      read("apps/api/src/mcp/service-job-tools.ts"),
    );
  });
});

describe("customer tools", () => {
  it("finds customers with the named fields only", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        customers: [
          {
            id: "c1",
            number: "C-1",
            name: "Acme",
            status: "active",
            type: null,
            owner: null,
            priceListId: "pl1",
            taxPercent: "20",
            contact: { id: "k1", name: "Kim", email: "kim@acme.test" },
          },
        ],
        total: 1,
        nextCursor: null,
      }),
    );
    const result = await call("search_customers", {
      workspaceId: "ws 1",
      q: "acme",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/customers/ws%201/customers?q=acme",
      method: "GET",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      customers: [{ name: "Acme", contact: { name: "Kim" } }],
      total: 1,
      nextCursor: null,
    });
    expect(text).not.toMatch(/priceList|taxPercent/);
  });

  it("gives one customer without notes, tax details or totals", async () => {
    apiFetch
      .mockResolvedValueOnce(
        Response.json({
          id: "c1",
          number: "C-1",
          name: "Acme",
          status: "active",
          taxId: "GB123",
          internalNotes: "Slow payer",
          contacts: [{ id: "k1", name: "Kim", role: "buyer", notes: "x" }],
          addresses: [],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          groups: [
            {
              kind: "order",
              total: 1,
              entries: [
                { id: "o1", number: "SO-1", status: "open", amount: "900" },
              ],
            },
          ],
        }),
      );
    const result = await call("get_customer", {
      workspaceId: "ws1",
      customerId: "c1",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      contacts: [{ name: "Kim", role: "buyer" }],
      documents: [{ kind: "order", entries: [{ number: "SO-1" }] }],
    });
    expect(text).not.toMatch(/GB123|Slow|900/);
  });

  it("only reads, and is the same file in the API and in the package", () => {
    for (const name of ["search_customers", "get_customer"]) {
      expect(mcpToolAnnotations(name).readOnlyHint, name).toBe(true);
    }
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/customer-tools.ts")).toBe(
      read("apps/api/src/mcp/customer-tools.ts"),
    );
  });
});

describe("quote tools", () => {
  it("finds quotes with the named fields only", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        quotes: [
          {
            id: "q1",
            number: "Q-1",
            revision: 1,
            status: "sent",
            customer: { id: "c1", name: "Acme" },
            currency: "EUR",
            total: "912.50",
            totalFrom: false,
          },
        ],
        total: 1,
      }),
    );
    const result = await call("search_quotes", {
      workspaceId: "ws 1",
      status: ["open", "won"],
      customerId: "c1",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/sales/ws%201/quotes?status=open%2Cwon&customerId=c1",
      method: "GET",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      quotes: [{ number: "Q-1", revision: 1, customer: { name: "Acme" } }],
      total: 1,
    });
    expect(text).not.toMatch(/912|EUR/);
  });

  it("gives one quote without prices, costs, notes or contact details", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        id: "q1",
        number: "Q-1",
        status: "partly_accepted",
        customer: { id: "c1", number: "C-1", name: "Acme" },
        contact: { name: "Kim", email: "kim@acme.test", phone: "123" },
        internalNotes: "Slow payer",
        subtotal: "900",
        cost: "700",
        answer: { name: "Kim", note: "Too dear" },
        lines: [
          {
            id: "l1",
            description: "Bracket",
            unitCost: "7.11",
            internalNote: "Old tool",
            noQuoteReason: { id: "r1", name: "No room" },
            acceptedBreakId: "b1",
            breaks: [
              {
                id: "b1",
                quantity: "100",
                unitPrice: "9.22",
                discountPercent: "3.33",
                amount: "891.27",
                marginPercent: "22.8",
                leadTimeDays: 14,
              },
            ],
          },
        ],
      }),
    );
    const result = await call("get_quote", {
      workspaceId: "ws1",
      quoteId: "q/1",
    });
    expect(lastRequest().url).toBe(
      "http://api.test/api/sales/ws1/quotes/q%2F1",
    );
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      number: "Q-1",
      lines: [
        {
          description: "Bracket",
          acceptedBreakId: "b1",
          breaks: [{ id: "b1", quantity: "100", leadTimeDays: 14 }],
        },
      ],
    });
    expect(text).not.toMatch(
      /Kim|Slow|900|700|7\.11|Old tool|No room|9\.22|3\.33|891|22\.8|dear/,
    );
  });

  it("only reads, and is the same file in the API and in the package", () => {
    for (const name of ["search_quotes", "get_quote"]) {
      expect(mcpToolAnnotations(name).readOnlyHint, name).toBe(true);
    }
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/sales-quote-tools.ts")).toBe(
      read("apps/api/src/mcp/sales-quote-tools.ts"),
    );
  });
});

describe("sales order tools", () => {
  it("finds orders with the named fields only", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        orders: [
          {
            id: "so1",
            number: "SO-1",
            status: "partly_shipped",
            customer: { id: "c1", name: "Acme" },
            customerPo: "PO-9",
            dueDate: "2026-12-20",
            late: true,
            currency: "EUR",
            total: "912.50",
            lineCount: 3,
            shippedLineCount: 1,
          },
        ],
        total: 1,
      }),
    );
    const result = await call("search_sales_orders", {
      workspaceId: "ws 1",
      status: "late",
      customerId: "c1",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/sales/ws%201/orders?limit=50&status=late&customerId=c1",
      method: "GET",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      orders: [{ number: "SO-1", late: true, customer: { name: "Acme" } }],
      total: 1,
    });
    expect(text).not.toMatch(/912|EUR/);
  });

  it("gives one order without prices, notes or contact details", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        id: "so1",
        number: "SO-1",
        status: "open",
        customer: { id: "c1", number: "C-1", name: "Acme", phone: "123" },
        contact: { name: "Kim", email: "kim@acme.test" },
        internalNotes: "Slow payer",
        customerNotes: "Ring twice",
        currency: "EUR",
        subtotal: "900",
        total: "990",
        emailedTo: "kim@acme.test",
        lines: [
          {
            id: "l1",
            description: "Bracket",
            quantity: "10",
            toShipQuantity: "6",
            unitPrice: "9.22",
            discountPercent: "3.33",
            amount: "891.27",
            priceSource: "price_list",
            note: "Wrap it",
          },
        ],
        shipments: [
          { id: "d1", number: "SH-1", carrier: "Post", shippedBy: "Ana" },
        ],
      }),
    );
    const result = await call("get_sales_order", {
      workspaceId: "ws1",
      orderId: "so/1",
    });
    expect(lastRequest().url).toBe(
      "http://api.test/api/sales/ws1/orders/so%2F1",
    );
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      number: "SO-1",
      customer: { name: "Acme" },
      lines: [{ description: "Bracket", toShipQuantity: "6" }],
      shipments: [{ number: "SH-1", carrier: "Post" }],
    });
    expect(text).not.toMatch(
      /Kim|Slow|Ring|123|EUR|900|990|9\.22|3\.33|891|price_list|Wrap|Ana/,
    );
  });

  it("only reads, and is the same file in the API and in the package", () => {
    for (const name of ["search_sales_orders", "get_sales_order"]) {
      expect(mcpToolAnnotations(name).readOnlyHint, name).toBe(true);
    }
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/sales-order-tools.ts")).toBe(
      read("apps/api/src/mcp/sales-order-tools.ts"),
    );
  });
});

describe("record tools", () => {
  it("finds and reads records by type", async () => {
    apiFetch.mockResolvedValue(Response.json({ records: [], more: false }));
    await call("find_records", {
      workspaceId: "ws 1",
      type: "work_order",
      filter: "late",
      workCenter: "Saw 1",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/workspace/ws%201/record-facts?type=work_order&filter=late&workCenter=Saw+1",
      method: "GET",
    });
    apiFetch.mockResolvedValue(Response.json({ number: "SO-00012" }));
    await call("read_record", {
      workspaceId: "ws1",
      type: "sales_order",
      record: "SO/12",
    });
    expect(lastRequest().url).toBe(
      "http://api.test/api/workspace/ws1/record-facts/sales_order/SO%2F12",
    );
  });

  it("asks planning, and refuses what the API would before calling it", async () => {
    apiFetch.mockResolvedValue(Response.json({ facts: ["3 days late."] }));
    await call("ask_planning", {
      workspaceId: "ws1",
      question: "why_late",
      order: "SO-12",
    });
    expect(lastRequest().url).toBe(
      "http://api.test/api/workspace/ws1/plant-answers?question=why_late&order=SO-12",
    );
    apiFetch.mockClear();
    for (const [name, args] of [
      ["ask_planning", { question: "why_late" }],
      ["ask_planning", { question: "who_is_absent" }],
      ["find_records", { type: "employee" }],
      ["read_record", { type: "planning_action", record: "1" }],
    ] as const) {
      const result = await call(name, { workspaceId: "ws1", ...args });
      expect(result.isError, name).toBe(true);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("only reads, knows the API's types, and is the same file in the package", () => {
    for (const name of ["find_records", "read_record", "ask_planning"]) {
      expect(mcpToolAnnotations(name).readOnlyHint, name).toBe(true);
    }
    expect([...FINDABLE_TYPES].sort()).toEqual(
      [...FINDABLE_RECORD_TYPES].sort(),
    );
    expect([...READABLE_TYPES].sort()).toEqual(
      [...READABLE_RECORD_TYPES].sort(),
    );
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/record-tools.ts")).toBe(
      read("apps/api/src/mcp/record-tools.ts"),
    );
  });
});

describe("engineering import tool", () => {
  it("sends items and BOM lines to the import route and keeps the named fields", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        summary: {
          created: 1,
          updated: 0,
          boms: 1,
          files: 0,
          unchanged: 0,
          failed: 0,
        },
        outcomes: [
          { section: "item", key: "CAD-1", action: "created", extra: "x" },
        ],
      }),
    );
    const result = await call("import_engineering_data", {
      workspaceId: "ws/1",
      items: [{ key: "CAD-1", name: "Bracket", unit: "pcs" }],
      bomLines: [{ parentKey: "CAD-1", componentKey: "CAD-2", quantity: "2" }],
    });
    expect(result.isError).toBeFalsy();
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/configurator/ws%2F1/import",
      method: "POST",
      body: {
        items: [{ key: "CAD-1", name: "Bracket", unit: "pcs" }],
        bomLines: [
          { parentKey: "CAD-1", componentKey: "CAD-2", quantity: "2" },
        ],
      },
    });
    expect(lastRequest().body).not.toHaveProperty("files");
    const answer = JSON.parse(result.content[0]?.text ?? "");
    expect(answer.summary).toMatchObject({ created: 1, boms: 1 });
    expect(answer.outcomes).toEqual([
      { section: "item", key: "CAD-1", action: "created" },
    ]);
  });

  it("refuses a bad quantity, a blank key or too many items before calling", async () => {
    for (const args of [
      { bomLines: [{ parentKey: "A", componentKey: "B", quantity: "-1" }] },
      { items: [{ key: " ", name: "Bracket" }] },
      {
        items: Array.from({ length: 501 }, (_, index) => ({
          key: `K${index}`,
          name: "Part",
        })),
      },
    ]) {
      const result = await call("import_engineering_data", {
        workspaceId: "ws1",
        ...args,
      });
      expect(result.isError).toBe(true);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("is a plain write, and the same file in the package", () => {
    expect(mcpToolAnnotations("import_engineering_data")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/engineering-import-tools.ts")).toBe(
      read("apps/api/src/mcp/engineering-import-tools.ts"),
    );
  });
});

describe("work order tools", () => {
  it("finds orders by customer record and names their customer and deadline", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        orders: [
          {
            id: "wo1",
            number: "WO-1",
            status: "released",
            dueDate: "2026-12-30",
            deadlineType: "hard",
            customerName: "Acme",
            customerId: "c1",
            materialCost: "812.40",
            item: { id: "i1", number: "P-1", name: "Bracket", unit: "EA" },
            project: { id: "p1", name: "Plant" },
            site: null,
          },
        ],
        total: 1,
      }),
    );
    const result = await call("search_work_orders", {
      workspaceId: "ws 1",
      customerId: "c/1",
      status: "open",
    });
    expect(lastRequest()).toMatchObject({
      url: "http://api.test/api/production/ws%201/orders?status=open&customerId=c%2F1&limit=25&offset=0",
      method: "GET",
    });
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      orders: [
        {
          number: "WO-1",
          deadlineType: "hard",
          customerName: "Acme",
          customerId: "c1",
        },
      ],
      total: 1,
    });
    expect(text).not.toMatch(/812|materialCost/);
  });

  it("gives one order's customer record and deadline without costs", async () => {
    apiFetch.mockResolvedValueOnce(
      Response.json({
        id: "wo1",
        number: "WO-1",
        status: "in_progress",
        dueDate: "2026-12-30",
        deadlineType: "soft",
        customerName: "Acme Ltd (typed)",
        customerId: null,
        cost: { material: "99.10", labour: "45.20" },
        item: { id: "i1", number: "P-1", name: "Bracket", unit: "EA" },
        project: { id: "p1", name: "Plant" },
        operations: [],
        children: [],
      }),
    );
    const result = await call("get_work_order", {
      workspaceId: "ws1",
      orderId: "wo/1",
    });
    expect(lastRequest().url).toBe(
      "http://api.test/api/production/ws1/orders/wo%2F1",
    );
    const text = result.content[0]?.text ?? "{}";
    expect(JSON.parse(text)).toMatchObject({
      number: "WO-1",
      deadlineType: "soft",
      customerName: "Acme Ltd (typed)",
      customerId: null,
    });
    expect(text).not.toMatch(/99\.10|45\.20|labour/);
  });

  it("refuses a customer id that is too long before calling the API", async () => {
    const result = await call("search_work_orders", {
      workspaceId: "ws1",
      customerId: "c".repeat(65),
    });
    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("only reads, and is the same file in the API and in the package", () => {
    for (const name of [
      "search_work_orders",
      "get_work_order",
      "list_work_center_queue",
    ]) {
      expect(mcpToolAnnotations(name).readOnlyHint, name).toBe(true);
    }
    const read = (file: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        "utf8",
      );
    expect(read("packages/mcp/src/tools/work-order-tools.ts")).toBe(
      read("apps/api/src/mcp/work-order-tools.ts"),
    );
  });
});
