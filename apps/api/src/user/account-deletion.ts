export type WorkspaceMembershipSummary = {
  workspaceId: string;
  workspaceName: string;
  isOwner: boolean;
  memberCount: number;
  ownerCount: number;
};

export type AccountDeletionPlan = {
  blockedWorkspaceNames: string[];
  workspaceIdsToDelete: string[];
  workspaceIdsToLeave: string[];
};

export function hasOwnerRole(role: string) {
  return role
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .includes("owner");
}

export function planAccountDeletion(
  memberships: WorkspaceMembershipSummary[],
): AccountDeletionPlan {
  const plan: AccountDeletionPlan = {
    blockedWorkspaceNames: [],
    workspaceIdsToDelete: [],
    workspaceIdsToLeave: [],
  };

  for (const membership of memberships) {
    if (membership.memberCount <= 1) {
      plan.workspaceIdsToDelete.push(membership.workspaceId);
      continue;
    }

    if (membership.isOwner && membership.ownerCount <= 1) {
      plan.blockedWorkspaceNames.push(membership.workspaceName);
      continue;
    }

    plan.workspaceIdsToLeave.push(membership.workspaceId);
  }

  return plan;
}

function quotedList(names: string[]) {
  const quoted = names.map((name) => `"${name}"`);
  return quoted.length === 1
    ? quoted[0]
    : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

export function formatBlockedWorkspacesMessage(names: string[]) {
  return `You are the only active owner of ${quotedList(names)}. Transfer ownership or delete ${names.length === 1 ? "it" : "them"} before deleting your account.`;
}

/** The same refusal, said to the instance admin who removes the account. */
export function formatBlockedRemovalMessage(names: string[]) {
  return `This person is the only active owner of ${quotedList(names)}. Transfer ownership or delete ${names.length === 1 ? "it" : "them"} before removing the account.`;
}
