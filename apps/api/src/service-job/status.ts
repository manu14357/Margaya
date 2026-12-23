import type {
  ServiceEstimateStatus,
  ServiceJobStatus,
} from "../database/schema";
import { allowedActions, defineStatusMachine } from "../utils/posting";

// The one status machine of service jobs. The pages show the actions it
// allows; every writer, the floor included, goes through it.
//
//   open → in_progress ⇄ on_hold → completed
//   cancelled from anything that is not finished
//   completed opens again while no invoice stands

export const serviceJobMachine = defineStatusMachine({
  name: "service_job",
  states: [
    "open",
    "in_progress",
    "on_hold",
    "completed",
    "cancelled",
  ] as const satisfies readonly ServiceJobStatus[],
  groups: {
    /** Time, parts, the estimate and the facts can change. */
    open: ["open", "in_progress", "on_hold"],
    finished: ["completed", "cancelled"],
  },
  actions: {
    start: { from: ["open"], to: "in_progress" },
    hold: { from: ["open", "in_progress"], to: "on_hold" },
    resume: { from: ["on_hold"], to: "in_progress" },
    complete: { from: ["open", "in_progress", "on_hold"], to: "completed" },
    reopen: { from: ["completed"], to: "in_progress" },
    cancel: { from: ["open", "in_progress", "on_hold"], to: "cancelled" },
  },
});

export type ServiceJobAction = keyof typeof serviceJobMachine.actions;

export const isOpenJob = (status: ServiceJobStatus) =>
  status !== "completed" && status !== "cancelled";

/** Its lines and prices can't change: the customer has seen them. */
export const isEstimateFixed = (status: ServiceEstimateStatus) =>
  status === "sent" || status === "approved";

/** What is done to the job besides moving its status. */
export type ServiceJobExtra =
  | "update"
  | "assign"
  | "change_estimate"
  | "send_estimate"
  | "answer_estimate"
  | "revise_estimate"
  | "invoice"
  | "delete";

type JobFacts = {
  status: ServiceJobStatus;
  estimateStatus: ServiceEstimateStatus;
  coverage: string;
  /** Covered by a contract that bills at its own rate. */
  contractBills?: boolean;
  /** Estimate lines on it. */
  estimateLines: number;
  /** A draft, sent or paid invoice. */
  invoiced: boolean;
  /** Time, parts, charges or an assignment on it. */
  touched: boolean;
};

/** What the caller may do with the job now, for the buttons. */
export function jobActions(
  job: JobFacts,
  can: (permission: Record<string, string[]>) => boolean,
): (ServiceJobAction | ServiceJobExtra)[] {
  const open = isOpenJob(job.status);
  const update = can({ service_job: ["update"] });
  const bill = can({ service_job: ["bill"] });
  // The estimate and invoice routes also need sales_price:read, so the
  // buttons stay hidden from someone who could only be refused.
  const prices = can({ sales_price: ["read"] });
  const actions: (ServiceJobAction | ServiceJobExtra)[] = update
    ? allowedActions(serviceJobMachine, job.status).filter(
        (action) => action !== "reopen" || !job.invoiced,
      )
    : [];
  if (update && open) actions.push("update");
  if (open && can({ service_job: ["dispatch"] })) actions.push("assign");
  if (update && prices && open && !isEstimateFixed(job.estimateStatus)) {
    actions.push("change_estimate");
  }
  if (
    bill &&
    prices &&
    open &&
    job.estimateLines > 0 &&
    !isEstimateFixed(job.estimateStatus)
  ) {
    actions.push("send_estimate");
  }
  if (update && open && job.estimateStatus === "sent") {
    actions.push("answer_estimate");
  }
  if (bill && open && isEstimateFixed(job.estimateStatus)) {
    actions.push("revise_estimate");
  }
  if (
    bill &&
    prices &&
    job.status === "completed" &&
    (job.coverage === "billable" ||
      (job.coverage === "contract" && job.contractBills === true)) &&
    !job.invoiced
  ) {
    actions.push("invoice");
  }
  if (
    can({ service_job: ["delete"] }) &&
    !job.touched &&
    (job.status === "open" || job.status === "cancelled")
  ) {
    actions.push("delete");
  }
  return actions;
}
