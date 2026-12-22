import { z } from "zod";
import { PROJECT_FEATURE_KEYS } from "../project/features";
import {
  ARCHIVED_FILTERS,
  GROUP_BY_KEYS,
  ORDER_BY_FIELDS,
  ORDER_DIRECTIONS,
  TASK_QUERY_INCLUDES,
  TASK_QUERY_MODES,
} from "../task-query/schema";
import { type McpToolAnnotations, mcpToolAnnotations } from "./annotations";
import { registerCustomerTools } from "./customer-tools";
import { registerEngineeringImportTools } from "./engineering-import-tools";
import { registerLotTools } from "./lot-tools";
import { registerMachineTools } from "./machine-tools";
import { mcpToolOutputSchema, structuredOf } from "./output";
import { registerPeopleSkillTools } from "./people-skill-tools";
import { registerPlanningTools } from "./planning-tools";
import { registerPurchasingTools } from "./purchasing-tools";
import { registerRecordTools } from "./record-tools";
import { registerSalesOrderTools } from "./sales-order-tools";
import { registerSalesQuoteTools } from "./sales-quote-tools";
import { registerServiceJobTools } from "./service-job-tools";
import { registerServiceUnitTools } from "./service-unit-tools";
import {
  type AgentRunJson,
  clientSupportsTasks,
  createTaskResult,
} from "./tasks";
import { registerToolSearch, type ToolEntry } from "./tool-search-tools";
import { registerWorkInstructionTools } from "./work-instruction-tools";
import { registerWorkOrderTools } from "./work-order-tools";

type McpToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Minimal tool-registration contract shared by legacy and modern MCP servers. */
export type McpToolRegistrar = {
  registerTool(
    name: string,
    config: {
      description: string;
      inputSchema: z.ZodObject;
    },
    // `extra` is the SDK's per-call context (the modern server's carries the
    // client's declared capabilities); tools may ignore it.
    callback: (args: unknown, extra?: unknown) => Promise<McpToolResult>,
  ): unknown;
};

type ShapeToolServer = {
  registerTool(
    name: string,
    config: {
      description: string;
      inputSchema: z.ZodRawShape;
      outputSchema?: z.ZodObject;
      annotations: McpToolAnnotations;
    },
    // `extra` is the SDK's per-call context (the modern server's carries the
    // client's declared capabilities); tools may ignore it.
    callback: (args: unknown, extra?: unknown) => Promise<McpToolResult>,
  ): unknown;
};

export function toMcpToolRegistrar(server: ShapeToolServer): McpToolRegistrar {
  return {
    registerTool: (name, config, callback) =>
      server.registerTool(
        name,
        {
          description: config.description,
          inputSchema: config.inputSchema.shape,
          // Declared only for tools with a stable shape (output.ts).
          ...(mcpToolOutputSchema(name)
            ? { outputSchema: mcpToolOutputSchema(name) }
            : {}),
          // readOnlyHint / destructiveHint, like Margaya's own agents use.
          annotations: mcpToolAnnotations(name),
        },
        (args, extra) => callback(args, extra),
      ),
  };
}

// A tool answer is held in memory and handed to a model, so it has a
// ceiling. Larger answers are refused rather than cut, since cut JSON
// would read as a complete (and wrong) result.
export const MAX_API_RESPONSE_BYTES = 8 * 1024 * 1024;

