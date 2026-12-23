import { compareDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCustomer } from "../customer/service";
import {
  type ContractFeeFrequency,
  customerSiteTable,
  customerTable,
  projectTable,
  type ServiceContractBilling,
  serviceContractCoverTable,
  serviceContractTable,
  serviceJobTable,
  serviceUnitTable,
} from "../database/schema";
import {
  publishServiceChange,
  publishServiceEvent,
  recordEvent,
  removeRecordData,
  takeNextNumber,
} from "../service/platform";
import {
  SERVICE_CONTRACT_RECORD_TYPE,
  SERVICE_EVENTS,
  type ServiceEventName,
} from "../service/types";
import { shiftDate } from "../utils/calendar-date";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { type ContractRow, lockContract, termOn } from "./service";

// Writing service contracts. Every change runs in one transaction with the
// contract's row locked first. History, events and hints name the contract,
// never its rate.

export type ContractCall = {
  workspaceId: string;
  userId: string;
  contractId: string;
  idempotencyKey?: string | null;
};

export type ContractFields = {
  name?: string;
  projectId?: string | null;
  startsOn?: string;
  endsOn?: string | null;
  responseHours?: number | null;
  includedVisits?: number | null;
  includedHours?: string | null;
  billing?: ServiceContractBilling;
  contractRate?: string | null;
  fee?: ContractFee | null;
  renewalNoticeDays?: number;
  notes?: string | null;
  unitIds?: string[];
  customerSiteIds?: string[];
};

export type ContractFee = {
  amount: string;
  frequency: ContractFeeFrequency;
  nextBillingOn: string;
};

/** The fee's columns; null clears them together. */
const feeColumns = (fee: ContractFee | null) => ({
  feeAmount: fee?.amount ?? null,
  feeFrequency: fee?.frequency ?? null,
  nextBillingOn: fee?.nextBillingOn ?? null,
});

export const feeNeedsInvoiceRight = () =>
  new HTTPException(403, {
    message: "Your role can't make invoices, so it can't set a fee",
  });

const text = (value: string | null | undefined) => value?.trim() || null;
const bad = (message: string) => new HTTPException(400, { message });

function assertDates(startsOn: string, endsOn: string | null) {
  if (endsOn !== null && endsOn < startsOn) {
    throw bad("endsOn: not before the start");
  }
}

/** The units and sites belong to the contract's customer. */
async function checkCovers(
  executor: Transaction,
  workspaceId: string,
  customerId: string,
  unitIds: readonly string[],
  siteIds: readonly string[],
) {
  if (unitIds.length > 0) {
    const units = await executor
      .select({ id: serviceUnitTable.id })
      .from(serviceUnitTable)
      .where(
        and(
          eq(serviceUnitTable.workspaceId, workspaceId),
          eq(serviceUnitTable.customerId, customerId),
          inArray(serviceUnitTable.id, [...unitIds]),
        ),
      );
    if (units.length !== new Set(unitIds).size) {
      throw bad("unitIds: a unit is not this customer's");
    }
  }
  if (siteIds.length > 0) {
    const sites = await executor
      .select({ id: customerSiteTable.id })
      .from(customerSiteTable)
      .where(
        and(
          eq(customerSiteTable.customerId, customerId),
          inArray(customerSiteTable.id, [...siteIds]),
        ),
      );
    if (sites.length !== new Set(siteIds).size) {
      throw bad("customerSiteIds: an address is not this customer's");
    }
  }
}

async function checkProject(
  executor: Transaction,
  workspaceId: string,
  projectId: string | null | undefined,
) {
  if (!projectId) return;
  const [project] = await executor
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!project) throw new HTTPException(404, { message: "Project not found" });
}

async function replaceCovers(
  tx: Transaction,
  contract: Pick<ContractRow, "id" | "workspaceId">,
  unitIds: readonly string[],
  siteIds: readonly string[],
) {
  await tx
    .delete(serviceContractCoverTable)
    .where(eq(serviceContractCoverTable.contractId, contract.id));
  const rows = [
    ...[...new Set(unitIds)].map((unitId) => ({ unitId })),
    ...[...new Set(siteIds)].map((customerSiteId) => ({ customerSiteId })),
  ];
  if (rows.length > 0) {
    await tx.insert(serviceContractCoverTable).values(
      rows.map((row) => ({
        ...row,
        workspaceId: contract.workspaceId,
        contractId: contract.id,
      })),
    );
  }
}

