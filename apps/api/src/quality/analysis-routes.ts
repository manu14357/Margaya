import { registerItemAccess } from "../asset-register/access";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  responseTimestamp,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { calibrationImpact } from "./calibration-impact";
import { requireQualityApp } from "./platform";
import { spcCharacteristics, spcChart } from "./spc-queries";

// Quality II: SPC charts and the out-of-calibration impact
// list. Mounted on the Quality router below its own routes. Both only read;
// what they show is derived, so nothing here has an event of its own.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off in this workspace";

const id = (description: string) => z.string().min(1).openapi({ description });
const number = z.number().nullable();

const characteristicSchema = z
  .object({
    familyId: z
      .string()
      .openapi({ description: "The plan, across all its revisions." }),
    key: z
      .string()
      .openapi({ description: "The characteristic, across revisions." }),
    name: z.string(),
    unit: z.string().nullable(),
    nominal: number,
    lowerLimit: number,
    upperLimit: number,
    planId: z.string(),
    planNumber: z.string(),
    planName: z.string(),
    itemId: z.string().nullable(),
    itemNumber: z.string().nullable(),
    itemName: z.string().nullable(),
  })
  .openapi("SpcCharacteristic");

const listSchema = z
  .object({
    characteristics: z.array(
      characteristicSchema.extend({
        readings: z.number().int(),
        lots: z.number().int(),
        lastMeasuredAt: responseTimestamp,
      }),
    ),
  })
  .openapi("SpcCharacteristicList");

const chartSchema = z
  .object({
    characteristic: characteristicSchema,
    analysis: z
      .object({
        chart: z.enum(["xbar_r", "individuals"]).openapi({
          description:
            "xbar_r: each lot (in subgroups of 2 to 10 readings) is a point; individuals: each reading is.",
        }),
        readings: z.number().int(),
        enough: z.boolean().openapi({
          description: "At least 25 readings, so the limits mean something.",
        }),
        mean: z.number(),
        sigma: z.number().openapi({
          description: "The spread within subgroups, from the mean range.",
        }),
        rangeMean: z.number(),
        cp: number,
        cpk: number,
        points: z.array(
          z.object({
            lotId: z.string(),
            lotNumber: z.string(),
            at: responseTimestamp,
            size: z.number().int(),
            value: z.number(),
            range: number,
            lower: z.number(),
            upper: z.number(),
            rangeLower: z.number(),
            rangeUpper: z.number(),
            signal: z.enum(["outside", "run"]).nullable().openapi({
              description:
                "outside: beyond a control limit; run: the eighth or later point in a row on one side of the mean.",
            }),
            rangeSignal: z.boolean(),
          }),
        ),
      })
      .nullable()
      .openapi({ description: "Null with fewer than two readings." }),
  })
  .openapi("SpcChart");

const impactSchema = z
  .object({
    failedAt: nullableResponseTimestamp.openapi({
      description: "The failed calibration; null while nothing is in doubt.",
    }),
    since: nullableResponseTimestamp.openapi({
      description: "The last passed calibration before it, or null for none.",
    }),
    results: z.array(
      z.object({
        kind: z.enum(["lot", "inspection"]),
        recordId: z.string().openapi({
          description: "The inspection lot, or the inspection's task.",
        }),
        projectId: z.string().nullable(),
        number: z.string(),
        subject: z.string().nullable(),
        characteristic: z.string(),
        value: z.string().nullable(),
        result: z.enum(["pass", "fail"]).nullable(),
        recordedAt: responseTimestamp,
      }),
    ),
    more: z.boolean().openapi({
      description: "More than 500 results; the newest are listed.",
    }),
  })
  .openapi("CalibrationImpact");

const SPC_READ = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ inspection_plan: ["read"] }),
  requireQualityApp(),
] as const;

const listRoute = createRoute({
  method: "get",
  operationId: "listSpcCharacteristics",
  path: "/workspace/{workspaceId}/spc",
  tags: TAGS,
  summary: "List characteristics with a control chart",
  description:
    "Numeric characteristics of inspection plans with two or more readings, the latest measured first (200 at most). Readings of work orders in projects you can't see are left out. Needs inspection_plan:read.",
  middleware: [...SPC_READ] as const,
  request: {
    params: z.object({ workspaceId: id("The workspace's id.") }),
    query: z.object({
      q: z.string().max(200).optional().openapi({
        description: "Characteristic, plan or item.",
      }),
      itemId: z.string().min(1).optional(),
    }),
  },
  responses: {
    200: jsonResponse("The characteristics", listSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
  },
});

const chartRoute = createRoute({
  method: "get",
  operationId: "getSpcChart",
  path: "/workspace/{workspaceId}/spc/chart",
  tags: TAGS,
  summary: "Get a control chart",
  description:
    "An X-bar and R chart when lots have two or more readings, an individuals and moving range chart when most have one, with control limits from the spread within lots, and Cp and Cpk against the plan's limits. Needs inspection_plan:read.",
  middleware: [...SPC_READ] as const,
  request: {
    params: z.object({ workspaceId: id("The workspace's id.") }),
    query: z.object({
      familyId: id("The plan's family id."),
      key: id("The characteristic's key."),
      lots: z.coerce.number().int().min(2).max(200).optional().openapi({
        description: "How many of the newest lots to chart (default 50).",
      }),
    }),
  },
  responses: {
    200: jsonResponse("The chart", chartSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
    404: errorResponse("Characteristic not found"),
  },
});

const impactRoute = createRoute({
  method: "get",
  operationId: "getCalibrationImpact",
  path: "/gauge/{registerItemId}/impact",
  tags: TAGS,
  summary: "List results a failed calibration puts in doubt",
  description:
    "While a gauge's newest calibration is a failure: every inspection result measured with it since its last passed calibration. Empty otherwise. Results in projects you can't see are left out. Needs gauge:read and inspection_plan:read.",
  middleware: [
    registerItemAccess("registerItemId"),
    requireWorkspacePermission({
      gauge: ["read"],
      inspection_plan: ["read"],
    }),
    requireQualityApp(),
  ] as const,
  request: {
    params: z.object({
      registerItemId: id("The register item's id (the gauge)."),
    }),
  },
  responses: {
    200: jsonResponse("The results in doubt", impactSchema),
    403: errorResponse(`Missing a permission, or ${APP_OFF}`),
    404: errorResponse("Not a gauge, or not found"),
  },
});

const qualityAnalysis = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) =>
    c.json(
      {
        characteristics: await spcCharacteristics(
          c.get("workspaceId"),
          c.req.valid("query"),
          await requestHiddenProjectIds(c),
        ),
      },
      200,
    ),
  )
  .openapi(chartRoute, async (c) =>
    c.json(
      await spcChart(
        c.get("workspaceId"),
        c.req.valid("query"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(impactRoute, async (c) =>
    c.json(
      await calibrationImpact(
        c.req.valid("param").registerItemId,
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  );

export default qualityAnalysis;
