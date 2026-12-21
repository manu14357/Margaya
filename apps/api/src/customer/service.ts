import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  customerContactTable,
  customerItemTable,
  customerSiteTable,
  customerTable,
  type PostalAddress,
  priceListItemTable,
  priceListTable,
} from "../database/schema";
import { applyPricingRules, type ListedPrice } from "../finance/pricing";
import type { Executor } from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting";
import { CUSTOMER_RECORD_TYPE } from "./types";

// Customers and their prices as the rest of the API uses them.

export type CustomerRow = typeof customerTable.$inferSelect;

export const CUSTOMER_NOT_FOUND = "Customer not found";

/** 404 for a customer of another workspace. */
export async function loadCustomer(
  executor: Executor,
  workspaceId: string,
  customerId: string,
): Promise<CustomerRow> {
  const [row] = await executor
    .select()
    .from(customerTable)
    .where(
      and(
        eq(customerTable.id, customerId),
        eq(customerTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: CUSTOMER_NOT_FOUND });
  return row;
}

/**
 * Why a new document can't go to this customer: inactive blocks, on hold
 * blocks confirming and shipping and warns on drafts.
 */
export function customerProblems(
  customer: CustomerRow,
  step: "draft" | "commit",
): PostingProblem[] {
  const base = {
    values: { customer: customer.name },
    target: { type: CUSTOMER_RECORD_TYPE, id: customer.id },
  };
  if (customer.status === "inactive") {
    return [
      {
        code: "customer_inactive",
        severity: "block",
        message: `${customer.name} is not in use. Turn the customer back on first.`,
        ...base,
      },
    ];
  }
  if (customer.status === "on_hold") {
    return [
      {
        code: "customer_on_hold",
        severity: step === "commit" ? "block" : "warn",
        message:
          step === "commit"
            ? `${customer.name} is on hold. Take the customer off hold first.`
            : `${customer.name} is on hold. You can prepare this, but not confirm or ship it.`,
        ...base,
      },
    ];
  }
  return [];
}

/** The contact and addresses named on a document belong to the customer (400). */
export async function assertCustomerParts(
  executor: Executor,
  customer: CustomerRow,
  parts: {
    contactId?: string | null;
    shipToId?: string | null;
    billToId?: string | null;
  },
): Promise<void> {
  if (parts.contactId) {
    const [contact] = await executor
      .select({ id: customerContactTable.id })
      .from(customerContactTable)
      .where(
        and(
          eq(customerContactTable.id, parts.contactId),
          eq(customerContactTable.customerId, customer.id),
        ),
      )
      .limit(1);
    if (!contact) {
      throw new HTTPException(400, {
        message: "The contact does not belong to this customer",
      });
    }
  }
  const siteIds = [
    ...new Set([parts.shipToId, parts.billToId].filter((id) => id != null)),
  ];
  if (siteIds.length === 0) return;
  const sites = await executor
    .select({ id: customerSiteTable.id })
    .from(customerSiteTable)
    .where(
      and(
        inArray(customerSiteTable.id, siteIds),
        eq(customerSiteTable.customerId, customer.id),
      ),
    );
  if (sites.length !== siteIds.length) {
    throw new HTTPException(400, {
      message: "The address does not belong to this customer",
    });
  }
}

/** The addresses to copy onto a document when it is fixed. */
export async function postalAddresses(
  executor: Executor,
  workspaceId: string,
  siteIds: readonly (string | null)[],
): Promise<Map<string, PostalAddress>> {
  const ids = [...new Set(siteIds.filter((id) => id !== null))];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({
      id: customerSiteTable.id,
      name: customerSiteTable.name,
      line1: customerSiteTable.line1,
      line2: customerSiteTable.line2,
      city: customerSiteTable.city,
      region: customerSiteTable.region,
      postalCode: customerSiteTable.postalCode,
      country: customerSiteTable.country,
    })
    .from(customerSiteTable)
    .where(
      and(
        eq(customerSiteTable.workspaceId, workspaceId),
        inArray(customerSiteTable.id, ids),
      ),
    );
  return new Map(rows.map(({ id, ...address }) => [id, address]));
}

/**
 * The price of each line: the customer's own list, else the list of its type,
 * else the default list in that currency (the items' own sale prices). The
 * highest break the quantity reaches. A list that doesn't name the item, or
 * names it only from a larger quantity, passes the line on to the next list.
 * Null when nobody priced it; a price in another currency is never converted.
 */
export async function pricesFor(
  executor: Executor,
  input: {
    workspaceId: string;
    customer: CustomerRow;
    currency: string;
    /** YYYY-MM-DD, the workspace's day. */
    onDate: string;
    lines: readonly { key: string; itemId: string; quantity: string }[];
  },
): Promise<Map<string, ListedPrice | null>> {
  const prices = new Map<string, ListedPrice | null>();
  if (input.lines.length === 0) return prices;
  const { customer } = input;
  const own = customer.priceListId;
  const type = customer.type?.trim().toLowerCase() || null;
  const lists = await executor
    .select({
      id: priceListTable.id,
      name: priceListTable.name,
      rank: sql<number>`case ${
        own ? sql`when ${priceListTable.id} = ${own} then 0` : sql``
      } when ${priceListTable.isDefault} then 2 else 1 end`.mapWith(Number),
    })
    .from(priceListTable)
    .where(
      and(
        eq(priceListTable.workspaceId, input.workspaceId),
        eq(priceListTable.currency, input.currency),
        eq(priceListTable.active, true),
        or(
          isNull(priceListTable.validFrom),
          sql`${priceListTable.validFrom} <= ${input.onDate}`,
        ),
        or(
          isNull(priceListTable.validTo),
          sql`${priceListTable.validTo} >= ${input.onDate}`,
        ),
        or(
          own ? eq(priceListTable.id, own) : undefined,
          type
            ? sql`lower(btrim(${priceListTable.customerType})) = ${type}`
            : undefined,
          eq(priceListTable.isDefault, true),
        ),
      ),
    )
    // Two lists for one type: the one that started last wins.
    .orderBy(
      sql`3`,
      sql`${priceListTable.validFrom} desc nulls last`,
      sql`lower(${priceListTable.name})`,
      priceListTable.id,
    );
  const breaks =
    lists.length === 0
      ? []
      : await executor
          .select({
            priceListId: priceListItemTable.priceListId,
            itemId: priceListItemTable.itemId,
            minQuantity: priceListItemTable.minQuantity,
            unitPrice: priceListItemTable.unitPrice,
          })
          .from(priceListItemTable)
          .where(
            and(
              inArray(
                priceListItemTable.priceListId,
                lists.map((list) => list.id),
              ),
              inArray(priceListItemTable.itemId, [
                ...new Set(input.lines.map((line) => line.itemId)),
              ]),
            ),
          );
  const byListItem = new Map<string, typeof breaks>();
  for (const row of breaks) {
    const key = `${row.priceListId} ${row.itemId}`;
    const rows = byListItem.get(key);
    if (rows) rows.push(row);
    else byListItem.set(key, [row]);
  }
  for (const line of input.lines) {
    prices.set(line.key, null);
    for (const list of lists) {
      const best = bestBreak(
        byListItem.get(`${list.id} ${line.itemId}`) ?? [],
        line.quantity,
      );
      if (!best) continue;
      prices.set(line.key, {
        unitPrice: roundDecimal(best.unitPrice),
        source: list.name,
      });
      break;
    }
  }
  // Pricing rules set or discount the list's price, on this one path.
  return applyPricingRules(executor, input, prices);
}

/** The highest break `quantity` reaches, or null below the smallest. */
export function bestBreak<T extends { minQuantity: string }>(
  breaks: readonly T[],
  quantity: string,
): T | null {
  let best: T | null = null;
  for (const row of breaks) {
    if (compareDecimal(row.minQuantity, quantity) > 0) continue;
    if (!best || compareDecimal(row.minQuantity, best.minQuantity) > 0) {
      best = row;
    }
  }
  return best;
}

/** The customer's own part number and name per item. */
export async function customerPartNumbers(
  executor: Executor,
  customerId: string,
  itemIds: readonly string[],
): Promise<Map<string, { partNumber: string; description: string | null }>> {
  if (itemIds.length === 0) return new Map();
  const rows = await executor
    .select({
      itemId: customerItemTable.itemId,
      partNumber: customerItemTable.partNumber,
      description: customerItemTable.description,
    })
    .from(customerItemTable)
    .where(
      and(
        eq(customerItemTable.customerId, customerId),
        inArray(customerItemTable.itemId, [...new Set(itemIds)]),
      ),
    );
  return new Map(
    rows.map(({ itemId, partNumber, description }) => [
      itemId,
      { partNumber, description },
    ]),
  );
}
