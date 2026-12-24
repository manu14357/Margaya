import { addDecimal, compareDecimal, divideDecimal } from "@margaya/apps";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { supplierTable } from "../database/schema";
import { inCompanyCurrency } from "../finance/bills/math";
import { companyCurrency } from "../item-cost/service";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { currencyDigits } from "../purchase-order/money";
import { maySeePrices, requirePurchasingApp } from "../purchasing/platform";
import { isQualityAppOn } from "../quality/platform";
import { computeScorecard, periodWindow } from "../supplier-quality/scorecard";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { SUPPLIER_NOT_FOUND } from "./types";

// How a supplier did over the last months, for the supplier page. Each part
// answers only to people who may see where it comes from: delivery to
// purchase order readers, quality to Quality readers while the Quality app
// is on, and the price variance (approved bills against the receipt price)
// to people who read bills and see purchase prices. A part someone may not
// see is null. Counts and rates are the scorecard's; the price variance is
// money and never leaves this route.

type Variables = BaseVariables & { workspaceId: string };

const MONTHS = [3, 6, 12] as const;

const paramsSchema = z.object({
  workspaceId: z.string(),
  supplierId: z.string(),
});
const querySchema = z.object({
  months: z.enum(["3", "6", "12"]).optional().openapi({
    description: "How many months back, this one included. 12 when left out.",
  }),
});

const rate = z.number().nullable();
const performanceSchema = z
  .object({
    months: z.number().int(),
    start: z.string().openapi({ description: "First day, YYYY-MM-DD." }),
    end: z
      .string()
      .openapi({ description: "The day after the last, YYYY-MM-DD." }),
    delivery: z
      .object({
        receiptLines: z.number().int(),
        dueLines: z.number().int(),
        onTimeLines: z.number().int(),
        onTimeRate: rate,
        inspectedQuantity: z.number(),
        rejectedQuantity: z.number(),
        rejectRate: rate,
      })
      .nullable()
      .openapi({
        description:
          "Receipt lines against their promised (else required) date, and receipt inspections. Null without purchase_order:read.",
      }),
    quality: z
      .object({
        lotsAccepted: z.number().int(),
        lotsRejected: z.number().int(),
        ncrs: z.number().int(),
        scarsSent: z.number().int(),
        scarsDue: z.number().int().openapi({
          description: "SCARs that are answered, or whose due date has passed.",
        }),
        scarsAnsweredOnTime: z.number().int(),
        responseRate: rate,
        averageResponseDays: z.number().nullable(),
        score: z.number().nullable().openapi({
          description: "The scorecard's score, 0 to 100.",
        }),
      })
      .nullable()
      .openapi({
        description:
          "Inspection lots, NCRs and SCARs. Null without quality_issue:read or while the Quality app is off.",
      }),
    prices: z
      .object({
        currency: z.string().openapi({ description: "The company currency." }),
        billedLines: z.number().int(),
        varianceLines: z.number().int().openapi({
          description:
            "Billed lines whose price differs from the receipt price.",
        }),
        billedValue: z.string().openapi({
          description: "What the billed lines are worth at the receipt price.",
        }),
        variance: z.string().openapi({
          description: "Billed minus receipt price; above zero is paid more.",
        }),
        varianceRate: rate.openapi({ description: "variance / billedValue." }),
        unconverted: z.number().int().openapi({
          description:
            "Lines in another currency without a rate, left out of the sums.",
        }),
      })
      .nullable()
      .openapi({
        description:
          "Approved bills dated in the window. Null without supplier_bill:read, or without purchase_order:update or cost:read.",
      }),
  })
  .openapi("SupplierPerformance");

const route = createRoute({
  method: "get",
  operationId: "getSupplierPerformance",
  path: "/{workspaceId}/suppliers/{supplierId}/performance",
  tags: ["Purchasing"],
  summary: "Get a supplier's performance",
  description:
    "The supplier over its last 3, 6 or 12 months: deliveries on time and receipt rejects, the Quality scorecard's lots, NCRs, SCARs and score, and the price variance of its approved bills. A part the caller may not see is null. Needs supplier:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ supplier: ["read"] }),
    requirePurchasingApp(),
  ] as const,
  request: { params: paramsSchema, query: querySchema },
  responses: {
    200: jsonResponse("The supplier's performance", performanceSchema),
    400: errorResponse("An invalid filter"),
    403: errorResponse(
      "Missing supplier:read, or the Purchasing app is off (code APP_DISABLED)",
    ),
    404: errorResponse(SUPPLIER_NOT_FOUND),
  },
});

