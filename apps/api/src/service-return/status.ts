import type {
  ServiceDisposition,
  ServiceReturnStatus,
} from "../database/schema";
import { allowedActions, defineStatusMachine, inGroup } from "../utils/posting";

// The one status machine of customer returns.
//
//   draft ⇄ authorized → received → closed ⇄ received
//   cancelled while nothing came in
//
// "received" starts with the first goods; the rest may still come. When every
// receipt is taken back the return waits for the goods again (authorized).

export const returnMachine = defineStatusMachine({
  name: "service_return",
  states: [
    "draft",
    "authorized",
    "received",
    "closed",
    "cancelled",
  ] as const satisfies readonly ServiceReturnStatus[],
  groups: {
    open: ["draft", "authorized", "received"],
    done: ["closed", "cancelled"],
  },
  actions: {
    authorize: { from: ["draft"], to: "authorized" },
    revise: { from: ["authorized"], to: "draft" },
    receive: { from: ["authorized", "received"], to: "received" },
    close: { from: ["received"], to: "closed" },
    reopen: { from: ["closed"], to: "received" },
    cancel: { from: ["draft", "authorized"], to: "cancelled" },
  },
});
export type ReturnAction = keyof typeof returnMachine.actions;

export const isOpenReturn = (status: ServiceReturnStatus) =>
  inGroup(returnMachine, status, "open");

type Can = (permission: Record<string, string[]>) => boolean;

/** What the caller may do with the return now, for the buttons. */
export function returnActions(
  facts: {
    status: ServiceReturnStatus;
    /** A line still has goods to come and is not decided. */
    waiting: boolean;
    /** Every line that came in is decided and nothing is left on hold. */
    settled: boolean;
  },
  can: Can,
): (ReturnAction | "update" | "delete")[] {
  const { status } = facts;
  const actions: (ReturnAction | "update" | "delete")[] = [];
  if (can({ service_return: ["update"] })) {
    if (isOpenReturn(status)) actions.push("update");
    actions.push(
      ...allowedActions(returnMachine, status).filter(
        (action) =>
          (action !== "receive" || facts.waiting) &&
          (action !== "close" || facts.settled),
      ),
    );
  }
  if (status === "draft" && can({ service_return: ["delete"] })) {
    actions.push("delete");
  }
  return actions;
}

export type ReturnLineAction = "decide" | "send_back" | "undo_decision";

/** What can be done with one line of a return that came in. */
export function lineActions(
  line: {
    received: boolean;
    disposition: ServiceDisposition | null;
    /** Its goods are on hold in stock, or its unit is at the depot. */
    here: boolean;
  },
  status: ServiceReturnStatus,
  can: Can,
): ReturnLineAction[] {
  if (
    status !== "received" ||
    !line.received ||
    !can({ service_return: ["update"] })
  ) {
    return [];
  }
  if (!line.disposition) return ["decide"];
  return line.disposition === "repair" && line.here
    ? ["send_back", "undo_decision"]
    : ["undo_decision"];
}
