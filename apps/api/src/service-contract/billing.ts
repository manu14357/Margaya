import { roundDecimal } from "@margaya/apps";
import { and, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { memberStatements, satisfies } from "../ai-agent/rights";
import db from "../database";
import {
  salesInvoiceLineTable,
  salesInvoiceTable,
  serviceContractBillTable,
  serviceContractTable,
  workspaceAppTable,
} from "../database/schema";
import { draftBillingInvoice } from "../finance/billing-draft";
import type { Executor } from "../inventory/catalog";
import { userLocale } from "../pdf/service";
import { pdfTranslator } from "../pdf/text";
import { SALES_APP_KEY } from "../sales/types";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { recordEvent } from "../service/platform";
import {
  SERVICE_APP_KEY,
  SERVICE_CONTRACT_RECORD_TYPE,
} from "../service/types";
import { shiftDate } from "../utils/calendar-date";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { billingDay, feePeriod } from "./billing-math";
import { announceContract } from "./contracts";
import { type ContractRow, lockContract } from "./service";

// A contract's recurring fee: each period becomes a draft invoice through
// the shared billing helper, dated the day it is drafted, and the next
// billing day moves on by one period. "Invoice now" drafts the next period
// at once; the hourly watch drafts every period whose day has come, on one
// instance at a time. A draft is a proposal a person checks and sends.
// History and events say a period was invoiced, never for how much.

const LEASE = "contract-billing";
const LEASE_MS = 10 * 60 * 1000;
/** Periods one pass catches up per contract; the next pass goes on. */
const CATCH_UP = 12;
const CONTRACTS = 500;

/** Drafts the invoice of the contract's next period and moves it on. */
async function billNextPeriod(
  context: PostingContext,
  contract: ContractRow,
  input: { userId: string | null; locale: string; today: string },
): Promise<{ invoiceId: string; number: string }> {
  const { tx } = context;
  if (contract.status === "cancelled") {
    throw new HTTPException(409, { message: "The contract is cancelled" });
  }
  if (
    contract.feeAmount === null ||
    contract.feeFrequency === null ||
    contract.nextBillingOn === null
  ) {
    throw new HTTPException(422, { message: "The contract has no fee" });
  }
  if (contract.endsOn !== null && contract.nextBillingOn > contract.endsOn) {
    throw new HTTPException(422, {
      message: "Every period of the contract is invoiced: renew it first",
    });
  }
  const billed = await contractBills(tx, contract.id);
  const period = feePeriod(
    contract.nextBillingOn,
    contract.feeFrequency,
    billingDay(contract.nextBillingOn, {
      startsOn: contract.startsOn,
      billed: billed.map(({ periodStart }) => periodStart),
    }),
  );
  const t = pdfTranslator(input.locale);
  const invoice = await draftBillingInvoice(context, {
    workspaceId: contract.workspaceId,
    userId: input.userId,
    customerId: contract.customerId,
    invoiceDate: input.today,
    lines: [
      {
        description: t("service:contracts.fee.line", {
          number: contract.number,
          name: contract.name,
          from: period.periodStart,
          to: period.periodEnd,
        }),
        quantity: "1",
        unitPrice: roundDecimal(contract.feeAmount),
      },
    ],
  });
  await tx.insert(serviceContractBillTable).values({
    workspaceId: contract.workspaceId,
    contractId: contract.id,
    invoiceId: invoice.id,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    createdBy: input.userId,
  });
  const nextBillingOn = shiftDate(period.periodEnd, 1);
  await tx
    .update(serviceContractTable)
    .set({ nextBillingOn })
    .where(eq(serviceContractTable.id, contract.id));
  await recordEvent(tx, {
    workspaceId: contract.workspaceId,
    recordType: SERVICE_CONTRACT_RECORD_TYPE,
    recordId: contract.id,
    action: "fee_invoiced",
    actorId: input.userId,
    changes: {
      invoice: invoice.number,
      from: period.periodStart,
      to: period.periodEnd,
    },
  });
  await announceContract(
    context,
    { ...contract, nextBillingOn },
    null,
    input.userId,
  );
  return { invoiceId: invoice.id, number: invoice.number };
}

/** "Invoice now": the next period, whatever its day. */
export async function invoiceContractNow(call: {
  workspaceId: string;
  userId: string;
  contractId: string;
  locale: string;
  idempotencyKey?: string | null;
}): Promise<{ invoiceId: string; number: string }> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: "service.contract_invoice",
      recordType: SERVICE_CONTRACT_RECORD_TYPE,
      recordId: call.contractId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) => lockContract(tx, call.workspaceId, call.contractId),
      notFoundMessage: "Service contract not found",
    },
    async (contract, context) =>
      billNextPeriod(context, contract, {
        userId: call.userId,
        locale: call.locale,
        today: await workspaceToday(call.workspaceId, context.tx),
      }),
  );
  return result;
}