/** After the commit: the named event (if any), then the hint. */
export async function announceContract(
  { tx, afterCommit }: PostingContext,
  contract: ContractRow,
  event: ServiceEventName | null,
  userId: string | null,
) {
  if (event) {
    const [customer] = await tx
      .select({
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      })
      .from(customerTable)
      .where(eq(customerTable.id, contract.customerId))
      .limit(1);
    afterCommit(() =>
      publishServiceEvent(event, {
        workspaceId: contract.workspaceId,
        userId,
        record: {
          type: SERVICE_CONTRACT_RECORD_TYPE,
          id: contract.id,
          number: contract.number,
          status: contract.status,
        },
        customer: customer ?? null,
      }),
    );
  }
  afterCommit(() =>
    publishServiceChange({
      workspaceId: contract.workspaceId,
      recordType: SERVICE_CONTRACT_RECORD_TYPE,
      recordId: contract.id,
    }),
  );
}

function contractHistory(
  tx: Transaction,
  contract: Pick<ContractRow, "id" | "workspaceId">,
  userId: string | null,
  action: string,
  changes: Record<string, unknown> | null = null,
) {
  return recordEvent(tx, {
    workspaceId: contract.workspaceId,
    recordType: SERVICE_CONTRACT_RECORD_TYPE,
    recordId: contract.id,
    action,
    actorId: userId,
    changes,
  });
}

function onContract<Result>(
  call: ContractCall,
  scope: string,
  run: (row: ContractRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  return withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `service.contract_${scope}`,
      recordType: SERVICE_CONTRACT_RECORD_TYPE,
      recordId: call.contractId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) => lockContract(tx, call.workspaceId, call.contractId),
      notFoundMessage: "Service contract not found",
    },
    run,
  ).then(({ result }) => result);
}

export async function createContract(input: {
  workspaceId: string;
  userId: string;
  customerId: string;
  name: string;
  startsOn: string;
  fields: ContractFields;
  idempotencyKey?: string | null;
}): Promise<{ id: string; number: string }> {
  const { workspaceId, userId, fields } = input;
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "service.contract_create",
      recordType: SERVICE_CONTRACT_RECORD_TYPE,
      recordId: "new",
      idempotencyKey: input.idempotencyKey,
      lock: async () => true,
    },
    async (_, context) => {
      const { tx } = context;
      const customer = await loadCustomer(tx, workspaceId, input.customerId);
      const endsOn = fields.endsOn ?? null;
      assertDates(input.startsOn, endsOn);
      await checkProject(tx, workspaceId, fields.projectId);
      await checkCovers(
        tx,
        workspaceId,
        customer.id,
        fields.unitIds ?? [],
        fields.customerSiteIds ?? [],
      );
      const number = await takeNextNumber(tx, {
        workspaceId,
        sequenceKey: SERVICE_CONTRACT_RECORD_TYPE,
        siteCode: null,
      });
      const [contract] = await tx
        .insert(serviceContractTable)
        .values({
          workspaceId,
          number,
          customerId: customer.id,
          name: input.name.trim(),
          projectId: fields.projectId ?? null,
          startsOn: input.startsOn,
          endsOn,
          responseHours: fields.responseHours ?? null,
          includedVisits: fields.includedVisits ?? null,
          includedHours: fields.includedHours ?? null,
          billing: fields.billing ?? "included",
          contractRate: fields.contractRate ?? null,
          ...feeColumns(fields.fee ?? null),
          renewalNoticeDays: fields.renewalNoticeDays ?? 30,
          notes: text(fields.notes),
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();
      if (!contract) throw new Error("The contract was not saved");
      await replaceCovers(
        tx,
        contract,
        fields.unitIds ?? [],
        fields.customerSiteIds ?? [],
      );
      await contractHistory(tx, contract, userId, "created", {
        number,
        customer: customer.name,
      });
      await announceContract(
        context,
        contract,
        SERVICE_EVENTS.contractCreated,
        userId,
      );
      return { id: contract.id, number };
    },
  );
  return result;
}

/** The words history keeps: field names, never the rate's value. */
const NAMED = [
  "name",
  "startsOn",
  "endsOn",
  "responseHours",
  "includedVisits",
  "includedHours",
  "billing",
  "renewalNoticeDays",
] as const;

