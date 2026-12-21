import { roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  customerSiteTable,
  customerTable,
  projectTable,
  serviceContractCoverTable,
  serviceContractTable,
  serviceJobTable,
  serviceUnitTable,
  taskTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { escapeLikePattern } from "../search/like-pattern";
import { shiftDate } from "../utils/calendar-date";
import { workspaceToday } from "../utils/timezone";
import type { contractDetailSchema } from "./response";
import type { CONTRACT_STATES } from "./schema";
import {
  type ContractRow,
  contractState,
  contractUse,
  loadContract,
  termOn,
} from "./service";

// Reading contracts for the pages. Use is counted on the fly; the rate shows
// only to people who may see prices.

export type ContractReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  can: (permission: Record<string, string[]>) => boolean;
};

type State = (typeof CONTRACT_STATES)[number];

function stateFilter(state: State, today: string): SQL | undefined {
  const c = serviceContractTable;
  const started = sql`${c.startsOn} <= ${today}`;
  const notOver = or(isNull(c.endsOn), sql`${c.endsOn} >= ${today}`);
  const live = eq(c.status, "active");
  switch (state) {
    case "all":
      return undefined;
    case "cancelled":
      return eq(c.status, "cancelled");
    case "active":
      return and(live, started, notOver);
    case "upcoming":
      return and(live, sql`${c.startsOn} > ${today}`);
    case "expired":
      return and(live, sql`${c.endsOn} < ${today}`);
    case "current":
      return and(live, notOver);
  }
}

async function summaries(rows: ContractRow[], today: string) {
  const ids = rows.map((row) => row.id);
  const [customers, covers, use] = await Promise.all([
    ids.length === 0
      ? []
      : db
          .select({
            id: customerTable.id,
            number: customerTable.number,
            name: customerTable.name,
          })
          .from(customerTable)
          .where(
            inArray(
              customerTable.id,
              rows.map((row) => row.customerId),
            ),
          ),
    ids.length === 0
      ? []
      : db
          .select({
            contractId: serviceContractCoverTable.contractId,
            units: sql<number>`count(${serviceContractCoverTable.unitId})::int`,
            sites: sql<number>`count(${serviceContractCoverTable.customerSiteId})::int`,
          })
          .from(serviceContractCoverTable)
          .where(inArray(serviceContractCoverTable.contractId, ids))
          .groupBy(serviceContractCoverTable.contractId),
    contractUse(db, rows, today),
  ]);
  return rows.map((row) => {
    const customer = customers.find((entry) => entry.id === row.customerId);
    const cover = covers.find((entry) => entry.contractId === row.id);
    const state = contractState(row, today);
    const term = termOn(row, today);
    return {
      id: row.id,
      number: row.number,
      name: row.name,
      customer: {
        id: row.customerId,
        number: customer?.number ?? "",
        name: customer?.name ?? "",
      },
      state,
      startsOn: term.startsOn,
      endsOn: row.endsOn,
      responseHours: row.responseHours,
      includedVisits: row.includedVisits,
      includedHours:
        row.includedHours === null ? null : roundDecimal(row.includedHours, 2),
      billing: row.billing,
      used: use.get(row.id) ?? { visits: 0, hours: "0" },
      endingSoon:
        state === "active" &&
        row.endsOn !== null &&
        shiftDate(row.endsOn, -row.renewalNoticeDays) <= today,
      covers: { units: cover?.units ?? 0, sites: cover?.sites ?? 0 },
    };
  });
}

