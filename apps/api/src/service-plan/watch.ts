import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  serviceContractTable,
  workspaceAppTable,
} from "../database/schema";
import { notifySystem } from "../notification/system";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { SERVICE_APP_KEY } from "../service/types";
import { shiftDate } from "../utils/calendar-date";
import { memberIdsWith } from "../utils/member-ids-with";
import { workspaceToday } from "../utils/timezone";
import { plansToCheck, runPlan } from "./service";

// The Service app's hourly watch, on one instance at a time: plans that are
// due make their jobs, and contracts that end soon tell people once per end
// day (the maker and everyone with service_contract:update). Notices name
// the contract and the customer, never its rate.

export const CONTRACT_RENEWAL_TYPE = "service_contract_renewal";
const LEASE = "service-watch";
const LEASE_MS = 10 * 60 * 1000;
const CONTRACTS = 500;

export type ServiceWatchOutcome = {
  degraded: boolean;
  jobs: number;
  reminded: number;
};

async function serviceOn(workspaceId: string) {
  const [row] = await db
    .select({ enabled: workspaceAppTable.enabled })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.workspaceId, workspaceId),
        eq(workspaceAppTable.appKey, SERVICE_APP_KEY),
      ),
    )
    .limit(1);
  return row?.enabled === true;
}

async function makeDueJobs(now: Date) {
  let jobs = 0;
  let degraded = false;
  const today = now.toISOString().slice(0, 10);
  const on = new Map<string, boolean>();
  for (const plan of await plansToCheck(today)) {
    try {
      if (!on.has(plan.workspaceId)) {
        on.set(plan.workspaceId, await serviceOn(plan.workspaceId));
      }
      if (!on.get(plan.workspaceId)) continue;
      const run = await runPlan({
        workspaceId: plan.workspaceId,
        planId: plan.id,
        userId: null,
        force: false,
      });
      if (run.made) jobs += 1;
    } catch (error) {
      // A plan whose project or customer can't take a job now waits.
      degraded = true;
      console.error(
        "service: a plan could not make its job",
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { jobs, degraded };
}

type Ending = {
  id: string;
  number: string;
  endsOn: string;
  createdBy: string | null;
  customerName: string;
};

/** Contracts of one workspace that end within their notice, once each. */
export async function remindRenewalsOf(
  workspaceId: string,
  today: string,
): Promise<number> {
  const candidates = await db
    .select({
      id: serviceContractTable.id,
      endsOn: serviceContractTable.endsOn,
    })
    .from(serviceContractTable)
    .where(
      and(
        eq(serviceContractTable.workspaceId, workspaceId),
        eq(serviceContractTable.status, "active"),
        isNotNull(serviceContractTable.endsOn),
        sql`${serviceContractTable.endsOn} >= ${today}::date`,
        sql`${serviceContractTable.endsOn} - ${serviceContractTable.renewalNoticeDays} <= ${today}::date`,
        or(
          isNull(serviceContractTable.renewalNoticedFor),
          ne(
            serviceContractTable.renewalNoticedFor,
            serviceContractTable.endsOn,
          ),
        ),
      ),
    )
    .limit(CONTRACTS);
  const ending: Ending[] = [];
  for (const candidate of candidates) {
    if (!candidate.endsOn) continue;
    // The guard makes it once, also when two runs meet.
    const [row] = await db
      .update(serviceContractTable)
      .set({ renewalNoticedFor: candidate.endsOn })
      .where(
        and(
          eq(serviceContractTable.id, candidate.id),
          eq(serviceContractTable.endsOn, candidate.endsOn),
          or(
            isNull(serviceContractTable.renewalNoticedFor),
            ne(serviceContractTable.renewalNoticedFor, candidate.endsOn),
          ),
        ),
      )
      .returning({
        id: serviceContractTable.id,
        number: serviceContractTable.number,
        createdBy: serviceContractTable.createdBy,
        customerId: serviceContractTable.customerId,
      });
    if (!row) continue;
    const [customer] = await db
      .select({ name: customerTable.name })
      .from(customerTable)
      .where(eq(customerTable.id, row.customerId));
    ending.push({
      ...row,
      endsOn: candidate.endsOn,
      customerName: customer?.name ?? "",
    });
  }
  if (ending.length === 0) return 0;
  const [updaters, readers] = await Promise.all([
    memberIdsWith(workspaceId, { service_contract: ["update"] }),
    memberIdsWith(workspaceId, { service_contract: ["read"] }),
  ]);
  for (const contract of ending) {
    const audience = new Set(updaters);
    if (contract.createdBy && readers.includes(contract.createdBy)) {
      audience.add(contract.createdBy);
    }
    for (const userId of audience) {
      try {
        await notifySystem({
          userId,
          type: CONTRACT_RENEWAL_TYPE,
          // English fallbacks for email and digests; the web renders the type.
          title: `${contract.number} ends on ${contract.endsOn}`,
          content: `The service contract with ${contract.customerName || "the customer"} ends soon. Renew it or let it end.`,
          eventData: {
            workspaceId,
            serviceContractId: contract.id,
            contractNumber: contract.number,
            customerName: contract.customerName,
            endsOn: contract.endsOn,
          },
          resourceId: workspaceId,
          resourceType: "workspace",
          actorId: null,
        });
      } catch (error) {
        console.error("service: failed to send a renewal notice", error);
      }
    }
  }
  return ending.length;
}

async function remindRenewals(now: Date) {
  let reminded = 0;
  let degraded = false;
  const utcToday = now.toISOString().slice(0, 10);
  const workspaces = await db
    .selectDistinct({ id: serviceContractTable.workspaceId })
    .from(serviceContractTable)
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, serviceContractTable.workspaceId),
        eq(workspaceAppTable.appKey, SERVICE_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .where(
      and(
        eq(serviceContractTable.status, "active"),
        isNotNull(serviceContractTable.endsOn),
        // No time zone is more than a day ahead of UTC.
        sql`${serviceContractTable.endsOn} - ${serviceContractTable.renewalNoticeDays} <= ${shiftDate(utcToday, 1)}::date`,
        or(
          isNull(serviceContractTable.renewalNoticedFor),
          ne(
            serviceContractTable.renewalNoticedFor,
            serviceContractTable.endsOn,
          ),
        ),
      ),
    )
    .limit(500);
  for (const { id } of workspaces) {
    try {
      reminded += await remindRenewalsOf(id, await workspaceToday(id));
    } catch (error) {
      degraded = true;
      console.error("service: failed to remind of renewals", error);
    }
  }
  return { reminded, degraded };
}

async function watch(now: Date): Promise<ServiceWatchOutcome> {
  const plans = await makeDueJobs(now).catch((error: unknown) => {
    console.error("service: the plan pass failed", error);
    return { jobs: 0, degraded: true };
  });
  const renewals = await remindRenewals(now).catch((error: unknown) => {
    console.error("service: the renewal pass failed", error);
    return { reminded: 0, degraded: true };
  });
  return {
    degraded: plans.degraded || renewals.degraded,
    jobs: plans.jobs,
    reminded: renewals.reminded,
  };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runServiceWatch(now: Date = new Date()) {
  return withJobLease(
    LEASE,
    () => watch(now),
    () => ({ degraded: false, jobs: 0, reminded: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