/** The first day of the month `months` before the one starting on `start`. */
export function monthsBefore(start: string, months: number): string {
  const [year = 1970, month = 1] = start.split("-").map(Number);
  const index = year * 12 + (month - 1) - months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

/** The last `months` months, this one included: [start, end). */
export function performanceWindow(today: string, months: number) {
  const { end } = periodWindow(today, "month");
  return { start: monthsBefore(end, months), end };
}

type BillRow = {
  currency: string;
  exchangeRate: string | null;
  lines: number;
  varianceLines: number;
  billedValue: string | null;
  variance: string | null;
};

/**
 * The variance of approved bills dated in the window, less what credits
 * from the supplier took back, in the company currency. Lines without a receipt price (nothing to compare) are left
 * out; a bill in another currency without a rate counts as unconverted.
 */
export function priceTotals(rows: readonly BillRow[], company: string) {
  const digits = currencyDigits(company);
  let billedValue = "0";
  let variance = "0";
  let billedLines = 0;
  let varianceLines = 0;
  let unconverted = 0;
  for (const row of rows) {
    const same = row.currency === company;
    const value = inCompanyCurrency(
      row.billedValue ?? "0",
      same,
      row.exchangeRate,
      digits,
    );
    const off = inCompanyCurrency(
      row.variance ?? "0",
      same,
      row.exchangeRate,
      digits,
    );
    if (value === null || off === null) {
      unconverted += row.lines;
      continue;
    }
    billedLines += row.lines;
    varianceLines += row.varianceLines;
    billedValue = addDecimal(billedValue, value);
    variance = addDecimal(variance, off);
  }
  const varianceRate =
    compareDecimal(billedValue, "0") > 0
      ? Math.round(Number(divideDecimal(variance, billedValue, 6)) * 10000) /
        10000
      : null;
  return {
    currency: company,
    billedLines,
    varianceLines,
    billedValue,
    variance,
    varianceRate,
    unconverted,
  };
}

async function billRows(input: {
  workspaceId: string;
  supplierId: string;
  hidden: readonly string[];
  start: string;
  end: string;
}): Promise<BillRow[]> {
  const hidden = input.hidden.length > 0 ? input.hidden : ["-"];
  const result = await db.execute(sql`
    select b.currency, b.exchange_rate::text as "exchangeRate",
      count(*) filter (where b.kind = 'bill')::int as "lines",
      count(*) filter (where b.kind = 'bill' and coalesce(l.price_variance, 0) <> 0)::int as "varianceLines",
      sum(case when b.kind = 'credit' then -l.quantity else l.quantity end * l.receipt_price)::text as "billedValue",
      sum(coalesce(l.price_variance, 0))::text as "variance"
    from supplier_bill_line l
    join supplier_bill b on b.id = l.bill_id
    left join purchase_order po on po.id = l.order_id
    where b.workspace_id = ${input.workspaceId}
      and b.supplier_id = ${input.supplierId}
      and b.status = 'approved'
      -- A credit for a lower price has a variance and no receipt price.
      and (l.receipt_price is not null or l.price_variance is not null)
      and b.bill_date >= ${input.start}::date and b.bill_date < ${input.end}::date
      and (po.project_id is null or po.project_id not in (${sql.join(
        hidden.map((id) => sql`${id}`),
        sql`, `,
      )}))
    group by b.id, b.currency, b.exchange_rate`);
  return (
    Array.isArray(result) ? result : (result as { rows: unknown[] }).rows
  ) as BillRow[];
}

async function supplierPerformance(
  c: Context,
  workspaceId: string,
  supplierId: string,
  months: number,
) {
  const [supplier] = await db
    .select({ id: supplierTable.id })
    .from(supplierTable)
    .where(
      and(
        eq(supplierTable.id, supplierId),
        eq(supplierTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!supplier) throw new HTTPException(404, { message: SUPPLIER_NOT_FOUND });

  const [readsOrders, readsQuality, qualityOn, readsBills, seesPrices] =
    await Promise.all([
      hasWorkspacePermission(c, { purchase_order: ["read"] }),
      hasWorkspacePermission(c, { quality_issue: ["read"] }),
      isQualityAppOn(workspaceId),
      hasWorkspacePermission(c, { supplier_bill: ["read"] }),
      maySeePrices(c),
    ]);
  const window = performanceWindow(await workspaceToday(workspaceId), months);
  const hidden = await requestHiddenProjectIds(c);
  const showsQuality = readsQuality && qualityOn;
  const showsPrices = readsBills && seesPrices;

  const [card, bills, company] = await Promise.all([
    readsOrders || showsQuality
      ? computeScorecard({ workspaceId, hidden, supplierId, ...window })
      : Promise.resolve([]),
    showsPrices
      ? billRows({ workspaceId, supplierId, hidden, ...window })
      : Promise.resolve(null),
    showsPrices ? companyCurrency(db, workspaceId) : Promise.resolve(""),
  ]);
  const row = card[0];
  return {
    months,
    ...window,
    delivery:
      readsOrders && row
        ? {
            receiptLines: row.receiptLines,
            dueLines: row.dueLines,
            onTimeLines: row.onTimeLines,
            onTimeRate: row.onTimeRate,
            inspectedQuantity: row.inspectedQuantity,
            rejectedQuantity: row.rejectedQuantity,
            rejectRate: row.rejectRate,
          }
        : null,
    quality:
      showsQuality && row
        ? {
            lotsAccepted: row.lotsAccepted,
            lotsRejected: row.lotsRejected,
            ncrs: row.ncrs,
            scarsSent: row.scarsSent,
            scarsDue: row.scarsDue,
            scarsAnsweredOnTime: row.scarsAnsweredOnTime,
            responseRate: row.responseRate,
            averageResponseDays: row.averageResponseDays,
            // The score mixes deliveries in: only with both parts in view.
            score: readsOrders ? row.score : null,
          }
        : null,
    prices: bills ? priceTotals(bills, company) : null,
  };
}

const supplierPerformanceRoutes = apiRouter<Variables>().openapi(
  route,
  async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const months = Number(c.req.valid("query").months ?? 12);
    return c.json(
      await supplierPerformance(
        c,
        workspaceId,
        supplierId,
        (MONTHS as readonly number[]).includes(months) ? months : 12,
      ),
      200,
    );
  },
);

export default supplierPerformanceRoutes;
