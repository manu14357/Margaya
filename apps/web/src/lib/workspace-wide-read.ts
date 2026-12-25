import type { QueryClient } from "@tanstack/react-query";
import { myWorkspacePermissionsQuery } from "@/hooks/queries/workspace/use-my-workspace-permissions";
import { isGuestRole } from "@/lib/guest-access";
import { heldSession } from "@/lib/route-session";

/**
 * A read about the whole workspace, for a query function. A guest only has
 * the projects they were added to and the API answers 404 for the rest, so
 * for them the request is not sent and `forGuest` is the answer. When the
 * role can't be told, the request goes out: the API decides.
 */
export async function workspaceWideRead<T, G>(
  client: QueryClient,
  workspaceId: string,
  read: () => Promise<T>,
  forGuest: G,
): Promise<T | G> {
  if (await isGuestIn(client, workspaceId)) return forGuest;
  return read();
}

async function isGuestIn(client: QueryClient, workspaceId: string) {
  try {
    const userId = heldSession()?.user.id;
    if (!userId) return false;
    const mine = await client.ensureQueryData(
      myWorkspacePermissionsQuery(workspaceId, userId),
    );
    return isGuestRole(mine.role);
  } catch {
    return false;
  }
}
