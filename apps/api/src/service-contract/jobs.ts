import { roundDecimal } from "@margaya/apps";
import type { ServiceCoverage, ServiceUnitStatus } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  type ContractRow,
  contractUse,
  coveringContract,
  loadContract,
  pastAllowance,
  respondBy,
} from "./service";

// What a service job asks of contracts: whether one covers it, what it
// shows of it, and whether finishing it goes past what was included.

type UnitFacts = {
  id: string;
  customerSiteId: string | null;
  status?: ServiceUnitStatus;
  labourWarrantyEnds: string | null;
  partsWarrantyEnds: string | null;
} | null;

/**
 * The coverage a new job starts with: warranty while the unit's warranty
 * runs (the maker pays), else the contract that covers it, else billable.
 */
export async function coverageForJob(
  executor: Executor,
  input: {
    workspaceId: string;
    customerId: string;
    unit: UnitFacts;
    customerSiteId?: string | null;
    today: string;
    /** What the caller asked for; left out, worked out. */
    asked?: ServiceCoverage;
    inWarranty: boolean;
  },
): Promise<{ coverage: ServiceCoverage; contract: ContractRow | null }> {
  const { asked } = input;
  if (asked && asked !== "contract") return { coverage: asked, contract: null };
  if (!asked && input.inWarranty) {
    return { coverage: "warranty", contract: null };
  }
  const contract = await coveringContract(executor, {
    workspaceId: input.workspaceId,
    customerId: input.customerId,
    unitId: input.unit?.id ?? null,
    customerSiteId: input.customerSiteId ?? input.unit?.customerSiteId ?? null,
    today: input.today,
  });
  if (contract) return { coverage: "contract", contract };
  // Asked for "contract" with none that covers it: kept as typed, unlinked.
  return { coverage: asked ?? "billable", contract: null };
}

/** The rate a contract bills labour at, or null for "not billed". */
export function contractRateOf(contract: ContractRow | null): string | null {
  return contract?.billing === "contract_rate" ? contract.contractRate : null;
}

/** What the job page shows of its contract. */
export async function jobContractView(
  executor: Executor,
  job: { workspaceId: string; contractId: string | null; createdAt: Date },
) {
  if (!job.contractId) return null;
  const contract = await loadContract(
    executor,
    job.workspaceId,
    job.contractId,
  ).catch(() => null);
  if (!contract) return null;
  const today = await workspaceToday(job.workspaceId, executor);
  const use = (await contractUse(executor, [contract], today)).get(
    contract.id,
  ) ?? {
    visits: 0,
    hours: "0",
  };
  return {
    id: contract.id,
    number: contract.number,
    name: contract.name,
    billing: contract.billing,
    respondBy: respondBy(job.createdAt, contract.responseHours),
    includedVisits: contract.includedVisits,
    includedHours:
      contract.includedHours === null
        ? null
        : roundDecimal(contract.includedHours, 2),
    used: use,
  };
}

/** Whether the contract may bill this job: only at a contract rate. */
export async function contractBills(
  executor: Executor,
  job: { workspaceId: string; contractId: string | null },
): Promise<boolean> {
  if (!job.contractId) return false;
  const contract = await loadContract(
    executor,
    job.workspaceId,
    job.contractId,
  ).catch(() => null);
  return contract?.billing === "contract_rate";
}

/**
 * Finishing a covered job past what the contract includes asks first:
 * accepted, the job becomes billable.
 */
export async function pastContractProblem(
  executor: Executor,
  job: {
    workspaceId: string;
    coverage: ServiceCoverage;
    contractId: string | null;
  },
): Promise<PostingProblem | null> {
  if (job.coverage !== "contract" || !job.contractId) return null;
  const contract = await loadContract(
    executor,
    job.workspaceId,
    job.contractId,
  ).catch(() => null);
  if (!contract) return null;
  const today = await workspaceToday(job.workspaceId, executor);
  const use = (await contractUse(executor, [contract], today)).get(contract.id);
  if (!use) return null;
  const past = pastAllowance(contract, use);
  if (!past.visits && !past.hours) return null;
  return {
    code: "past_contract",
    severity: "warn",
    message: past.visits
      ? `Contract ${contract.number} includes ${contract.includedVisits} visits and this is visit ${use.visits}. The job will be billable.`
      : `Contract ${contract.number} includes ${roundDecimal(contract.includedHours ?? "0", 2)} hours and ${use.hours} are used. The job will be billable.`,
    values: {
      contract: contract.number,
      visits: use.visits,
      includedVisits: contract.includedVisits,
      hours: use.hours,
      includedHours:
        contract.includedHours === null
          ? null
          : roundDecimal(contract.includedHours, 2),
      kind: past.visits ? "visits" : "hours",
    },
    target: { type: "service_contract", id: contract.id },
  };
}

/**
 * The contract a changed job is covered by: undefined when nothing that
 * decides it changed, null when none covers it (or it is not "contract").
 */
export async function relinkedContract(
  executor: Executor,
  job: {
    workspaceId: string;
    customerId: string;
    coverage: ServiceCoverage;
    contractId: string | null;
    unitId: string | null;
    customerSiteId: string | null;
  },
  next: {
    coverage?: ServiceCoverage;
    unitId?: string | null;
    customerSiteId?: string | null;
  },
  today: string,
): Promise<ContractRow | null | undefined> {
  const coverage = next.coverage ?? job.coverage;
  const unitId = next.unitId === undefined ? job.unitId : next.unitId;
  const siteId =
    next.customerSiteId === undefined
      ? job.customerSiteId
      : next.customerSiteId;
  const decides =
    coverage !== job.coverage ||
    unitId !== job.unitId ||
    siteId !== job.customerSiteId;
  if (!decides) return undefined;
  if (coverage !== "contract") return job.contractId ? null : undefined;
  return coveringContract(executor, {
    workspaceId: job.workspaceId,
    customerId: job.customerId,
    unitId,
    customerSiteId: siteId,
    today,
  });
}
