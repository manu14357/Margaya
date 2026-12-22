import { roundDecimal } from "@margaya/apps";
import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import {
  notHiddenProject,
  requestHiddenProjectIds,
} from "../project/visibility";
import { maySeeSalesPrices } from "../sales/platform";
import serviceContract from "../service-contract";
import { serviceJobTime } from "../service-job/log-time";
import { serviceJobSignature } from "../service-job/signature";
import servicePlan from "../service-plan";
import { serviceReturnLimits } from "../service-return/limits";
import { restockFeeField } from "../service-return/schema";
import { plainPercent } from "../service-return/types";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireServiceApp } from "./platform";
import { loadServiceSettings, saveServiceSettings } from "./settings";
import serviceVans from "./vans";

// Mounted at /service. Paths: /{workspaceId}/settings. Jobs, units and
// returns are in folders of their own.

const TAGS = ["Service"];
const MAX_TERMS = 5_000;
const MAX_RETURN_REASONS = 50;
const MAX_RETURN_REASON = 120;

const settingsSchema = z
  .object({
    jobProject: z
      .object({ id: z.string(), name: z.string() })
      .nullable()
      .openapi({
        description:
          "Where the task of a new job goes. Null too when you can't see it.",
      }),
    labourWarrantyMonths: z.number().int(),
    partsWarrantyMonths: z.number().int(),
    createUnitsOnShipment: z.boolean().openapi({
      description: "A shipped serial number becomes a customer unit",
    }),
    defaultBillRate: z.string().nullable().openapi({
      description:
        "Per hour; what a new job starts with. Null without sales_price:read.",
    }),
    pricesHidden: z.boolean(),
    estimateTerms: z.string().nullable(),
    emailCustomers: z.boolean().openapi({
      description:
        "One short email to the contact when a job starts, waits or is done",
    }),
    shareLinkDays: z.number().int(),
    issuePartsOn: z.enum(["use", "complete"]).openapi({
      description:
        "use: a stocked part leaves stock when it is added to a job. complete: all of a job's parts leave the technician's van (or the site) when the job is finished; reopening the job puts them back.",
    }),
    returnReasons: z.array(z.string()).openapi({
      description:
        "The reasons a return line offers, in this order. A line may still say something else.",
    }),
    restockFeePercent: z.string().openapi({
      description:
        "What a new return starts with: the part of a credit kept back as a restocking fee, in percent.",
    }),
  })
  .openapi("ServiceSettings");

const months = z.number().int().min(0).max(600);
const returnReasonsField = z
  .array(z.string().trim().min(1).max(MAX_RETURN_REASON))
  .max(MAX_RETURN_REASONS)
  .refine(
    (reasons) =>
      new Set(reasons.map((reason) => reason.toLowerCase())).size ===
      reasons.length,
    { message: "Each reason once" },
  )
  .openapi({ description: "Replaces the whole list." });
const settingsBody = z
  .strictObject({
    jobProjectId: z.string().min(1).max(64).nullable().optional(),
    labourWarrantyMonths: months.optional(),
    partsWarrantyMonths: months.optional(),
    createUnitsOnShipment: z.boolean().optional(),
    defaultBillRate: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number, zero or more")
      .nullable()
      .optional()
      .openapi({ description: "Needs sales_price:read as well." }),
    estimateTerms: z.string().trim().max(MAX_TERMS).nullable().optional(),
    emailCustomers: z.boolean().optional(),
    shareLinkDays: z.number().int().min(1).max(365).optional(),
    issuePartsOn: z.enum(["use", "complete"]).optional(),
    returnReasons: returnReasonsField.optional(),
    restockFeePercent: restockFeeField.optional(),
  })
  .openapi("UpdateServiceSettings");

const param = z.object({ workspaceId: z.string() });

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getServiceSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the Service settings",
  description:
    "Where new jobs go, the usual warranty, estimate terms and customer emails. Needs service_job:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ service_job: ["read"] }),
    requireServiceApp(),
  ],
  request: { params: param },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    403: errorResponse("Missing service_job:read, or the Service app is off"),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateServiceSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update the Service settings",
  description: "Only the fields sent change. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    requireServiceApp(),
  ],
  request: {
    params: param,
    body: {
      required: true,
      content: { "application/json": { schema: settingsBody } },
    },
  },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse(
      "Missing workspace:manage_settings, or the Service app is off",
    ),
    404: errorResponse("Unknown project"),
  },
});

/** The project, when it is live and the caller sees it. */
async function visibleProject(c: Context, projectId: string | null) {
  if (!projectId) return null;
  const [project] = await db
    .select({ id: projectTable.id, name: projectTable.name })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, c.get("workspaceId")),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
        notHiddenProject(projectTable.id, await requestHiddenProjectIds(c)),
      ),
    )
    .limit(1);
  return project ?? null;
}

async function settingsView(c: Context) {
  const [{ jobProjectId, defaultBillRate, ...settings }, prices] =
    await Promise.all([
      loadServiceSettings(db, c.get("workspaceId")),
      maySeeSalesPrices(c),
    ]);
  return {
    ...settings,
    restockFeePercent: plainPercent(settings.restockFeePercent),
    jobProject: await visibleProject(c, jobProjectId),
    defaultBillRate:
      prices && defaultBillRate !== null ? roundDecimal(defaultBillRate) : null,
    pricesHidden: !prices,
  };
}

const service = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(getSettingsRoute, async (c) => c.json(await settingsView(c), 200))
  .openapi(updateSettingsRoute, async (c) => {
    const patch = c.req.valid("json");
    if (patch.defaultBillRate !== undefined && !(await maySeeSalesPrices(c))) {
      throw new HTTPException(403, {
        message: "Your role can't see or set prices",
      });
    }
    if (patch.jobProjectId && !(await visibleProject(c, patch.jobProjectId))) {
      throw new HTTPException(404, { message: "Project not found" });
    }
    await saveServiceSettings({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      patch: {
        ...patch,
        ...(patch.estimateTerms === "" ? { estimateTerms: null } : {}),
      },
    });
    return c.json(await settingsView(c), 200);
  })
  // Contracts, plans, vans and return limits.
  .route("/", serviceContract)
  .route("/", servicePlan)
  .route("/", serviceVans)
  .route("/", serviceJobSignature)
  .route("/", serviceReturnLimits)
  .route("/", serviceJobTime);

export default service;