/** What each contract's invoices came to before tax, voided ones left out. */
export async function invoicedToDate(
  executor: Executor,
  contractIds: readonly string[],
): Promise<Map<string, string>> {
  if (contractIds.length === 0) return new Map();
  const line = salesInvoiceLineTable;
  const rows = await executor
    .select({
      contractId: serviceContractBillTable.contractId,
      amount: sql<string>`coalesce(sum(${line.quantity} * ${line.unitPrice} * (1 - ${line.discountPercent} / 100)), 0)::text`,
    })
    .from(serviceContractBillTable)
    .innerJoin(
      salesInvoiceTable,
      and(
        eq(salesInvoiceTable.id, serviceContractBillTable.invoiceId),
        ne(salesInvoiceTable.status, "voided"),
      ),
    )
    .innerJoin(line, eq(line.invoiceId, salesInvoiceTable.id))
    .where(inArray(serviceContractBillTable.contractId, [...contractIds]))
    .groupBy(serviceContractBillTable.contractId);
  return new Map(
    rows.map((row) => [row.contractId, roundDecimal(row.amount, 2)]),
  );
}

/** The contract's invoiced periods, newest first. */
export function contractBills(executor: Executor, contractId: string) {
  return executor
    .select({
      invoiceId: salesInvoiceTable.id,
      number: salesInvoiceTable.number,
      status: salesInvoiceTable.status,
      periodStart: serviceContractBillTable.periodStart,
      periodEnd: serviceContractBillTable.periodEnd,
    })
    .from(serviceContractBillTable)
    .innerJoin(
      salesInvoiceTable,
      eq(salesInvoiceTable.id, serviceContractBillTable.invoiceId),
    )
    .where(eq(serviceContractBillTable.contractId, contractId))
    .orderBy(
      desc(serviceContractBillTable.periodStart),
      desc(serviceContractBillTable.createdAt),
    )
    .limit(24);
}

export type ContractBillingOutcome = { degraded: boolean; invoices: number };

/** Contracts whose billing day has come, where Service and Sales are on. */
async function dueContracts(utcToday: string) {
  const app = (key: string) =>
    sql`exists (select 1 from ${workspaceAppTable} where ${workspaceAppTable.workspaceId} = ${serviceContractTable.workspaceId} and ${workspaceAppTable.appKey} = ${key} and ${workspaceAppTable.enabled} = true)`;
  return db
    .select({
      id: serviceContractTable.id,
      workspaceId: serviceContractTable.workspaceId,
    })
    .from(serviceContractTable)
    .where(
      and(
        eq(serviceContractTable.status, "active"),
        isNotNull(serviceContractTable.nextBillingOn),
        // No time zone is more than a day ahead of UTC.
        sql`${serviceContractTable.nextBillingOn} <= ${shiftDate(utcToday, 1)}::date`,
        sql`(${serviceContractTable.endsOn} is null or ${serviceContractTable.nextBillingOn} <= ${serviceContractTable.endsOn})`,
        app(SERVICE_APP_KEY),
        app(SALES_APP_KEY),
      ),
    )
    .orderBy(serviceContractTable.nextBillingOn)
    .limit(CONTRACTS);
}

/**
 * Whose name a due draft carries: the person who last changed the contract
 * (else its maker), while they are a member who may make invoices. Otherwise
 * nobody's, so no invoice names a person who could not have made it.
 */
async function draftAuthor(contract: ContractRow): Promise<string | null> {
  const userId = contract.updatedBy ?? contract.createdBy;
  if (!userId) return null;
  const rights = await memberStatements(contract.workspaceId, userId);
  return rights && satisfies(rights, { sales_invoice: ["create"] })
    ? userId
    : null;
}

/** Bills one contract's due periods. */
async function billDue(workspaceId: string, contractId: string) {
  let invoices = 0;
  for (let round = 0; round < CATCH_UP; round += 1) {
    const { result } = await withSafePosting(
      {
        workspaceId,
        userId: null,
        scope: "service.contract_billing",
        recordType: SERVICE_CONTRACT_RECORD_TYPE,
        recordId: contractId,
        lock: (tx) => lockContract(tx, workspaceId, contractId),
        notFoundMessage: "Service contract not found",
      },
      async (contract, context) => {
        const today = await workspaceToday(workspaceId, context.tx);
        if (
          contract.status !== "active" ||
          contract.nextBillingOn === null ||
          contract.nextBillingOn > today ||
          (contract.endsOn !== null && contract.nextBillingOn > contract.endsOn)
        ) {
          return false;
        }
        await billNextPeriod(context, contract, {
          userId: await draftAuthor(contract),
          locale: await userLocale(contract.updatedBy ?? contract.createdBy),
          today,
        });
        return true;
      },
    );
    if (!result) break;
    invoices += 1;
  }
  return invoices;
}

async function bill(now: Date): Promise<ContractBillingOutcome> {
  let invoices = 0;
  let degraded = false;
  const due = await dueContracts(now.toISOString().slice(0, 10)).catch(
    (error: unknown) => {
      console.error("service: the contract billing pass failed", error);
      degraded = true;
      return [];
    },
  );
  for (const contract of due) {
    try {
      invoices += await billDue(contract.workspaceId, contract.id);
    } catch (error) {
      // A customer that can't be billed now, or no exchange rate: it waits.
      degraded = true;
      console.error(
        "service: a contract's fee could not be invoiced",
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { degraded, invoices };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runContractBilling(now: Date = new Date()) {
  return withJobLease(
    LEASE,
    () => bill(now),
    () => ({ degraded: false, invoices: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