/** The response body as text, or an error once it passes the ceiling. */
async function readBounded(res: Response, path: string): Promise<string> {
  const tooLarge = () =>
    new Error(
      `${path}: the answer is larger than ${MAX_API_RESPONSE_BYTES / (1024 * 1024)} MB; narrow the request (a filter, a smaller limit or one project)`,
    );
  if (Number(res.headers.get("content-length")) > MAX_API_RESPONSE_BYTES) {
    void res.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_API_RESPONSE_BYTES) {
      void reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

class ApiClient {
  constructor(
    private baseUrl: string,
    private token: string,
  ) {}

  async json<T = unknown>(path: string, init?: RequestInit): Promise<T> {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${this.token}`);
    if (init?.body != null && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
    const res = await fetch(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(10_000),
    });

    const text = await readBounded(res, path);
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    if (!res.ok) {
      const detail =
        typeof body === "object" && body !== null && "message" in body
          ? (body as { message: string }).message
          : typeof body === "string" && body.length > 0
            ? body.slice(0, 500)
            : `HTTP ${res.status}`;
      throw new Error(`${path}: ${detail}`);
    }
    return body as T;
  }
}

function textResult(data: unknown, isError = false): McpToolResult {
  const text =
    typeof data === "string" ? data : (JSON.stringify(data, null, 2) ?? "");
  // The same JSON as structured content (output.ts); errors stay text.
  const structuredContent = isError ? undefined : structuredOf(data);
  return {
    content: [{ type: "text", text }],
    ...(structuredContent ? { structuredContent } : {}),
    isError,
  };
}

function errorResult(message: string): McpToolResult {
  return textResult({ error: message }, true);
}

function run(fn: () => Promise<unknown>): Promise<McpToolResult> {
  return fn()
    .then((data) => textResult(data))
    .catch((e: unknown) =>
      errorResult(e instanceof Error ? e.message : String(e)),
    );
}

const PRIORITIES = ["no-priority", "low", "medium", "high", "urgent"] as const;

function isTaskPriority(v: string): v is (typeof PRIORITIES)[number] {
  return (PRIORITIES as readonly string[]).includes(v);
}

function formatOptionalIso(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return undefined;
}

type TaskUpdateBody = Record<string, string | number | string[] | undefined>;

function buildFullTaskUpdateBody(
  existing: Record<string, unknown>,
  patch: Record<string, unknown>,
): TaskUpdateBody {
  const positionRaw = patch.position ?? existing.position;
  const position =
    typeof positionRaw === "number"
      ? positionRaw
      : typeof positionRaw === "string"
        ? Number(positionRaw)
        : Number.NaN;
  if (!Number.isFinite(position))
    throw new Error(
      "Cannot update task: missing numeric `position` on existing task.",
    );

  const title =
    (patch.title as string) ??
    (typeof existing.title === "string" ? existing.title : undefined);
  if (!title) throw new Error("Cannot update task: missing title.");

  const description =
    patch.description !== undefined
      ? patch.description === null
        ? ""
        : String(patch.description)
      : existing.description == null
        ? ""
        : String(existing.description);

  const status =
    (patch.status as string) ??
    (typeof existing.status === "string" ? existing.status : undefined);
  if (!status) throw new Error("Cannot update task: missing status.");

  const priorityRaw =
    (patch.priority as string) ??
    (typeof existing.priority === "string" ? existing.priority : undefined);
  if (!priorityRaw || !isTaskPriority(priorityRaw))
    throw new Error("Cannot update task: invalid or missing priority.");

  const projectId =
    (patch.projectId as string) ??
    (typeof existing.projectId === "string" ? existing.projectId : undefined);
  if (!projectId) throw new Error("Cannot update task: missing projectId.");

  // Echoing the existing first assignee keeps every assignee (the API only
  // replaces them when the id differs); null clears them.
  const userId =
    patch.userId !== undefined
      ? patch.userId === null
        ? ""
        : (patch.userId as string)
      : typeof existing.userId === "string"
        ? existing.userId
        : undefined;
  const assigneeIds =
    patch.assigneeIds === undefined
      ? undefined
      : patch.assigneeIds === null
        ? []
        : (patch.assigneeIds as string[]);

  const startDate = formatOptionalIso(
    patch.startDate !== undefined ? patch.startDate : existing.startDate,
  );
  const dueDate = formatOptionalIso(
    patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
  );

  const body: TaskUpdateBody = {
    title,
    description,
    status,
    priority: priorityRaw,
    projectId,
    position,
  };
  if (startDate !== undefined) body.startDate = startDate;
  if (dueDate !== undefined) body.dueDate = dueDate;
  if (assigneeIds !== undefined) body.assigneeIds = assigneeIds;
  else if (userId !== undefined) body.userId = userId;
  return body;
}

const prioritySchema = z.enum([
  "no-priority",
  "low",
  "medium",
  "high",
  "urgent",
]);
const nonEmptyString = z.string().trim().min(1);
const optionalNonEmptyString = nonEmptyString.optional();
const nullableOptionalNonEmptyString = nonEmptyString.nullable().optional();
const assigneeIdsSchema = z
  .array(nonEmptyString)
  .max(20)
  .describe("Workspace member user IDs, first assignee first (at most 20)");
const isoDateTimeSchema = z.string().datetime({ offset: true });
const optionalIsoDateTimeSchema = isoDateTimeSchema.optional();
const nullableOptionalIsoDateTimeSchema = isoDateTimeSchema
  .nullable()
  .optional();
const hexColorSchema = z
  .string()
  .regex(
    /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
    "Expected a hex color like #FF6600",
  );

// The project template routes' limits (project-template/schema.ts).
const templateIdSchema = z.string().trim().min(1).max(64);
const templateCategorySchema = z.string().trim().min(1).max(64);
const templateLocaleSchema = z
  .string()
  .trim()
  .min(1)
  .max(35)
  .describe(
    "BCP 47 language tag for the template text, e.g. de-DE; defaults to the caller's saved language",
  );

/**
 * The session answer without the credential itself. For an API key the
 * session's token is the key, and a tool result is read by the model: it
 * needs to know who it works for, never what it signs in with.
 */
function withoutSessionToken(data: unknown): unknown {
  if (!data || typeof data !== "object" || !("session" in data)) return data;
  const { session, ...rest } = data as { session: unknown };
  if (!session || typeof session !== "object") return data;
  return {
    ...rest,
    session: Object.fromEntries(
      Object.entries(session).filter(([key]) => key !== "token"),
    ),
  };
}

/** A template's icon name, from GET /api/project-template/{id}. */
async function templateIcon(
  template: Promise<Record<string, unknown>>,
): Promise<string> {
  const { icon } = await template;
  if (typeof icon !== "string" || icon.length === 0) {
    throw new Error("The template has no icon; pass icon.");
  }
  return icon;
}

/** Register Margaya's authenticated tool catalog on an MCP server adapter. */
export function registerMcpTools(
  server: McpToolRegistrar,
  baseUrl: string,
  token: string,
): void {
  const client = new ApiClient(baseUrl, token);
  // Every registered tool, for search_tools (tool-search-tools.ts).
  const catalog: ToolEntry[] = [];
  const registerTool = <InputSchema extends z.ZodObject>(
    name: string,
    config: { description: string; inputSchema: InputSchema },
    callback: (
      args: z.output<InputSchema>,
      extra?: unknown,
    ) => Promise<McpToolResult>,
  ) => {
    catalog.push({ name, description: config.description });
    return server.registerTool(name, config, async (args, extra) => {
      const parsed = config.inputSchema.safeParse(args);
      if (!parsed.success) {
        return errorResult(z.prettifyError(parsed.error));
      }
      return callback(parsed.data, extra);
    });
  };

  registerTool(
    "whoami",
    {
      description: "Return the current Margaya session and user.",
      inputSchema: z.object({}),
    },
    async () =>
      run(async () =>
        withoutSessionToken(
          await client.json("/api/auth/get-session", { method: "GET" }),
        ),
      ),
  );

  registerTool(
    "list_workspaces",
    {
      description: "List workspaces the signed-in user can access.",
      inputSchema: z.object({}),
    },
    async () =>
      run(() => client.json("/api/auth/organization/list", { method: "GET" })),
  );

  registerTool(
    "list_projects",
    {
      description:
        "List projects in a workspace. Each project includes its feature flags (cycles, modules, views, pages, intake, estimates, time tracking).",
      inputSchema: z.object({
        workspaceId: nonEmptyString.describe("Workspace ID"),
        includeArchived: z
          .boolean()
          .optional()
          .describe("Include archived projects"),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams({ workspaceId: args.workspaceId });
      if (args.includeArchived === true) qs.set("includeArchived", "true");
      return run(() =>
        client.json(`/api/project?${qs.toString()}`, { method: "GET" }),
      );
    },
  );

  registerTool(
    "get_project",
    {
      description:
        "Get a single project by ID, including its feature flags (cycles, modules, views, pages, intake, estimates, time tracking).",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() => client.json(`/api/project/${encodeURIComponent(args.id)}`)),
  );

  registerTool(
    "create_project",
    {
      description: "Create a project in a workspace.",
      inputSchema: z.object({
        name: nonEmptyString,
        workspaceId: nonEmptyString,
        icon: nonEmptyString,
        slug: nonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json("/api/project", {
          method: "POST",
          body: JSON.stringify({
            name: args.name,
            workspaceId: args.workspaceId,
            icon: args.icon,
            slug: args.slug,
          }),
        }),
      ),
  );

  registerTool(
    "list_project_templates",
    {
      description:
        "List the built-in project templates and their categories, with names and descriptions in the caller's language (their saved locale unless locale is given). Each template has an id, categories, an icon, a suggested key and visibility, counts of what it creates (statuses, labels, fields, views, rules, pages, example tasks) and whether it has example tasks. Pass a template id to create_project_from_template.",
      inputSchema: z.object({
        category: templateCategorySchema
          .optional()
          .describe("Only templates in this category id"),
        locale: templateLocaleSchema.optional(),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams();
      if (args.category) qs.set("category", args.category);
      if (args.locale) qs.set("locale", args.locale);
      const query = qs.toString();
      return run(() =>
        client.json(`/api/project-template${query ? `?${query}` : ""}`, {
          method: "GET",
        }),
      );
    },
  );

  registerTool(
    "create_project_from_template",
    {
      description:
        "Create a project from a built-in template (see list_project_templates). Its statuses, labels, custom fields, views, automation rules, pages and more are created in the same step, in the caller's language. Needs project:create; new workspace labels need label:create (they are skipped without it) and example tasks need task:create. Some templates add repeating tasks (with or without example tasks; skipped without task:create) or ask for a date such as a launch date (anchorDate). Returns the project with a template block: example and repeating task counts, the anchor date used and anything skipped.",
      inputSchema: z.object({
        workspaceId: nonEmptyString.describe("Workspace ID"),
        templateId: templateIdSchema.describe(
          "A template id from list_project_templates",
        ),
        name: nonEmptyString.describe("Project name"),
        slug: nonEmptyString.describe(
          "Project key, the prefix of task identifiers (e.g. WEB); unique in the workspace, ignoring case. The template's suggestedKey is a good default.",
        ),
        icon: optionalNonEmptyString.describe(
          "Project icon name; defaults to the template's icon",
        ),
        sampleData: z
          .boolean()
          .optional()
          .describe("Also add the template's example tasks. Default false."),
        recurringTasks: z
          .boolean()
          .optional()
          .describe(
            "Add the template's repeating tasks (its preview lists them under recurringTasks). Default true; false leaves them out.",
          ),
        anchorDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
          .optional()
          .describe(
            "YYYY-MM-DD. Only for templates whose preview has an anchorDate (e.g. a launch date): example and repeating task dates count from it. Defaults to the template's own offset from today.",
          ),
        visibility: z
          .enum(["open", "restricted"])
          .optional()
          .describe(
            "open (default): reached through workspace roles. restricted: only project members, workspace owners and admins.",
          ),
        features: z
          .strictObject(
            Object.fromEntries(
              PROJECT_FEATURE_KEYS.map((key) => [key, z.boolean().optional()]),
            ) as Record<
              (typeof PROJECT_FEATURE_KEYS)[number],
              z.ZodOptional<z.ZodBoolean>
            >,
          )
          .optional()
          .describe(
            "Feature switches that win over the template's, by name; omitted ones keep the template's",
          ),
        locale: templateLocaleSchema.optional(),
      }),
    },
    async (args) =>
      run(async () => {
        const icon =
          args.icon ??
          (await templateIcon(
            client.json<Record<string, unknown>>(
              `/api/project-template/${encodeURIComponent(args.templateId)}`,
              { method: "GET" },
            ),
          ));
        return client.json("/api/project", {
          method: "POST",
          body: JSON.stringify({
            name: args.name,
            workspaceId: args.workspaceId,
            icon,
            slug: args.slug,
            ...(args.visibility ? { visibility: args.visibility } : {}),
            template: {
              id: args.templateId,
              ...(args.sampleData !== undefined
                ? { sampleData: args.sampleData }
                : {}),
              ...(args.recurringTasks !== undefined
                ? { recurringTasks: args.recurringTasks }
                : {}),
              ...(args.anchorDate ? { anchorDate: args.anchorDate } : {}),
              ...(args.locale ? { locale: args.locale } : {}),
            },
            ...(args.features ? { features: args.features } : {}),
          }),
        });
      }),
  );

  registerTool(
    "update_project",
    {
      description:
        "Update project metadata, lead and default assignee (PATCH-style: only provided fields are changed).",
      inputSchema: z.object({
        id: nonEmptyString,
        name: optionalNonEmptyString,
        icon: z.string().optional(),
        slug: optionalNonEmptyString,
        description: z.string().optional(),
        isPublic: z.boolean().optional(),
        leadUserId: nullableOptionalNonEmptyString.describe(
          "Project lead (a workspace member's user id); null clears it",
        ),
        defaultAssigneeUserId: nullableOptionalNonEmptyString.describe(
          "Default assignee for new tasks created without assignees (a workspace member's user id); null clears it",
        ),
      }),
    },
    async (args) => {
      const { id, ...patch } = args;
      return run(async () => {
        const existing = (await client.json(
          `/api/project/${encodeURIComponent(id)}`,
          { method: "GET" },
        )) as Record<string, unknown>;
        const name =
          patch.name ??
          (typeof existing.name === "string" ? existing.name : "");
        if (!name) throw new Error("Cannot update project: missing name.");
        const icon =
          patch.icon !== undefined
            ? patch.icon
            : typeof existing.icon === "string"
              ? existing.icon
              : "Layout";
        const slug =
          patch.slug ??
          (typeof existing.slug === "string" ? existing.slug : "");
        if (!slug) throw new Error("Cannot update project: missing slug.");
        const description =
          patch.description !== undefined
            ? patch.description
            : typeof existing.description === "string"
              ? existing.description
              : "";
        const isPublic =
          patch.isPublic !== undefined
            ? patch.isPublic
            : typeof existing.isPublic === "boolean"
              ? existing.isPublic
              : false;
        return client.json(`/api/project/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify({
            name,
            icon,
            slug,
            description,
            isPublic,
            ...(patch.leadUserId !== undefined
              ? { leadUserId: patch.leadUserId }
              : {}),
            ...(patch.defaultAssigneeUserId !== undefined
              ? { defaultAssigneeUserId: patch.defaultAssigneeUserId }
              : {}),
          }),
        });
      });
    },
  );

  registerTool(
    "list_tasks",
    {
      description:
        "List a bounded page of tasks for a project (50 by default, maximum 100). Use pagination.totalPages and page to retrieve the rest; filters and sorting apply before pagination. For every task page, also follow relatedPage through pagination.relatedTotalPages for complete labels, links and column metadata.",
      inputSchema: z.object({
        projectId: nonEmptyString,
        status: optionalNonEmptyString,
        priority: prioritySchema.optional(),
        assigneeId: optionalNonEmptyString.describe(
          "Only tasks where this member is one of the assignees",
        ),
        page: z.number().int().min(1).max(1_000_000).optional(),
        relatedPage: z.number().int().min(1).max(1_000_000).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        sortBy: z
          .enum([
            "createdAt",
            "priority",
            "dueDate",
            "position",
            "title",
            "number",
          ])
          .optional(),
        sortOrder: z.enum(["asc", "desc"]).optional(),
        dueBefore: optionalIsoDateTimeSchema,
        dueAfter: optionalIsoDateTimeSchema,
      }),
    },
    async (args) => {
      const { projectId, ...rest } = args;
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(rest)) {
        if (v !== undefined && v !== null) qs.set(k, String(v));
      }
      const q = qs.toString();
      return run(() =>
        client.json(
          `/api/task/tasks/${encodeURIComponent(projectId)}${q ? `?${q}` : ""}`,
          { method: "GET" },
        ),
      );
    },
  );

  registerTool(
    "get_task",
    {
      description: "Get a task by ID.",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/${encodeURIComponent(args.taskId)}`, {
          method: "GET",
        }),
      ),
  );

  registerTool(
    "get_task_approvals",
    {
      description:
        "Get a task's approval records: every request (newest first) with its reason, required count, order, status (pending, approved, rejected, changes_requested, cancelled) and each approver's decision, comment and time, plus which parts of the task changed since approval and whether the task is locked. An approval record is not an electronic signature.",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/task-approval/task/${encodeURIComponent(args.taskId)}`,
          { method: "GET" },
        ),
      ),
  );

  registerTool(
    "request_task_approval",
    {
      description:
        "Ask named people to approve a task, with a reason. requiredCount makes it any N of the approvers (default all); ordered makes them decide one after another. Approvers must be people who can see the project and change its tasks, not the requester. Deciding is left to the approvers themselves and can't be done through MCP.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        approverIds: z.array(nonEmptyString).min(1).max(20),
        reason: z.string().trim().min(1).max(2000),
        requiredCount: z.number().int().min(1).max(20).optional(),
        ordered: z.boolean().optional(),
      }),
    },
    async (args) => {
      const body: Record<string, unknown> = {
        approverIds: args.approverIds,
        reason: args.reason,
      };
      if (args.requiredCount !== undefined) {
        body.requiredCount = args.requiredCount;
      }
      if (args.ordered !== undefined) body.ordered = args.ordered;
      return run(() =>
        client.json(
          `/api/task-approval/task/${encodeURIComponent(args.taskId)}`,
          { method: "POST", body: JSON.stringify(body) },
        ),
      );
    },
  );

  registerTool(
    "create_task",
    {
      description:
        "Create a task in a project. Without assigneeIds and userId the project's default assignee (if any) is assigned; pass assigneeIds: [] for an unassigned task.",
      inputSchema: z.object({
        projectId: nonEmptyString,
        title: nonEmptyString,
        description: z.string(),
        priority: prioritySchema,
        status: nonEmptyString,
        startDate: optionalIsoDateTimeSchema,
        dueDate: optionalIsoDateTimeSchema,
        assigneeIds: assigneeIdsSchema.optional(),
        userId: optionalNonEmptyString.describe(
          "Single assignee; assigneeIds takes precedence",
        ),
        parentId: optionalNonEmptyString.describe(
          "Create the task as a subtask of this task (same project)",
        ),
      }),
    },
    async (args) => {
      const body: Record<string, string | string[] | undefined> = {
        title: args.title,
        description: args.description,
        priority: args.priority,
        status: args.status,
      };
      if (args.startDate !== undefined) body.startDate = args.startDate;
      if (args.dueDate !== undefined) body.dueDate = args.dueDate;
      if (args.assigneeIds !== undefined) body.assigneeIds = args.assigneeIds;
      else if (args.userId !== undefined) body.userId = args.userId;
      if (args.parentId !== undefined) body.parentId = args.parentId;
      return run(() =>
        client.json(`/api/task/${encodeURIComponent(args.projectId)}`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
    },
  );

  registerTool(
    "update_task",
    {
      description:
        "Update a task (fetches current task, merges fields, then full update).",
      inputSchema: z.object({
        taskId: nonEmptyString,
        title: optionalNonEmptyString,
        description: z.string().nullable().optional(),
        status: optionalNonEmptyString,
        priority: prioritySchema.optional(),
        projectId: optionalNonEmptyString,
        position: z.number().optional(),
        startDate: nullableOptionalIsoDateTimeSchema,
        dueDate: nullableOptionalIsoDateTimeSchema,
        assigneeIds: assigneeIdsSchema
          .nullable()
          .optional()
          .describe(
            "Replaces every assignee; null or [] clears them. Omit to keep them.",
          ),
        userId: nullableOptionalNonEmptyString.describe(
          "Single assignee: another member replaces every assignee, null clears them",
        ),
      }),
    },
    async (args) => {
      const { taskId, ...patch } = args;
      return run(async () => {
        const existing = (await client.json(
          `/api/task/${encodeURIComponent(taskId)}`,
          { method: "GET" },
        )) as Record<string, unknown>;
        const body = buildFullTaskUpdateBody(existing, patch);
        return client.json(`/api/task/${encodeURIComponent(taskId)}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
      });
    },
  );

  registerTool(
    "query_tasks",
    {
      description:
        "Query tasks across a workspace's projects with the task query engine (POST /api/task-query): an and/or filter tree, grouping, ordering and paging in one call. Set conditions use operator in / notIn with values (ids, 'none' for no value, 'me' for you); date conditions compare days in timeZone. Returns groups (task ids and exact counts), tasks by id and lookups; mode ids returns every matching id, counts only the counts. Load more of one group with group and its nextCursor.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        projectIds: z
          .array(nonEmptyString)
          .min(1)
          .max(100)
          .optional()
          .describe("Projects to search; omitted means every active project"),
        filters: z
          .record(z.string(), z.unknown())
          .nullable()
          .optional()
          .describe(
            "A condition { key, operator, values?, date?, from?, to?, amount?, unit?, fieldId? } or a group { op: 'and' | 'or', children }. Keys: status, group, priority, assignee, createdBy, label, cycle, module, estimate, project, parent, customField (a multi-select or person field matches any one of its values), startDate, dueDate, createdAt, updatedAt, completedAt.",
          ),
        archived: z.enum(ARCHIVED_FILTERS).optional(),
        search: z.string().max(256).optional(),
        groupBy: z.enum(GROUP_BY_KEYS).optional(),
        subGroupBy: z.enum(GROUP_BY_KEYS).optional(),
        orderBy: z.enum(ORDER_BY_FIELDS).optional(),
        orderDirection: z.enum(ORDER_DIRECTIONS).optional(),
        include: z.array(z.enum(TASK_QUERY_INCLUDES)).optional(),
        mode: z.enum(TASK_QUERY_MODES).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        group: optionalNonEmptyString.describe(
          "Load more of this group (all when ungrouped)",
        ),
        cursor: optionalNonEmptyString.describe("The group's nextCursor"),
        timeZone: optionalNonEmptyString.describe("IANA zone, default UTC"),
      }),
    },
    async (args) =>
      run(() =>
        client.json("/api/task-query", {
          method: "POST",
          body: JSON.stringify({
            workspaceId: args.workspaceId,
            scope: args.projectIds
              ? { projectIds: args.projectIds }
              : undefined,
            filters: args.filters,
            archived: args.archived,
            search: args.search,
            display: {
              groupBy: args.groupBy,
              subGroupBy: args.subGroupBy,
              orderBy: args.orderBy
                ? { field: args.orderBy, direction: args.orderDirection }
                : undefined,
            },
            include: args.include,
            mode: args.mode,
            page: { limit: args.limit, group: args.group, cursor: args.cursor },
            context: args.timeZone ? { timeZone: args.timeZone } : undefined,
          }),
        }),
      ),
  );

  registerTool(
    "list_custom_fields",
    {
      description:
        "List a project's custom fields: id, name, type (text, number, date, dropdown, boolean, multi_select, person, url, datetime, formula), options, default value and, for formulas, the expression. Values are read with query_tasks (include customFields).",
      inputSchema: z.object({ projectId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/custom-field/project/${encodeURIComponent(args.projectId)}`,
          { method: "GET" },
        ),
      ),
  );

  registerTool(
    "set_custom_field_value",
    {
      description:
        'Set or clear ("") one custom field value on a task. Multi-select takes a JSON array of options (["Red","Blue"]), person a JSON array of user ids of members who can see the project, datetime ISO 8601 with an offset, url an http or https address. Formula fields are calculated and refuse any value.',
      inputSchema: z.object({
        taskId: nonEmptyString,
        fieldId: nonEmptyString,
        value: z.string().max(10000),
      }),
    },
    async (args) =>
      run(() =>
        client.json("/api/custom-field/value", {
          method: "PUT",
          body: JSON.stringify({
            taskId: args.taskId,
            fieldId: args.fieldId,
            value: args.value,
          }),
        }),
      ),
  );

  registerTool(
    "move_task",
    {
      description:
        "Move a task to another project (and optional column status).",
      inputSchema: z.object({
        taskId: nonEmptyString,
        destinationProjectId: nonEmptyString,
        destinationStatus: optionalNonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/move/${encodeURIComponent(args.taskId)}`, {
          method: "PUT",
          body: JSON.stringify({
            destinationProjectId: args.destinationProjectId,
            ...(args.destinationStatus !== undefined
              ? { destinationStatus: args.destinationStatus }
              : {}),
          }),
        }),
      ),
  );

  registerTool(
    "update_task_status",
    {
      description: "Update only the status (column) of a task.",
      inputSchema: z.object({ taskId: nonEmptyString, status: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/status/${encodeURIComponent(args.taskId)}`, {
          method: "PUT",
          body: JSON.stringify({ status: args.status }),
        }),
      ),
  );

  registerTool(
    "list_task_comments",
    {
      description:
        "List comments on a task, oldest first. Replies carry the parentId of their thread's top-level comment.",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/comment/${encodeURIComponent(args.taskId)}`, {
          method: "GET",
        }),
      ),
  );

  registerTool(
    "create_task_comment",
    {
      description:
        "Add a comment to a task. Pass parentId (a comment id from list_task_comments) to reply in that comment's thread; a reply to a reply joins its top-level comment's thread.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        content: nonEmptyString,
        parentId: nonEmptyString.max(128).optional(),
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/comment/${encodeURIComponent(args.taskId)}`, {
          method: "POST",
          body: JSON.stringify({
            content: args.content,
            ...(args.parentId ? { parentId: args.parentId } : {}),
          }),
        }),
      ),
  );

  registerTool(
    "update_task_comment",
    {
      description: "Update one of your comments on a task.",
      inputSchema: z.object({
        commentId: nonEmptyString,
        content: nonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/comment/${encodeURIComponent(args.commentId)}`, {
          method: "PUT",
          body: JSON.stringify({ content: args.content }),
        }),
      ),
  );

  registerTool(
    "delete_task_comment",
    {
      description: "Delete one of your comments from a task.",
      inputSchema: z.object({ commentId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/comment/${encodeURIComponent(args.commentId)}`, {
          method: "DELETE",
        }),
      ),
  );

  registerTool(
    "list_workspace_labels",
    {
      description: "List labels defined in a workspace.",
      inputSchema: z.object({ workspaceId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/label/workspace/${encodeURIComponent(args.workspaceId)}`,
          { method: "GET" },
        ),
      ),
  );

  registerTool(
    "list_assets",
    {
      description:
        "List the workspace's asset and location register (machines, vehicles, sites, areas, lines). A register tasks link to, not a maintenance or inventory system. Each item has its code, kind, status, parent location and its count of open linked tasks.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        q: z
          .string()
          .max(200)
          .optional()
          .describe("Matches name, code or external id"),
        kind: z.enum(["asset", "location"]).optional(),
        status: z.enum(["in_service", "out_of_service", "retired"]).optional(),
        parentId: z
          .string()
          .max(64)
          .optional()
          .describe(
            "Items directly inside this location; none for the top level",
          ),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams();
      if (args.q) qs.set("q", args.q);
      if (args.kind) qs.set("kind", args.kind);
      if (args.status) qs.set("status", args.status);
      if (args.parentId) qs.set("parentId", args.parentId);
      const query = qs.toString();
      return run(() =>
        client.json(
          `/api/asset-register/workspace/${encodeURIComponent(args.workspaceId)}${query ? `?${query}` : ""}`,
          { method: "GET" },
        ),
      );
    },
  );

  registerTool(
    "get_asset",
    {
      description:
        "Get one asset or location by ID: its fields, the locations holding it and the items inside it.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/asset-register/${encodeURIComponent(args.id)}`, {
          method: "GET",
        }),
      ),
  );

  registerTool(
    "list_asset_tasks",
    {
      description:
        "List what is linked to an asset or location: its tasks (open first, with open or done state), the inspections run on them and its intake requests, from projects you can see.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/asset-register/${encodeURIComponent(args.id)}/history`,
          { method: "GET" },
        ),
      ),
  );

  // Engineering change requests (Items app), read only.
  registerTool(
    "get_change_request",
    {
      description:
        "Get an engineering change request by ID: its number, stage (draft, in_review, approved, released or cancelled), category, reason, affected items with their drafts, the approval state and the moves you may make now. Needs change_request:read; the Items app must be on.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/change-request/${encodeURIComponent(args.id)}`, {
          method: "GET",
        }),
      ),
  );

  registerTool(
    "get_change_request_diff",
    {
      description:
        "Compare an engineering change request's drafts with what they replace, item by item: BOM lines, operations, item properties and files that were added, removed or changed. Never costs. Needs change_request:read and item_method:read.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/change-request/${encodeURIComponent(args.id)}/diff`, {
          method: "GET",
        }),
      ),
  );

  registerTool(
    "get_change_request_impact",
    {
      description:
        "Where an engineering change request's affected items are used now: parent bills of materials, operations that use them as tools, linked tasks, inspection checklists and other open change requests, from projects you can see. Needs change_request:read and item:read.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/change-request/${encodeURIComponent(args.id)}/impact`,
          { method: "GET" },
        ),
      ),
  );

  // ---- wave2-G: start ---- Items (read only). No route here returns a cost.
  registerTool(
    "search_items",
    {
      description:
        "Search a workspace's items (parts, materials, tools, consumables, services) by number or name. Lists current revisions of active items unless asked otherwise, 50 at a time with a cursor. Each item has its number, revision, status (draft, released or obsolete), kind, supply (make, buy or stock), unit and category. Never costs. Needs item:read; the Items app must be on.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        q: z.string().max(200).optional().describe("Matches number or name"),
        kind: z
          .enum(["part", "material", "tool", "consumable", "service"])
          .optional(),
        status: z.enum(["draft", "released", "obsolete"]).optional(),
        active: z
          .enum(["active", "inactive", "all"])
          .optional()
          .describe("active (default), inactive or all"),
        allRevisions: z
          .boolean()
          .optional()
          .describe("true lists every revision, not only the current one"),
        cursor: z.string().max(400).optional(),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams();
      if (args.q) qs.set("q", args.q);
      if (args.kind) qs.set("kind", args.kind);
      if (args.status) qs.set("status", args.status);
      if (args.active) qs.set("active", args.active);
      if (args.allRevisions) qs.set("allRevisions", "true");
      if (args.cursor) qs.set("cursor", args.cursor);
      const query = qs.toString();
      return run(() =>
        client.json(
          `/api/items/workspace/${encodeURIComponent(args.workspaceId)}${query ? `?${query}` : ""}`,
          { method: "GET" },
        ),
      );
    },
  );

  registerTool(
    "get_item",
    {
      description:
        "Get one item revision by ID: number, revision, status, kind, supply, tracking, unit, category, description, its other revisions, how many tasks link to it and the actions allowed now. Never costs. Needs item:read; the Items app must be on.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/items/item/${encodeURIComponent(args.id)}`, {
          method: "GET",
        }),
      ),
  );

  registerTool(
    "get_item_bom",
    {
      description:
        "Get an item's bill of materials, exploded level by level from its active make method: each component with its quantity per unit of the item, with and without scrap. Loops are flagged, not walked. Never costs. Needs item_method:read; the Items app must be on.",
      inputSchema: z.object({
        id: nonEmptyString,
        depth: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("How many levels to explode"),
      }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/items/item/${encodeURIComponent(args.id)}/bom${args.depth ? `?depth=${args.depth}` : ""}`,
          { method: "GET" },
        ),
      ),
  );

  registerTool(
    "list_item_used_in",
    {
      description:
        "Where an item is used: parent bills of materials, operations that need it as a tool, linked tasks and their projects (only projects you can see), inspection checklists and open change requests. Needs item:read; the Items app must be on.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/items/item/${encodeURIComponent(args.id)}/used-in`, {
          method: "GET",
        }),
      ),
  );
  // ---- wave2-G: end ----

  // Stock levels (Inventory app): quantities only, never values.
  registerTool(
    "list_stock",
    {
      description:
        "List what a workspace holds in stock, by item number, 50 at a time with a cursor: each item with its unit, on-hand quantity and the available part of it (stock in locations kept out of available stock does not count). With siteId the figures are that site's. Quantities are decimal text in the item's unit. Never costs. Needs stock:read; the Inventory app must be on.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        q: z.string().max(200).optional().describe("Matches number or name"),
        siteId: nonEmptyString.optional(),
        view: z
          .enum(["all", "in_stock", "below", "negative"])
          .optional()
          .describe(
            "all (default), in_stock, below (under a minimum) or negative",
          ),
        cursor: z.string().max(600).optional(),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams();
      if (args.q) qs.set("q", args.q);
      if (args.siteId) qs.set("siteId", args.siteId);
      if (args.view) qs.set("view", args.view);
      if (args.cursor) qs.set("cursor", args.cursor);
      const query = qs.size > 0 ? `?${qs}` : "";
      return run(() =>
        client.json(
          `/api/inventory/${encodeURIComponent(args.workspaceId)}/stock${query}`,
          { method: "GET" },
        ),
      );
    },
  );

  registerTool(
    "get_item_stock",
    {
      description:
        "Where one item is in stock: on hand and available per site and per location, with its minimum, maximum, lead time and open reorder task at each site (only tasks you can see). Quantities are decimal text in the item's unit. Never costs. Needs stock:read; the Inventory app must be on.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        itemId: nonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/inventory/${encodeURIComponent(args.workspaceId)}/stock/items/${encodeURIComponent(args.itemId)}`,
          { method: "GET" },
        ),
      ),
  );

  registerTool(
    "list_stock_movements",
    {
      description:
        "List stock movements, newest first, 50 at a time with a cursor: when, which item, how much went in or out, at which site and location, what kind of movement and the document behind it. Filter by item, site, location (with the places inside it), kind and posting date. Never costs. Needs stock:read; the Inventory app must be on.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        itemId: nonEmptyString.optional(),
        siteId: nonEmptyString.optional(),
        locationId: nonEmptyString.optional(),
        kind: z
          .enum(["receipt", "shipment", "move", "adjust", "count", "scrap"])
          .optional(),
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("First posting date, YYYY-MM-DD"),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Last posting date, YYYY-MM-DD"),
        cursor: z.string().max(600).optional(),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams();
      if (args.itemId) qs.set("itemId", args.itemId);
      if (args.siteId) qs.set("siteId", args.siteId);
      if (args.locationId) qs.set("binId", args.locationId);
      if (args.kind) qs.set("kind", args.kind);
      if (args.from) qs.set("from", args.from);
      if (args.to) qs.set("to", args.to);
      if (args.cursor) qs.set("cursor", args.cursor);
      const query = qs.size > 0 ? `?${qs}` : "";
      return run(() =>
        client.json(
          `/api/inventory/${encodeURIComponent(args.workspaceId)}/stock/movements${query}`,
          { method: "GET" },
        ),
      );
    },
  );

  registerTool(
    "list_stock_locations",
    {
      description:
        "List the locations (bins) that hold stock, by code, 50 at a time with a cursor: each with its site, the path of places around it, whether it is in use and whether its stock counts as available. Needs stock:read; the Inventory app must be on.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        q: z.string().max(200).optional().describe("Matches code or name"),
        siteId: nonEmptyString.optional(),
        cursor: z.string().max(600).optional(),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams();
      if (args.q) qs.set("q", args.q);
      if (args.siteId) qs.set("siteId", args.siteId);
      if (args.cursor) qs.set("cursor", args.cursor);
      const query = qs.size > 0 ? `?${qs}` : "";
      return run(() =>
        client.json(
          `/api/inventory/${encodeURIComponent(args.workspaceId)}/locations${query}`,
          { method: "GET" },
        ),
      );
    },
  );

  // Stock documents (Inventory app), read only: quantities, never costs.
  registerTool(
    "list_stock_documents",
    {
      description:
        "List stock documents, newest first, 50 at a time with a cursor: receipts, shipments, transfers and adjustments, each with its number, status (draft, in_approval, in_transit, posted, voided), site, partner, first item and number of lines. Use status open for everything not finished yet, and waiting inspection for receipts whose goods still wait for a check. Never costs. Needs stock:read; the Inventory app must be on.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        q: z
          .string()
          .max(200)
          .optional()
          .describe("Matches number, partner or reference"),
        kind: z
          .enum(["receipt", "shipment", "transfer", "adjustment"])
          .optional(),
        status: z
          .enum([
            "open",
            "draft",
            "in_approval",
            "in_transit",
            "posted",
            "voided",
          ])
          .optional(),
        siteId: nonEmptyString.optional().describe("From or to this site"),
        itemId: nonEmptyString.optional(),
        waiting: z.enum(["inspection"]).optional(),
        cursor: z.string().max(600).optional(),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams();
      if (args.q) qs.set("q", args.q);
      if (args.kind) qs.set("kind", args.kind);
      if (args.status) qs.set("status", args.status);
      if (args.siteId) qs.set("siteId", args.siteId);
      if (args.itemId) qs.set("itemId", args.itemId);
      if (args.waiting) qs.set("waiting", args.waiting);
      if (args.cursor) qs.set("cursor", args.cursor);
      const query = qs.size > 0 ? `?${qs}` : "";
      return run(() =>
        client.json(
          `/api/inventory/${encodeURIComponent(args.workspaceId)}/documents${query}`,
          { method: "GET" },
        ),
      );
    },
  );

  registerTool(
    "get_stock_document",
    {
      description:
        "One stock document by ID: its status, sites, partner, dates and every line with item, quantity, locations, what was moved or arrived, what is still on its way and its inspection. Quantities are decimal text in the item's unit. Never costs. Needs stock:read; the Inventory app must be on.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        documentId: nonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/inventory/${encodeURIComponent(args.workspaceId)}/documents/${encodeURIComponent(args.documentId)}`,
          { method: "GET" },
        ),
      ),
  );

  registerTool(
    "create_label",
    {
      description:
        "Create a label in a workspace (optionally attach to a task).",
      inputSchema: z.object({
        name: nonEmptyString,
        color: hexColorSchema,
        workspaceId: nonEmptyString,
        taskId: optionalNonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json("/api/label", {
          method: "POST",
          body: JSON.stringify({
            name: args.name,
            color: args.color,
            workspaceId: args.workspaceId,
            ...(args.taskId !== undefined ? { taskId: args.taskId } : {}),
          }),
        }),
      ),
  );

  registerTool(
    "attach_label_to_task",
    {
      description: "Attach an existing label to a task.",
      inputSchema: z.object({
        labelId: nonEmptyString,
        taskId: nonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/label/${encodeURIComponent(args.labelId)}/task`, {
          method: "PUT",
          body: JSON.stringify({ taskId: args.taskId }),
        }),
      ),
  );

  registerTool(
    "detach_label_from_task",
    {
      description: "Detach a label from its current task.",
      inputSchema: z.object({ labelId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/label/${encodeURIComponent(args.labelId)}/task`, {
          method: "DELETE",
        }),
      ),
  );

  registerTool(
    "create_task_relation",
    {
      description:
        "Create a relation between two tasks of a workspace (they may be in different projects). relationType: 'subtask' (sourceTaskId is the parent of targetTaskId; same project, one parent per task), 'blocks' or 'blocking' (sourceTaskId blocks targetTaskId), 'blocked_by' (sourceTaskId is blocked by targetTaskId), 'related', 'duplicate' (sourceTaskId is a duplicate of targetTaskId), 'start_before' / 'start_after' (sourceTaskId starts before / after targetTaskId), 'finish_before' / 'finish_after' (sourceTaskId finishes before / after targetTaskId). Inverse names are stored flipped, so the returned row may swap the ids. Two tasks share at most one non-subtask relation.",
      inputSchema: z.object({
        sourceTaskId: nonEmptyString,
        targetTaskId: nonEmptyString,
        relationType: z.enum([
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
        ]),
      }),
    },
    async (args) =>
      run(() =>
        client.json("/api/task-relation", {
          method: "POST",
          body: JSON.stringify({
            sourceTaskId: args.sourceTaskId,
            targetTaskId: args.targetTaskId,
            relationType: args.relationType,
          }),
        }),
      ),
  );

  registerTool(
    "get_task_relations",
    {
      description:
        "List all relations involving a task, oldest first. relationType is the stored type (source → target): subtask (source is the parent), blocks, related, duplicate, start_before or finish_before.",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task-relation/${encodeURIComponent(args.taskId)}`, {
          method: "GET",
        }),
      ),
  );

  registerTool(
    "set_task_parent",
    {
      description:
        "Set, change or clear a task's parent in one step. parentTaskId must be a task of the same project that is not one of the task's own subtasks; null removes the parent.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        parentTaskId: nonEmptyString.nullable(),
      }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/task-relation/parent/${encodeURIComponent(args.taskId)}`,
          {
            method: "PUT",
            body: JSON.stringify({ parentTaskId: args.parentTaskId }),
          },
        ),
      ),
  );

  registerTool(
    "delete_task_relation",
    {
      description: "Delete a task relation by its relation ID.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task-relation/${encodeURIComponent(args.id)}`, {
          method: "DELETE",
        }),
      ),
  );

  registerTool(
    "delete_label",
    {
      description:
        "Delete a label by ID. Only task-associated labels can be deleted; workspace-level labels (taskId null) are rejected by the API.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(async () => {
        const label = (await client.json(
          `/api/label/${encodeURIComponent(args.id)}`,
          { method: "GET" },
        )) as { taskId?: string | null };
        if (!label?.taskId) {
          throw new Error(
            "Label is not associated with a task and cannot be deleted (workspace-level labels are not deletable via this endpoint).",
          );
        }
        return client.json(`/api/label/${encodeURIComponent(args.id)}`, {
          method: "DELETE",
        });
      }),
  );

  registerTool(
    "list_workspace_members",
    {
      description:
        "List the members of a workspace. Use this to resolve the user ID an assignee tool expects.",
      inputSchema: z.object({ workspaceId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/workspace/${encodeURIComponent(args.workspaceId)}/members`,
        ),
      ),
  );

  registerTool(
    "search",
    {
      description:
        'Ranked full-text search across tasks, projects, workspaces, comments, activities, pages, whiteboards, cycles, modules, saved views and intake requests. Supports "quoted phrases", or and -exclude; the last word also matches as a prefix, and an exact task key (WEB-12) comes first. Task, comment, page and whiteboard results include a highlighted snippet.',
      inputSchema: z.object({
        q: nonEmptyString.describe("Search query"),
        type: z
          .enum([
            "all",
            "tasks",
            "projects",
            "workspaces",
            "comments",
            "activities",
            "pages",
            "whiteboards",
            "cycles",
            "modules",
            "views",
            "intake",
          ])
          .optional()
          .describe("Restrict results to one kind. Defaults to all."),
        workspaceId: optionalNonEmptyString.describe("Limit to one workspace"),
        projectId: optionalNonEmptyString.describe("Limit to one project"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum results, 1 to 50. Defaults to 20."),
      }),
    },
    async (args) => {
      const qs = new URLSearchParams({ q: args.q });
      if (args.type) qs.set("type", args.type);
      if (args.workspaceId) qs.set("workspaceId", args.workspaceId);
      if (args.projectId) qs.set("projectId", args.projectId);
      if (args.limit !== undefined) qs.set("limit", String(args.limit));
      return run(() => client.json(`/api/search?${qs.toString()}`));
    },
  );

  registerTool(
    "list_project_columns",
    {
      description:
        "List a project's columns. Their slugs are the values update_task_status and create_task accept as a status.",
      inputSchema: z.object({ projectId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/column/${encodeURIComponent(args.projectId)}`),
      ),
  );

  registerTool(
    "delete_task",
    {
      description:
        "Move a task, with its sub-tasks, to the project's trash. It disappears everywhere but can be brought back with restore_task until it is deleted permanently (after the instance's trash retention, 30 days by default).",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/${encodeURIComponent(args.taskId)}`, {
          method: "DELETE",
        }),
      ),
  );

  registerTool(
    "restore_task",
    {
      description:
        "Bring a task back from the trash, with the sub-tasks deleted together with it, into its column (or the project's entry column when that column is gone). Fails while the task's project is itself in the trash.",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/trash/task/${encodeURIComponent(args.taskId)}/restore`,
          { method: "POST" },
        ),
      ),
  );

  registerTool(
    "update_task_assignee",
    {
      description:
        "Replace all of a task's assignees with one workspace member, or pass null to clear them. To keep the others, use update_task_assignees.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        userId: nonEmptyString
          .nullable()
          .describe("Member user ID, or null to unassign"),
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/assignee/${encodeURIComponent(args.taskId)}`, {
          method: "PUT",
          body: JSON.stringify({ userId: args.userId }),
        }),
      ),
  );

  registerTool(
    "set_task_assignees",
    {
      description:
        "Set a task's complete list of assignees (workspace member user IDs). People who stay keep their order; new people are added at the end. Pass an empty list to unassign everyone.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        assigneeIds: assigneeIdsSchema,
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/assignees/${encodeURIComponent(args.taskId)}`, {
          method: "PUT",
          body: JSON.stringify({ assigneeIds: args.assigneeIds }),
        }),
      ),
  );

  registerTool(
    "update_task_assignees",
    {
      description:
        "Add and/or remove assignees of a task without touching the others. Adding someone already assigned, or removing someone who isn't, does nothing.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        add: assigneeIdsSchema.optional().describe("Member user IDs to add"),
        remove: assigneeIdsSchema
          .optional()
          .describe("Member user IDs to remove"),
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/assignees/${encodeURIComponent(args.taskId)}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...(args.add ? { add: args.add } : {}),
            ...(args.remove ? { remove: args.remove } : {}),
          }),
        }),
      ),
  );

  registerTool(
    "update_task_due_date",
    {
      description: "Set a task's due date. Omit dueDate to clear it.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        dueDate: optionalIsoDateTimeSchema,
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/task/due-date/${encodeURIComponent(args.taskId)}`, {
          method: "PUT",
          body: JSON.stringify(
            args.dueDate === undefined ? {} : { dueDate: args.dueDate },
          ),
        }),
      ),
  );

  registerTool(
    "list_task_time_entries",
    {
      description: "List the time entries logged against a task.",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/time-entry/task/${encodeURIComponent(args.taskId)}`),
      ),
  );

  registerTool(
    "get_time_entry",
    {
      description: "Get a single time entry by ID.",
      inputSchema: z.object({ id: nonEmptyString }),
    },
    async (args) =>
      run(() => client.json(`/api/time-entry/${encodeURIComponent(args.id)}`)),
  );

  registerTool(
    "create_time_entry",
    {
      description:
        "Log time against a task. Omit endTime to leave the entry running; a person has one running entry at a time, so this stops any other they have running.",
      inputSchema: z.object({
        taskId: nonEmptyString,
        startTime: isoDateTimeSchema,
        endTime: optionalIsoDateTimeSchema,
        description: optionalNonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json("/api/time-entry", {
          method: "POST",
          body: JSON.stringify({
            taskId: args.taskId,
            startTime: args.startTime,
            ...(args.endTime ? { endTime: args.endTime } : {}),
            ...(args.description ? { description: args.description } : {}),
          }),
        }),
      ),
  );

  registerTool(
    "update_time_entry",
    {
      description:
        "Update a time entry. startTime is required; omitting endTime keeps the stored one. startTime cannot be later than the end time.",
      inputSchema: z.object({
        id: nonEmptyString,
        startTime: isoDateTimeSchema,
        endTime: optionalIsoDateTimeSchema,
        description: optionalNonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/time-entry/${encodeURIComponent(args.id)}`, {
          method: "PUT",
          body: JSON.stringify({
            startTime: args.startTime,
            ...(args.endTime ? { endTime: args.endTime } : {}),
            ...(args.description ? { description: args.description } : {}),
          }),
        }),
      ),
  );

  // Costing app: the one costing tool. It submits a claim for
  // approval and answers only the new claim's id and status, never an
  // amount: money stays out of MCP output.
  registerTool(
    "add_expense",
    {
      description:
        "Submit an expense or material cost on a project (optionally one of its tasks) in a workspace with the Costing app on. It waits for someone with expense:approve before it counts as cost. Needs expense:create. Returns the new expense's id and status only.",
      inputSchema: z.object({
        projectId: nonEmptyString,
        taskId: optionalNonEmptyString,
        description: nonEmptyString.describe("What was bought or paid for"),
        amountMinor: z
          .number()
          .int()
          .positive()
          .describe(
            "Amount in minor units of the workspace currency (cents for USD)",
          ),
        entryDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("The day the cost was incurred, YYYY-MM-DD"),
        kind: z.enum(["expense", "material"]).optional(),
        billable: z.boolean().optional(),
      }),
    },
    async (args) =>
      run(async () => {
        const created = (await client.json(
          `/api/costing/project/${encodeURIComponent(args.projectId)}/expenses`,
          {
            method: "POST",
            body: JSON.stringify({
              description: args.description,
              amountMinor: args.amountMinor,
              entryDate: args.entryDate,
              ...(args.taskId ? { taskId: args.taskId } : {}),
              ...(args.kind ? { kind: args.kind } : {}),
              ...(args.billable !== undefined
                ? { billable: args.billable }
                : {}),
            }),
          },
        )) as { id?: unknown; status?: unknown };
        return { id: created?.id ?? null, status: created?.status ?? null };
      }),
  );

  registerTool(
    "list_task_activity",
    {
      description: "List a task's activity history.",
      inputSchema: z.object({ taskId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(`/api/activity/${encodeURIComponent(args.taskId)}`),
      ),
  );

  registerTool(
    "list_notifications",
    {
      description: "List the signed-in user's notifications.",
      inputSchema: z.object({}),
    },
    async () => run(() => client.json("/api/notification")),
  );

  // Margaya agents. Same names, inputs and API calls as the stdio package;
  // only here, run_agent can answer with a Tasks-extension task handle.
  registerTool(
    "list_agents",
    {
      description:
        "List a workspace's Margaya agents (AI teammates) with their id, name, role and whether they are on. Needs AI to be on for the workspace.",
      inputSchema: z.object({ workspaceId: nonEmptyString }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/ai/agents?workspaceId=${encodeURIComponent(args.workspaceId)}`,
        ),
      ),
  );

  registerTool(
    "run_agent",
    {
      description:
        "Start a Margaya agent on a task with instructions. The run works with at most your rights; risky changes wait for your approval. Returns the run (id, status): follow it with get_agent_run. On the HTTP endpoint (/api/mcp), a client that supports the MCP Tasks extension gets a task handle instead, and answers approvals and questions through tasks/update.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        agentId: nonEmptyString,
        taskId: nonEmptyString.describe("The task the agent works on"),
        prompt: z.string().trim().min(1).max(4_000),
      }),
    },
    async (args, extra) => {
      if (!clientSupportsTasks(extra)) {
        return run(() =>
          client.json(
            `/api/ai/agents/${encodeURIComponent(args.agentId)}/runs`,
            {
              method: "POST",
              body: JSON.stringify({
                workspaceId: args.workspaceId,
                taskId: args.taskId,
                prompt: args.prompt,
              }),
            },
          ),
        );
      }
      try {
        const started = await client.json<{ id: string }>(
          `/api/ai/agents/${encodeURIComponent(args.agentId)}/runs`,
          {
            method: "POST",
            body: JSON.stringify({
              workspaceId: args.workspaceId,
              taskId: args.taskId,
              prompt: args.prompt,
            }),
          },
        );
        // The run row exists before the handle is returned (durable task).
        const detail = await client.json<AgentRunJson>(
          `/api/ai/agents/runs/${encodeURIComponent(started.id)}?workspaceId=${encodeURIComponent(args.workspaceId)}`,
        );
        // A CreateTaskResult, not a CallToolResult: the SDK passes a
        // tools/call resultType other than "complete" through unchanged.
        return createTaskResult(
          args.workspaceId,
          detail,
        ) as unknown as McpToolResult;
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : String(e));
      }
    },
  );

  registerTool(
    "get_agent_run",
    {
      description:
        "Get an agent run: status (queued, running, awaiting_approval, needs_input, succeeded, failed, cancelled), the agent's question while it needs input, its summary, and every step with its change and approval state.",
      inputSchema: z.object({
        workspaceId: nonEmptyString,
        runId: nonEmptyString,
      }),
    },
    async (args) =>
      run(() =>
        client.json(
          `/api/ai/agents/runs/${encodeURIComponent(args.runId)}?workspaceId=${encodeURIComponent(args.workspaceId)}`,
        ),
      ),
  );

  // Cycles, modules and intake (B13 K27): the same file as the package's.
  registerPlanningTools({
    register: registerTool,
    client,
    run,
    fail: errorResult,
  });

  // Purchase orders: the same file as the package's.
  registerPurchasingTools({ register: registerTool, client, run });

  // Batches and serial numbers: the same file as the package's.
  registerLotTools({ register: registerTool, client, run });
  registerPeopleSkillTools({ register: registerTool, client, run });
  registerMachineTools({ register: registerTool, client, run });
  registerCustomerTools({ register: registerTool, client, run });
  registerSalesOrderTools({ register: registerTool, client, run });
  registerSalesQuoteTools({ register: registerTool, client, run });
  registerServiceJobTools({ register: registerTool, client, run });
  registerServiceUnitTools({ register: registerTool, client, run });

  // Work instructions: the same file as the package's.
  registerWorkInstructionTools({ register: registerTool, client, run });

  // Work orders: the same file as the package's.
  registerWorkOrderTools({ register: registerTool, client, run });

  // Records of every app by type: the same file as the package's.
  registerRecordTools({ register: registerTool, client, run });

  // Items and BOMs from another system: the same file as the package's.
  registerEngineeringImportTools({ register: registerTool, client, run });

  // Last, so it searches every tool above: the same file as the package's.
  registerToolSearch({
    register: registerTool,
    run,
    tools: () => catalog,
    hints: mcpToolAnnotations,
  });
}