export function updateContract(
  call: ContractCall & {
    fields: ContractFields;
    /** A fee becomes invoices by itself, so changing it takes their right. */
    mayInvoice: boolean;
  },
): Promise<null> {
  return onContract(call, "update", async (stored, context) => {
    const { tx } = context;
    const { fields } = call;
    const term = termOn(stored, await workspaceToday(call.workspaceId, tx));
    const contract = { ...stored, startsOn: term.startsOn };
    if (contract.status === "cancelled") {
      throw new HTTPException(409, {
        message: "The contract is cancelled. Start it again first.",
      });
    }
    const startsOn = fields.startsOn ?? contract.startsOn;
    const endsOn =
      fields.endsOn === undefined ? contract.endsOn : fields.endsOn;
    assertDates(startsOn, endsOn);
    await checkProject(tx, call.workspaceId, fields.projectId);
    const patch: Partial<typeof serviceContractTable.$inferInsert> = {};
    const changes: Record<string, unknown> = {};
    for (const key of NAMED) {
      const value = fields[key];
      if (value === undefined) continue;
      const was = contract[key];
      const same =
        key === "includedHours" && value !== null && was !== null
          ? compareDecimal(String(value), String(was)) === 0
          : value === was;
      if (same) continue;
      Object.assign(patch, { [key]: value });
      changes[key] = { from: was, to: value };
    }
    if (fields.notes !== undefined && text(fields.notes) !== contract.notes) {
      patch.notes = text(fields.notes);
      changes.notes = "changed";
    }
    if (
      fields.projectId !== undefined &&
      fields.projectId !== contract.projectId
    ) {
      patch.projectId = fields.projectId;
      changes.project = "changed";
    }
    if (
      fields.contractRate !== undefined &&
      !(
        fields.contractRate !== null &&
        contract.contractRate !== null &&
        compareDecimal(fields.contractRate, contract.contractRate) === 0
      ) &&
      fields.contractRate !== contract.contractRate
    ) {
      patch.contractRate = fields.contractRate;
      // The rate is money: history says it changed, never to what.
      changes.rate = "changed";
    }
    if (fields.fee !== undefined) {
      const next = feeColumns(fields.fee);
      const same =
        next.feeFrequency === contract.feeFrequency &&
        next.nextBillingOn === contract.nextBillingOn &&
        (next.feeAmount === null || contract.feeAmount === null
          ? next.feeAmount === contract.feeAmount
          : compareDecimal(next.feeAmount, contract.feeAmount) === 0);
      if (!same) {
        if (!call.mayInvoice) throw feeNeedsInvoiceRight();
        Object.assign(patch, next);
        // Money again: only that the fee changed.
        changes.fee = "changed";
      }
    }
    if (patch.endsOn !== undefined) patch.renewalNoticedFor = null;
    if (patch.startsOn !== undefined || patch.endsOn !== undefined) {
      // New dates that leave no room for a next term drop it.
      const next =
        term.next && term.next > startsOn && (!endsOn || endsOn >= term.next)
          ? term.next
          : null;
      patch.startsOn = startsOn;
      patch.nextTermStartsOn = next;
    }
    const covers =
      fields.unitIds !== undefined || fields.customerSiteIds !== undefined;
    if (covers) {
      const current = await tx
        .select({
          unitId: serviceContractCoverTable.unitId,
          customerSiteId: serviceContractCoverTable.customerSiteId,
        })
        .from(serviceContractCoverTable)
        .where(eq(serviceContractCoverTable.contractId, contract.id));
      const unitIds =
        fields.unitIds ?? current.flatMap((row) => row.unitId ?? []);
      const siteIds =
        fields.customerSiteIds ??
        current.flatMap((row) => row.customerSiteId ?? []);
      // A covered unit can have moved to another customer since. It doesn't
      // stop a change to the rest; only what is new has to be theirs.
      const had = new Set(
        current.flatMap((row) => [row.unitId, row.customerSiteId]),
      );
      await checkCovers(
        tx,
        call.workspaceId,
        contract.customerId,
        unitIds.filter((unitId) => !had.has(unitId)),
        siteIds.filter((siteId) => !had.has(siteId)),
      );
      await replaceCovers(tx, contract, unitIds, siteIds);
      changes.covers = "changed";
    }
    if (Object.keys(changes).length === 0) return null;
    if (Object.keys(patch).length > 0) {
      await tx
        .update(serviceContractTable)
        .set({ ...patch, updatedBy: call.userId })
        .where(eq(serviceContractTable.id, contract.id));
    }
    await contractHistory(tx, contract, call.userId, "updated", changes);
    await announceContract(
      context,
      { ...contract, ...patch } as ContractRow,
      SERVICE_EVENTS.contractChanged,
      call.userId,
    );
    return null;
  });
}

