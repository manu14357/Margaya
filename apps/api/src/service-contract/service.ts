import { compareDecimal, divideDecimal, roundDecimal } from "@margaya/apps";
import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type ServiceContractStatus,
  serviceContractCoverTable,
  serviceContractTable,
  serviceJobTable,
  taskTable,
  timeEntryTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { shiftDate } from "../utils/calendar-date";
import type { Transaction } from "../utils/posting";
import { getWorkspaceTimezone } from "../utils/timezone";
import { localDateString } from "../utils/zoned-date";

// Service contracts as the other folders use them: which contract covers a
// unit today, and how much of it is used. A contract covers the units and
// sites it lists, or every unit of its customer when it lists none. Use is
// counted, never stored: a visit is a job covered by the contract that was
// not cancelled, and hours are the finished time on those jobs (and on the
// contract's project), both inside the contract's dates.

export type ContractRow = typeof serviceContractTable.$inferSelect;

export const CONTRACT_NOT_FOUND = "Service contract not found";

/** Where a contract stands on a day; only "active" covers work. */
export type ContractState = "upcoming" | "active" | "expired" | "cancelled";

export function contractState(
  contract: Pick<ContractRow, "status" | "startsOn" | "endsOn">,
  today: string,
): ContractState {
  if (contract.status === "cancelled") return "cancelled";
  if (contract.startsOn > today) return "upcoming";
  if (contract.endsOn !== null && contract.endsOn < today) return "expired";
  return "active";
}

/**
 * The term that runs on a day. A contract renewed before its end goes on
 * covering work until then, and the next term counts from zero: until it
 * starts, `nextTermStartsOn` says when.
 */
export function termOn(
  contract: Pick<ContractRow, "startsOn" | "endsOn" | "nextTermStartsOn">,
  today: string,
): { startsOn: string; endsOn: string | null; next: string | null } {
  const { startsOn, endsOn, nextTermStartsOn: next } = contract;
  if (!next) return { startsOn, endsOn, next: null };
  return next <= today
    ? { startsOn: next, endsOn, next: null }
    : { startsOn, endsOn: shiftDate(next, -1), next };
}

