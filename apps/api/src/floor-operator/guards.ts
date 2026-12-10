import { APIError } from "better-auth/api";
import { isWorkspaceManagerRole } from "../project/visibility";
import { isDeviceSessionToken } from "../shared-device/tokens";
import { isFloorOperator, isFloorOperatorAddress } from "./identity";

// Better Auth guards for floor operators. An operator's only way in is a
// PIN on an enrolled shared device of their workspace, which opens a device
// session (its token carries the device-session prefix; only the unlock
// route mints one). Every other session (password, email link or code,
// provider, passkey, SSO, desktop or MCP sign-in, impersonation) is refused
// before it exists, so an operator never reaches the normal web app, account
// settings, API keys, MCP or OAuth. Operators join and leave only through
// Workspace settings → Shared devices (floor-operator/operators.ts).

/** session.create.before: operators only ever get a device session. */
export async function refuseFloorOperatorSession(session: {
  userId?: string;
  token?: string;
}) {
  if (isDeviceSessionToken(session.token)) return;
  if (await isFloorOperator(session.userId)) {
    throw new APIError("FORBIDDEN", {
      message: "Floor operators sign in on a shared device with their PIN",
    });
  }
}

/** beforeCreateInvitation: an operator's address is never invited. */
export async function refuseFloorOperatorInvitation(
  email: string | null | undefined,
) {
  if (await isFloorOperatorAddress(email)) {
    throw new APIError("BAD_REQUEST", {
      message: "Floor operators can't be invited",
    });
  }
}

/** beforeAddMember: operators belong to the one workspace that made them. */
export async function refuseFloorOperatorMember(
  userId: string | null | undefined,
) {
  if (await isFloorOperator(userId)) {
    throw new APIError("BAD_REQUEST", {
      message: "Manage floor operators in workspace settings → Shared devices",
    });
  }
}

/** beforeUpdateMemberRole: an operator never becomes an owner or admin. */
export async function refuseFloorOperatorManagerRole(
  userId: string | null | undefined,
  role: string,
) {
  if (isWorkspaceManagerRole(role) && (await isFloorOperator(userId))) {
    throw new APIError("BAD_REQUEST", {
      message: "Floor operators can't be owners or admins",
    });
  }
}