/**
 * A new term from the day after the old end. Until then the term that runs
 * goes on covering work.
 */
export function renewContract(
  call: ContractCall & { endsOn: string },
): Promise<null> {
  return onContract(call, "renew", async (contract, context) => {
    const { tx } = context;
    if (contract.status === "cancelled") {
      throw new HTTPException(409, {
        message: "The contract is cancelled. Start it again first.",
      });
    }
    if (!contract.endsOn) {
      throw new HTTPException(409, {
        message: "The contract has no end date, so there is nothing to renew.",
      });
    }
    const next = shiftDate(contract.endsOn, 1);
    const today = await workspaceToday(call.workspaceId, tx);
    const { startsOn } = termOn(contract, today);
    if (call.endsOn < next) {
      throw bad("endsOn: after the current end date");
    }
    await tx
      .update(serviceContractTable)
      .set({
        startsOn,
        nextTermStartsOn: next,
        endsOn: call.endsOn,
        renewalNoticedFor: null,
        updatedBy: call.userId,
      })
      .where(eq(serviceContractTable.id, contract.id));
    await contractHistory(tx, contract, call.userId, "renewed", {
      startsOn: { from: startsOn, to: next },
      endsOn: { from: contract.endsOn, to: call.endsOn },
    });
    await announceContract(
      context,
      { ...contract, startsOn, nextTermStartsOn: next, endsOn: call.endsOn },
      SERVICE_EVENTS.contractChanged,
      call.userId,
    );
    return null;
  });
}

export function cancelContract(
  call: ContractCall & { reason: string },
): Promise<null> {
  const reason = text(call.reason);
  if (!reason) throw bad("reason: say why the contract ends");
  return onContract(call, "cancel", async (contract, context) => {
    if (contract.status === "cancelled") {
      throw new HTTPException(409, {
        message: "The contract is cancelled already",
      });
    }
    const values = {
      status: "cancelled" as const,
      cancelledAt: new Date(),
      cancelReason: reason,
    };
    await context.tx
      .update(serviceContractTable)
      .set({ ...values, updatedBy: call.userId })
      .where(eq(serviceContractTable.id, contract.id));
    await contractHistory(context.tx, contract, call.userId, "cancelled", {
      reason,
    });
    await announceContract(
      context,
      { ...contract, ...values },
      SERVICE_EVENTS.contractChanged,
      call.userId,
    );
    return null;
  });
}

/** The reverse of cancel. */
export function restartContract(call: ContractCall): Promise<null> {
  return onContract(call, "restart", async (contract, context) => {
    if (contract.status !== "cancelled") {
      throw new HTTPException(409, {
        message: "The contract is not cancelled",
      });
    }
    const values = {
      status: "active" as const,
      cancelledAt: null,
      cancelReason: null,
    };
    await context.tx
      .update(serviceContractTable)
      .set({ ...values, updatedBy: call.userId })
      .where(eq(serviceContractTable.id, contract.id));
    await contractHistory(context.tx, contract, call.userId, "restarted");
    await announceContract(
      context,
      { ...contract, ...values },
      SERVICE_EVENTS.contractChanged,
      call.userId,
    );
    return null;
  });
}

/** Only a contract no job ever named; others are cancelled. */
export function deleteContract(call: ContractCall): Promise<null> {
  return onContract(call, "delete", async (contract, context) => {
    const { tx } = context;
    const [used] = await tx
      .select({ id: serviceJobTable.id })
      .from(serviceJobTable)
      .where(eq(serviceJobTable.contractId, contract.id))
      .limit(1);
    if (used) {
      throw new HTTPException(409, {
        message: "Jobs were covered by this contract. Cancel it instead.",
      });
    }
    await removeRecordData(tx, {
      workspaceId: call.workspaceId,
      recordType: SERVICE_CONTRACT_RECORD_TYPE,
      recordId: contract.id,
    });
    await tx
      .delete(serviceContractTable)
      .where(eq(serviceContractTable.id, contract.id));
    await contractHistory(tx, contract, call.userId, "deleted", {
      number: contract.number,
    });
    await announceContract(
      context,
      contract,
      SERVICE_EVENTS.contractChanged,
      call.userId,
    );
    return null;
  });
}
