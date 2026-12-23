import {
  allowedActions,
  defineStatusMachine,
} from "../utils/posting/status-machine";
import {
  CHANGE_REQUEST_STAGES,
  type ChangeRequestStage,
  FROZEN_STAGES,
} from "./types";

// The change request's stage machine. Stage rules apply only to tasks with a
// change_request row; the task's own column stays a workflow field.
//
// - draft: affected items, drafts and the reason are editable.
// - in_review: engineering content is frozen (the method lock reads the
//   stage); reviewers read the diff and impact. Back to draft is allowed.
// - approved: reached only through the task's approval (named approvers, or
//   the workspace's approval policy). Still frozen.
// - released: the release was applied; final and read-only.
// - cancelled: drafts are kept; reopen goes back to draft.
export const changeRequestMachine = defineStatusMachine({
  name: "change_request",
  states: CHANGE_REQUEST_STAGES,
  groups: {
    open: ["draft", "in_review", "approved"],
    frozen: ["in_review", "approved"],
    done: ["released", "cancelled"],
  },
  actions: {
    submit: { from: ["draft"], to: "in_review" },
    back_to_draft: { from: ["in_review", "approved"], to: "draft" },
    // Only the approval subscriber takes this move; no person or key can.
    approve: {
      from: ["in_review"],
      to: "approved",
      permission: { change_request: ["__approval_only__"] },
    },
    release: {
      from: ["approved"],
      to: "released",
      permission: { change_request: ["release"], item_method: ["release"] },
    },
    cancel: { from: ["draft", "in_review", "approved"], to: "cancelled" },
    reopen: { from: ["cancelled"], to: "draft" },
  },
});

export type ChangeRequestAction =
  (typeof changeRequestMachine.actionNames)[number];

/** Moves a person (or key) asks for through the stage route. */
export const STAGE_ROUTE_ACTIONS = [
  "submit",
  "back_to_draft",
  "cancel",
  "reopen",
] as const;
export type StageRouteAction = (typeof STAGE_ROUTE_ACTIONS)[number];

export function isFrozen(stage: ChangeRequestStage): boolean {
  return FROZEN_STAGES.includes(stage);
}

/** Affected items, drafts and the reason change only in draft. */
export function isEngineeringEditable(stage: ChangeRequestStage): boolean {
  return stage === "draft";
}

/** Category and workflow fields stay editable until the change is final. */
export function isWorkflowEditable(stage: ChangeRequestStage): boolean {
  return stage !== "released";
}

/** A change request can be deleted (with its drafts) only before review. */
export function isDeletable(stage: ChangeRequestStage): boolean {
  return stage === "draft" || stage === "cancelled";
}

/**
 * What the caller may do now: the machine's moves from `stage`, each also
 * allowed by the caller's rights. `canUpdate` covers the plain moves.
 */
export function changeRequestActions(
  stage: ChangeRequestStage,
  rights: { update: boolean; release: boolean },
): ChangeRequestAction[] {
  return allowedActions(changeRequestMachine, stage, (permission) =>
    "item_method" in permission ? rights.release : false,
  ).filter((action) => action === "release" || rights.update);
}
