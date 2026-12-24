import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { aiOnForApp } from "../ai/apps";
import { assertProjectInScope, projectDataTier } from "../ai/context";
import { loadWorkspaceAiPolicy } from "../ai/workspace-settings";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import { daysBetween } from "../planning/dates";
import { orderReader } from "../purchase-order";
import { loadOrder } from "../purchase-order/core";
import { listOrders, orderDetail } from "../purchase-order/queries";
import { ORDER_NOT_FOUND } from "../purchase-order/types";
import { viewerOf } from "../rfq";
import { compareRfq } from "../rfq/read";
import { loadSupplier } from "../supplier/lookup";
import { supplierTrend } from "../supplier-quality/scorecard";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { aiSight, FACT_RULES, type Facts, label } from "./ask";
import { personName } from "./people";

// Help for buyers: quotes of a request compared in words, a message to a
// supplier about a late order, and a supplier's record for a review. Prices
// are only among the facts for people who see purchase prices.

export const COMPARE_INSTRUCTIONS = `You compare the suppliers' answers to one request for quotes for a buyer.
Rules:
${FACT_RULES}
- Write Markdown: one or two sentences on how the offers differ, then one short bullet per supplier with what speaks for and against it: price when given, lead time, lines not offered, an offer that has expired or an exchange rate that is missing.
- Prices in different currencies are only comparable by the amounts in the company's currency. When the facts hold no prices, compare without mentioning prices.
- The buyer chooses: do not name a winner.`;

export const LATE_INSTRUCTIONS = `You draft a message to a supplier about goods that are late. A person edits it before sending.
Rules:
${FACT_RULES}
- Greet the contact by name when there is one. Name the order and the late lines with what is still to come and when it was due. Ask for the new delivery date and whether part of it can come earlier. End with the sender's name and company.
- Polite and factual: no blame, no threats, no penalties, no prices.
- At most 130 words. Plain text without Markdown, a subject or placeholders.`;

export const REVIEW_INSTRUCTIONS = `You summarise a supplier's record for a supplier review meeting.
Rules:
${FACT_RULES}
- Write Markdown: two or three sentences on quality, punctuality and answers to corrective action requests and how they moved over the periods, then "Questions for the meeting" with two to four short bullets tied to a fact. Translate that heading into the answer language.
- A period without data says nothing about the supplier. Do not judge people and do not recommend ending or extending the relationship.`;

type Comparison = Awaited<ReturnType<typeof compareRfq>>;

/** How much more than the cheapest offer, in percent with one decimal. */
export const above = (amount: string, cheapest: string) =>
  Number(cheapest) > 0
    ? Math.round((Number(amount) / Number(cheapest) - 1) * 1000) / 10
    : null;

export function comparisonLines(comparison: Comparison): string[] {
  const { quotes, lines, currency } = comparison;
  const nameOf = new Map(
    quotes.map((quote) => [quote.id, quote.supplier.name]),
  );
  const answered = quotes.filter((quote) => quote.answered);
  return [
    ...quotes.map((quote) => {
      if (!quote.answered) {
        return `${quote.supplier.name}: ${quote.status === "declined" ? "declined to quote" : "has not answered yet"}`;
      }
      const offered = lines.filter((line) =>
        line.cells.some((cell) => cell.quoteId === quote.id),
      ).length;
      return [
        `${quote.supplier.name}: quoted ${offered} of ${lines.length} lines`,
        comparison.pricesHidden ? null : `in ${quote.currency}`,
        quote.validUntil ? `valid until ${quote.validUntil}` : null,
        quote.expired ? "expired" : null,
        quote.rateMissing && !comparison.pricesHidden
          ? `no exchange rate to ${currency} yet, so its prices can't be compared`
          : null,
        quote.shippingCost && Number(quote.shippingCost) > 0
          ? `shipping ${quote.shippingCost} ${quote.currency}, not in the amounts below`
          : null,
      ]
        .filter(Boolean)
        .join(", ");
    }),
    ...(answered.length < 2
      ? [
          "Fewer than two suppliers have answered, so there is little to compare.",
        ]
      : []),
    ...lines.slice(0, 40).flatMap((line) => {
      const quantities = [
        ...new Set(line.cells.map((cell) => cell.quantity)),
      ].sort((a, b) => Number(a) - Number(b));
      return [
        `Line: ${[line.item?.number, line.description].filter(Boolean).join(", ")}`,
        ...line.noBidQuoteIds.map(
          (id) => `- ${nameOf.get(id)}: does not offer it`,
        ),
        ...quantities.flatMap((quantity) => {
          const cells = line.cells
            .filter((cell) => cell.quantity === quantity)
            .sort((a, b) => Number(a.comparable) - Number(b.comparable));
          const cheapest = cells.find((cell) => cell.best)?.comparable ?? null;
          return cells.map((cell) => {
            const more =
              cheapest && cell.comparable && !cell.best
                ? above(cell.comparable, cheapest)
                : null;
            return `- ${nameOf.get(cell.quoteId)}, for ${quantity} ${line.unitCode ?? ""}: ${[
              cell.comparable ? `${cell.comparable} ${currency}` : null,
              cell.best ? "lowest amount" : null,
              more ? `${more}% more than the lowest` : null,
              cell.leadTimeDays === null
                ? "no lead time given"
                : `lead time ${cell.leadTimeDays} days`,
              cell.selected ? "chosen by the buyer" : null,
            ]
              .filter(Boolean)
              .join(", ")}`;
          });
        }),
      ];
    }),
    ...(lines.length > 40 ? [`and ${lines.length - 40} more lines`] : []),
  ];
}

