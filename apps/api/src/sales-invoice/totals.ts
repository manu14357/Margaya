import { type SQL, sql } from "drizzle-orm";
import { salesInvoiceLineTable, salesInvoiceTable } from "../database/schema";
import { currencyDigits } from "../purchase-order/money";

// An invoice's total in SQL, for sorting, sums and what a customer owes. It
// rounds where sales/money.ts rounds, step by step, so the two always agree;
// the integration test compares them.

const OTHER_DIGITS = Intl.supportedValuesOf("currency")
  .map((currency) => ({ currency, digits: currencyDigits(currency) }))
  .filter(({ digits }) => digits !== 2);

const digits = sql`(case ${salesInvoiceTable.currency} ${sql.join(
  OTHER_DIGITS.map((row) =>
    sql.raw(`when '${row.currency}' then ${row.digits}`),
  ),
  sql` `,
)} else 2 end)::int`;

/** One line's amount; needs the line and its invoice in scope. */
export const lineAmountSql: SQL<string> = sql`round(round(round(round(${salesInvoiceLineTable.quantity} * ${salesInvoiceLineTable.unitPrice}, 6) * (100 - ${salesInvoiceLineTable.discountPercent}), 6) * 0.01, 6), ${digits})`;

const subtotal = sql`(select coalesce(sum(${lineAmountSql}), 0) from ${salesInvoiceLineTable} where ${salesInvoiceLineTable.invoiceId} = ${salesInvoiceTable.id})`;

// Tax is rounded once per group, as salesTaxBreakdown groups: lines
// with a kept rate by code and rate, the rest at the invoice's own percent.
const rate = sql`coalesce(${salesInvoiceLineTable.taxRate}, ${salesInvoiceTable.taxPercent})`;
const tax = sql`(select coalesce(sum(round(round(round(g.base * g.rate, 6) * 0.01, 6), ${digits})), 0) from (select ${rate} as rate, sum(${lineAmountSql}) as base from ${salesInvoiceLineTable} where ${salesInvoiceLineTable.invoiceId} = ${salesInvoiceTable.id} group by (${salesInvoiceLineTable.taxRate} is null), (case when ${salesInvoiceLineTable.taxRate} is null then null else ${salesInvoiceLineTable.taxCodeId} end), ${rate}) g)`;

/** Subtotal and tax of an invoice; needs sales_invoice in scope. */
export const invoiceTotalSql: SQL<string> = sql<string>`(${subtotal} + ${tax})`;
