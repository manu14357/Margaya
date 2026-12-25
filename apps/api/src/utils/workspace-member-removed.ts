import { syncWorkspaceSeats } from "../billing/controllers/sync-seats";
import { endSharedDeviceSessions } from "../shared-device/session";
import { stopTimersOfRemovedMember } from "../time-entry/removed-member";
import { endMemberAccess } from "../workspace/end-member-access";
import { publishMembersChanged } from "../workspace/members-realtime";
import { keepOutOfDomainJoin } from "../workspace-security/domains";

/**
 * What follows a member leaving a workspace, whether an admin removed them or
 * they left on their own. Both Better Auth paths call this, so the two stay
 * identical. It returns once the person's credentials are dealt with; a
 * failure there is logged and never undoes the removal, because every request
 * re-checks membership anyway.
 */
export async function afterWorkspaceMemberRemoved(
  workspaceId: string,
  userId: string | null | undefined,
  { byThemselves }: { byThemselves: boolean },
) {
  if (userId) {
    // Their email domain must not add them back on their next sign-in.
    await keepOutOfDomainJoin(workspaceId, userId).catch((error) => {
      console.error("Keeping a removed member out failed:", error);
    });
    // They can no longer open the workspace to stop it themselves.
    await stopTimersOfRemovedMember(workspaceId, userId).catch((error) => {
      console.error("Stopping a removed member's timers failed:", error);
    });
    await endMemberAccess({ workspaceId, userId, byThemselves }).catch(
      (error) => {
        console.error("Ending access after member removal failed:", error);
      },
    );
    // Unlocked on one of the workspace's shared devices: locked at once.
    await endSharedDeviceSessions({ workspaceId, userId }).catch((error) => {
      console.error("Ending shared-device sessions failed:", error);
    });
  }
  void publishMembersChanged({ workspaceId, userId, accessEnded: true });
  void syncWorkspaceSeats(workspaceId).catch((error) => {
    console.error("Seat sync after member remove failed:", error);
  });
}