export async function comparisonFacts(c: Context, rfqId: string) {
  const comparison = await compareRfq(
    c.get("workspaceId"),
    rfqId,
    await viewerOf(c),
  );
  if (!comparison.quotes.some((quote) => quote.answered)) {
    throw new HTTPException(409, { message: "No supplier has answered yet" });
  }
  return { lines: comparisonLines(comparison) } satisfies Facts;
}

type Order = Awaited<ReturnType<typeof orderDetail>>;

export const lateLines = (order: Pick<Order, "lines">) =>
  order.lines.filter((line) => line.late);

export function lateOrderLines(order: Order, today: string): string[] {
  return [
    `Purchase order: ${order.number}`,
    ...label("The supplier's own order number", order.supplierReference),
    ...label("Ordered on", order.orderDate),
    `Supplier: ${order.supplier.name}`,
    ...label("Contact", order.contact?.name),
    "Late lines:",
    ...lateLines(order)
      .slice(0, 30)
      .map((line) =>
        [
          `- ${[line.item?.number, line.description].filter(Boolean).join(", ")}`,
          ...(line.supplierPartNumber
            ? [`supplier's part number ${line.supplierPartNumber}`]
            : []),
          `still to come ${line.outstandingQuantity} ${line.unitCode ?? line.item?.unitCode ?? ""}`.trim(),
          ...(line.dueDate
            ? [
                `due ${line.dueDate}, ${daysBetween(line.dueDate, today)} days late`,
              ]
            : []),
        ].join("; "),
      ),
    `Today: ${today}`,
  ];
}

export async function lateOrderFacts(c: Context, orderId: string) {
  const [reader, can] = await Promise.all([
    orderReader(c),
    workspacePermissionChecker(c),
  ]);
  const { projectId } = await loadOrder(db, reader.workspaceId, orderId);
  const { scope } = await aiSight(c, projectId);
  if (projectId) {
    if (reader.hiddenProjectIds.includes(projectId)) {
      throw new HTTPException(404, { message: ORDER_NOT_FOUND });
    }
    assertProjectInScope(scope, projectId);
  }
  const [order, today, company, sender] = await Promise.all([
    orderDetail({ ...reader, prices: false, can }, orderId),
    workspaceToday(reader.workspaceId),
    loadCompanyProfile(db, reader.workspaceId),
    personName(scope.userId),
  ]);
  if (lateLines(order).length === 0) {
    throw new HTTPException(409, { message: "Nothing of this order is late" });
  }
  const facts: Facts = {
    lines: [
      ...lateOrderLines(order, today),
      ...label("Sender", sender),
      ...label("Our company", company.displayName),
    ],
  };
  return {
    facts,
    projectIds: projectId ? [projectId] : [],
    dataTier: projectId
      ? projectDataTier(scope, projectId)
      : ("private" as const),
  };
}

type Trend = Awaited<ReturnType<typeof supplierTrend>>;

