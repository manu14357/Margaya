import { requireEntitlement } from "../billing/require-entitlement-middleware";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  lookupNotFound,
  z,
} from "../openapi";
import { pageCallerOf } from "../page/controllers/shared";
import { pageSchema } from "../page/response";
import { PAGE_LIMITS } from "../page/types";
import { requireProjectFeature } from "../project/features";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { openJournalDay } from "./journal";

const journalParam = z.object({ projectId: z.string() });

/** A real calendar day between 1900 and 2199. */
export const journalDate = z
  .string()
  .regex(/^(19|20|21)\d{2}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date")
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number) as [
      number,
      number,
      number,
    ];
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, "Use a real calendar day")
  .openapi({
    description:
      "The caller's calendar day (YYYY-MM-DD), in their own time zone: the web sends today's local date.",
    example: "2026-11-27",
  });

const openJournalDayBody = z
  .object({
    date: journalDate,
    title: z.string().trim().max(PAGE_LIMITS.titleLength).optional().openapi({
      description:
        "Title for a new entry (the web sends the day in the reader's language). Default: the date. Ignored when the entry exists.",
    }),
  })
  .strict();

const journalDaySchema = z
  .object({
    created: z.boolean().openapi({
      description: "Whether this call created the entry.",
    }),
    page: pageSchema,
  })
  .openapi("JournalDay");

const openJournalDayRoute = createRoute({
  method: "post",
  operationId: "openJournalDay",
  path: "/project/{projectId}",
  tags: ["Pages"],
  summary: "Open a journal day",
  description:
    "The caller's daily journal entry for the date in this project, created (private, top level, empty) when there is none yet. Calling it twice for the same day returns the same page.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ page: ["create"] }),
    requireProjectFeature("pages", { resource: "project", key: "projectId" }),
    requireEntitlement,
  ] as const,
  request: {
    params: journalParam,
    body: {
      required: true,
      content: { "application/json": { schema: openJournalDayBody } },
    },
  },
  responses: {
    200: jsonResponse("The day's entry", journalDaySchema),
    400: errorResponse("Invalid date or body"),
    403: errorResponse(
      "No workspace access, missing page:create, or the project's Pages feature is off",
    ),
    404: lookupNotFound("project"),
    409: errorResponse("The project has 5,000 pages"),
  },
});

type JournalVariables = BaseVariables & { workspaceId: string };

const pageJournal = apiRouter<JournalVariables>().openapi(
  openJournalDayRoute,
  async (c) => {
    const { date, title } = c.req.valid("json");
    return c.json(
      await openJournalDay({
        workspaceId: c.get("workspaceId"),
        projectId: c.req.valid("param").projectId,
        date,
        title,
        caller: await pageCallerOf(c),
      }),
      200,
    );
  },
);

export default pageJournal;