export async function loadContract(
  executor: Executor,
  workspaceId: string,
  contractId: string,
): Promise<ContractRow> {
  const [row] = await executor
    .select()
    .from(serviceContractTable)
    .where(
      and(
        eq(serviceContractTable.id, contractId),
        eq(serviceContractTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: CONTRACT_NOT_FOUND });
  return row;
}

export async function lockContract(
  tx: Transaction,
  workspaceId: string,
  contractId: string,
): Promise<ContractRow | undefined> {
  const [row] = await tx
    .select()
    .from(serviceContractTable)
    .where(
      and(
        eq(serviceContractTable.id, contractId),
        eq(serviceContractTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return row;
}

/**
 * The contract that covers a unit (or a customer site) on a day: active,
 * of the customer, and listing the unit, its site, or nothing at all. Of
 * several, the one that started last.
 */
export async function coveringContract(
  executor: Executor,
  input: {
    workspaceId: string;
    customerId: string;
    unitId?: string | null;
    customerSiteId?: string | null;
    today: string;
  },
): Promise<ContractRow | null> {
  const { workspaceId, customerId, today } = input;
  const covers = serviceContractCoverTable;
  const listed = or(
    input.unitId ? eq(covers.unitId, input.unitId) : undefined,
    input.customerSiteId
      ? eq(covers.customerSiteId, input.customerSiteId)
      : undefined,
  );
  const [row] = await executor
    .select()
    .from(serviceContractTable)
    .where(
      and(
        eq(serviceContractTable.workspaceId, workspaceId),
        eq(serviceContractTable.customerId, customerId),
        eq(serviceContractTable.status, "active" as ServiceContractStatus),
        lte(serviceContractTable.startsOn, today),
        or(
          isNull(serviceContractTable.endsOn),
          sql`${serviceContractTable.endsOn} >= ${today}`,
        ),
        or(
          sql`not exists (select 1 from ${covers} where ${covers.contractId} = ${serviceContractTable.id})`,
          listed
            ? sql`exists (select 1 from ${covers} where ${covers.contractId} = ${serviceContractTable.id} and ${listed})`
            : undefined,
        ),
      ),
    )
    .orderBy(desc(serviceContractTable.startsOn), desc(serviceContractTable.id))
    .limit(1);
  return row ?? null;
}

export type ContractUse = { visits: number; hours: string };

/** Visits and hours used, per contract, inside its term of `today`. */
export async function contractUse(
  executor: Executor,
  contracts: readonly Pick<
    ContractRow,
    | "id"
    | "workspaceId"
    | "startsOn"
    | "endsOn"
    | "nextTermStartsOn"
    | "projectId"
  >[],
  today: string,
): Promise<Map<string, ContractUse>> {
  const out = new Map<string, ContractUse>();
  const [first] = contracts;
  if (!first) return out;
  // A term's days are the workspace's: a visit just after midnight on its
  // first day is still the day before in UTC. All are of one workspace.
  const timezone = await getWorkspaceTimezone(first.workspaceId, executor);
  const startedOn = sql`(${timeEntryTable.startTime} at time zone 'UTC' at time zone ${timezone})::date`;
  const ids = contracts.map((contract) => contract.id);
  const jobs = await executor
    .select({
      contractId: serviceJobTable.contractId,
      taskId: serviceJobTable.taskId,
      createdAt: serviceJobTable.createdAt,
    })
    .from(serviceJobTable)
    .where(
      and(
        inArray(serviceJobTable.contractId, ids),
        eq(serviceJobTable.coverage, "contract"),
        sql`${serviceJobTable.status} <> 'cancelled'`,
      ),
    );
  for (const contract of contracts) {
    const term = termOn(contract, today);
    const within = (day: string) =>
      day >= term.startsOn && (term.endsOn === null || day <= term.endsOn);
    const mine = jobs.filter(
      (job) =>
        job.contractId === contract.id &&
        within(localDateString(job.createdAt, timezone)),
    );
    const taskIds = mine.map((job) => job.taskId);
    const [total] =
      taskIds.length > 0 || contract.projectId
        ? await executor
            .select({
              seconds: sql<string>`coalesce(sum(${timeEntryTable.duration}), 0)::bigint`,
            })
            .from(timeEntryTable)
            .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
            .where(
              and(
                sql`${timeEntryTable.endTime} is not null`,
                or(
                  taskIds.length > 0
                    ? inArray(timeEntryTable.taskId, taskIds)
                    : undefined,
                  contract.projectId
                    ? eq(taskTable.projectId, contract.projectId)
                    : undefined,
                ),
                sql`${startedOn} >= ${term.startsOn}`,
                term.endsOn ? sql`${startedOn} <= ${term.endsOn}` : undefined,
              ),
            )
        : [{ seconds: "0" }];
    out.set(contract.id, {
      visits: mine.length,
      hours: roundDecimal(
        divideDecimal(String(total?.seconds ?? "0"), "3600"),
        2,
      ),
    });
  }
  return out;
}

/** What goes past the contract's allowance, for "ask before billing". */
export function pastAllowance(
  contract: Pick<ContractRow, "includedVisits" | "includedHours">,
  use: ContractUse,
): { visits: boolean; hours: boolean } {
  return {
    visits:
      contract.includedVisits !== null && use.visits > contract.includedVisits,
    hours:
      contract.includedHours !== null &&
      compareDecimal(use.hours, contract.includedHours) > 0,
  };
}

/** When the customer is owed an answer, from the job's start. */
export function respondBy(
  createdAt: Date,
  responseHours: number | null,
): Date | null {
  if (!responseHours) return null;
  return new Date(createdAt.getTime() + responseHours * 60 * 60 * 1000);
}