const percent = (rate: number | null) =>
  rate === null ? null : `${Math.round(rate * 1000) / 10}%`;

export function trendLines(trend: Trend): string[] {
  return trend.periods.flatMap(({ start, end, row }) => {
    const name = `From ${start} to before ${end}`;
    const nothing =
      !row ||
      (row.receiptLines === 0 &&
        row.ncrs === 0 &&
        row.scarsSent === 0 &&
        row.lotsAccepted + row.lotsRejected === 0);
    if (nothing) return [`${name}: no data`];
    return [
      `${name}: ${[
        row.score === null ? null : `score ${row.score} of 100`,
        `${row.receiptLines} lines received`,
        row.dueLines > 0
          ? `${row.onTimeLines} of ${row.dueLines} on time (${percent(row.onTimeRate)})`
          : null,
        row.inspectedQuantity > 0
          ? `${row.rejectedQuantity} of ${row.inspectedQuantity} inspected pieces rejected (${percent(row.rejectRate)})`
          : null,
        row.lotsAccepted + row.lotsRejected > 0
          ? `inspection lots: ${row.lotsAccepted} accepted, ${row.lotsRejected} rejected`
          : null,
        row.ncrs > 0 ? `${row.ncrs} quality issues` : null,
        row.scarsDue > 0
          ? `${row.scarsAnsweredOnTime} of ${row.scarsDue} corrective action requests answered in time`
          : null,
        row.scarsSent > row.scarsDue
          ? `${row.scarsSent - row.scarsDue} corrective action requests not answered yet, their date has not passed`
          : null,
        row.averageResponseDays === null
          ? null
          : `${row.averageResponseDays} days to answer on average`,
      ]
        .filter(Boolean)
        .join("; ")}`,
    ];
  });
}

const MAX_LATE_ORDERS = 10;

export async function supplierFacts(c: Context, supplierId: string) {
  const [reader, can, { hiddenProjectIds }] = await Promise.all([
    orderReader(c),
    workspacePermissionChecker(c),
    aiSight(c),
  ]);
  const { workspaceId } = reader;
  const supplier = await loadSupplier(db, workspaceId, supplierId);
  const forAi = { workspaceId, hiddenProjectIds, prices: false };
  const seesOrders = can({ purchase_order: ["read"] });
  const seesQuality =
    can({ quality_issue: ["read"] }) &&
    (await isWorkspaceAppEnabled(workspaceId, "quality")) &&
    aiOnForApp(await loadWorkspaceAiPolicy(workspaceId), "quality");
  const today = await workspaceToday(workspaceId);
  const page = { sort: "due" as const, desc: false, offset: 0 };
  const [open, late, trend] = await Promise.all([
    seesOrders
      ? listOrders(
          forAi,
          { status: ["open"], supplierId },
          { ...page, limit: 1 },
        )
      : null,
    seesOrders
      ? listOrders(
          forAi,
          { status: ["late"], supplierId },
          { ...page, limit: MAX_LATE_ORDERS },
        )
      : null,
    seesQuality
      ? supplierTrend({
          workspaceId,
          hidden: hiddenProjectIds,
          supplierId,
          period: "quarter",
        })
      : null,
  ]);
  if (!open && !trend) {
    throw new HTTPException(403, {
      message: "You can't read this supplier's orders or quality record",
    });
  }
  const facts: Facts = {
    lines: [
      `Supplier: ${supplier.number}, ${supplier.name}`,
      `Status: ${supplier.status}`,
      supplier.approvedAt
        ? `Approved on ${supplier.approvedAt.toISOString().slice(0, 10)}`
        : "Not approved",
      ...label(
        "Agreed lead time",
        supplier.leadTimeDays === null ? null : `${supplier.leadTimeDays} days`,
      ),
      ...(open && late
        ? [
            `Open orders: ${open.total}, late now: ${late.total}`,
            ...late.orders.flatMap((order) =>
              order.dueDate
                ? [
                    `- ${order.number}: due ${order.dueDate}, ${daysBetween(order.dueDate, today)} days late, ${order.completeLineCount} of ${order.lineCount} lines received`,
                  ]
                : [],
            ),
          ]
        : []),
      ...(trend
        ? ["Record per quarter, oldest first:", ...trendLines(trend)]
        : []),
      `Today: ${today}`,
    ],
  };
  return facts;
}