export async function listContracts(
  reader: ContractReader,
  filter: {
    q?: string;
    customerId?: string;
    unitId?: string;
    state: State;
    limit: number;
    offset: number;
  },
) {
  const { workspaceId } = reader;
  const today = await workspaceToday(workspaceId);
  const c = serviceContractTable;
  const covers = serviceContractCoverTable;
  let unitFilter: SQL | undefined;
  if (filter.unitId) {
    const [unit] = await db
      .select({
        customerId: serviceUnitTable.customerId,
        siteId: serviceUnitTable.customerSiteId,
      })
      .from(serviceUnitTable)
      .where(
        and(
          eq(serviceUnitTable.id, filter.unitId),
          eq(serviceUnitTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!unit) return { contracts: [], total: 0 };
    unitFilter = and(
      eq(c.customerId, unit.customerId),
      or(
        sql`not exists (select 1 from ${covers} where ${covers.contractId} = ${c.id})`,
        sql`exists (select 1 from ${covers} where ${covers.contractId} = ${c.id} and (${covers.unitId} = ${filter.unitId}${unit.siteId ? sql` or ${covers.customerSiteId} = ${unit.siteId}` : sql``}))`,
      ),
    );
  }
  const q = filter.q?.trim();
  const where = and(
    eq(c.workspaceId, workspaceId),
    stateFilter(filter.state, today),
    filter.customerId ? eq(c.customerId, filter.customerId) : undefined,
    unitFilter,
    q
      ? or(
          ilike(c.number, `%${escapeLikePattern(q)}%`),
          ilike(c.name, `%${escapeLikePattern(q)}%`),
          ilike(customerTable.name, `%${escapeLikePattern(q)}%`),
        )
      : undefined,
  );
  const [rows, [total]] = await Promise.all([
    db
      .select({ contract: c })
      .from(c)
      .innerJoin(customerTable, eq(customerTable.id, c.customerId))
      .where(where)
      .orderBy(asc(sql`coalesce(${c.endsOn}, '9999-12-31')`), desc(c.id))
      .limit(filter.limit)
      .offset(filter.offset),
    db
      .select({ value: count() })
      .from(c)
      .innerJoin(customerTable, eq(customerTable.id, c.customerId))
      .where(where),
  ]);
  return {
    contracts: await summaries(
      rows.map((row) => row.contract),
      today,
    ),
    total: total?.value ?? 0,
  };
}

export async function contractDetail(
  reader: ContractReader,
  contractId: string,
): Promise<typeof contractDetailSchema._input> {
  const { workspaceId, can } = reader;
  const contract = await loadContract(db, workspaceId, contractId);
  const today = await workspaceToday(workspaceId);
  const [[summary], project, units, sites, jobs, [anyJob]] = await Promise.all([
    summaries([contract], today),
    contract.projectId && !reader.hiddenProjectIds.includes(contract.projectId)
      ? db
          .select({ id: projectTable.id, name: projectTable.name })
          .from(projectTable)
          .where(eq(projectTable.id, contract.projectId))
          .limit(1)
      : [],
    db
      .select({
        id: serviceUnitTable.id,
        name: serviceUnitTable.name,
        serialNumber: serviceUnitTable.serialNumber,
        customerId: serviceUnitTable.customerId,
      })
      .from(serviceContractCoverTable)
      .innerJoin(
        serviceUnitTable,
        eq(serviceUnitTable.id, serviceContractCoverTable.unitId),
      )
      .where(eq(serviceContractCoverTable.contractId, contract.id))
      .orderBy(asc(serviceUnitTable.name)),
    db
      .select({ id: customerSiteTable.id, name: customerSiteTable.name })
      .from(serviceContractCoverTable)
      .innerJoin(
        customerSiteTable,
        eq(customerSiteTable.id, serviceContractCoverTable.customerSiteId),
      )
      .where(eq(serviceContractCoverTable.contractId, contract.id))
      .orderBy(asc(customerSiteTable.name)),
    db
      .select({
        id: serviceJobTable.id,
        number: serviceJobTable.number,
        status: serviceJobTable.status,
        title: taskTable.title,
        coverage: serviceJobTable.coverage,
        createdAt: serviceJobTable.createdAt,
      })
      .from(serviceJobTable)
      .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
      .where(
        and(
          eq(serviceJobTable.contractId, contract.id),
          // A job in a project the reader can't see is counted, never named.
          notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
        ),
      )
      .orderBy(desc(serviceJobTable.createdAt))
      .limit(50),
    db
      .select({ id: serviceJobTable.id })
      .from(serviceJobTable)
      .where(eq(serviceJobTable.contractId, contract.id))
      .limit(1),
  ]);
  if (!summary) throw new Error("The contract's summary is missing");
  const prices = can({ sales_price: ["read"] });
  const update = can({ service_contract: ["update"] });
  const cancelled = contract.status === "cancelled";
  const actions: ("update" | "renew" | "cancel" | "restart" | "delete")[] = [];
  if (update && !cancelled) actions.push("update", "cancel");
  if (update && !cancelled && contract.endsOn) actions.push("renew");
  if (update && cancelled) actions.push("restart");
  if (can({ service_contract: ["delete"] }) && !anyJob) {
    actions.push("delete");
  }
  return {
    ...summary,
    project: project[0] ?? null,
    contractRate:
      prices && contract.contractRate !== null
        ? roundDecimal(contract.contractRate)
        : null,
    pricesHidden: !prices,
    renewalNoticeDays: contract.renewalNoticeDays,
    nextTermStartsOn: termOn(contract, today).next,
    notes: contract.notes,
    cancelReason: contract.cancelReason,
    units: units.map(({ customerId, ...unit }) => ({
      ...unit,
      moved: customerId !== contract.customerId,
    })),
    sites,
    jobs: can({ service_job: ["read"] }) ? jobs : [],
    allowedActions: actions,
    createdAt: contract.createdAt,
    updatedAt: contract.updatedAt,
  };
}
