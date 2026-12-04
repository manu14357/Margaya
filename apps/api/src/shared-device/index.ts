import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  sharedDeviceSessionTable,
  sharedDeviceTable,
  workspaceTable,
} from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { perIpLimit } from "../public-board/gate";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { requireUserSession } from "../utils/require-user-session";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { deviceAccess, requireFreshSession } from "./access";
import {
  createSetupLink,
  enrollDevice,
  listDevices,
  revokeDevice,
  updateDevice,
  updateSettings,
} from "./devices";
import {
  lockScreenPeople,
  pinStatus,
  removeBadge,
  removePin,
  setBadge,
  setPin,
} from "./pins";
import {
  sharedDeviceBadgeMatchSchema,
  sharedDeviceListSchema,
  sharedDeviceLockScreenSchema,
  sharedDevicePinStatusSchema,
  sharedDeviceSchema,
  sharedDeviceSessionSchema,
  sharedDeviceSettingsSchema,
  sharedDeviceSetupLinkSchema,
} from "./response";
import {
  badgeLookupBody,
  deviceIdParam,
  enrollDeviceBody,
  setBadgeBody,
  setPinBody,
  updateDeviceBody,
  updateSettingsBody,
  workspaceIdParam,
} from "./schema";
import { readDeviceSecret } from "./session";
import { sharedDeviceSettings } from "./settings";
import { findEnrolledDevice, findPersonByBadge } from "./unlock";

// Shared devices (rank 11 of the frontline work): a tablet at a line or dock
// stays enrolled in one workspace; people unlock it as themselves with a
// short PIN, so everything they do stays theirs. Unlocking, setting the
// device up and leaving device mode are Better Auth routes, since they set
// cookies (auth-plugin.ts). Here: the admin's list and policy, a member's own
// PIN, the lock screen, and what an unlocked device needs to know.

const TAGS = ["Shared devices"];
const ADMIN_NOTE =
  " Needs a signed-in session with workspace:manage_settings; API keys, MCP or A2A connections and shared devices are refused.";
const FRESH_NOTE =
  " The session must have signed in within the last hour (403 otherwise).";
const OWN_NOTE =
  " Your own account only; needs a signed-in session (API keys, connections and shared devices are refused).";

const sessionOrForbidden = errorResponse(
  "An API key, connection or shared device instead of a user session, or missing workspace:manage_settings",
);

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const adminWorkspace = [
  requireUserSession,
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
] as const;

const adminDevice = [
  requireUserSession,
  deviceAccess(),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
] as const;

const listRoute = createRoute({
  method: "get",
  operationId: "listSharedDevices",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List a workspace's shared devices",
  description: `The workspace's shared-device policy and its devices, oldest first, with when each was last used and how many people are unlocked on it. Device credentials and setup codes are never returned.${ADMIN_NOTE}`,
  middleware: [...adminWorkspace] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("Policy and devices", sharedDeviceListSchema),
    403: sessionOrForbidden,
  },
});

const settingsRoute = createRoute({
  method: "put",
  operationId: "updateSharedDeviceSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the shared-device policy",
  description: `Turns shared devices on or off for the workspace, asks members to set a PIN, and sets how many idle minutes lock a device (1 to 60, default 2). Turning it off locks every device of the workspace at once.${ADMIN_NOTE}`,
  middleware: [...adminWorkspace] as const,
  request: { params: workspaceIdParam, body: jsonBody(updateSettingsBody) },
  responses: {
    200: jsonResponse("The new policy", sharedDeviceSettingsSchema),
    400: errorResponse("Invalid settings"),
    403: sessionOrForbidden,
  },
});

const enrollRoute = createRoute({
  method: "post",
  operationId: "enrollSharedDevice",
  path: "/workspace/{workspaceId}/devices",
  tags: TAGS,
  summary: "Add a shared device",
  description: `Adds a device and returns a one-time setup code, valid for 15 minutes. Opening the setup link on the tablet turns that browser into the device and signs out whoever was signed in there.${ADMIN_NOTE}${FRESH_NOTE}`,
  middleware: [...adminWorkspace, requireFreshSession] as const,
  request: { params: workspaceIdParam, body: jsonBody(enrollDeviceBody) },
  responses: {
    200: jsonResponse(
      "The device and its setup code, shown once",
      sharedDeviceSetupLinkSchema,
    ),
    400: errorResponse("Invalid name, location or projects"),
    403: errorResponse(
      "Not a fresh user session, or missing workspace:manage_settings",
    ),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateSharedDevice",
  path: "/{id}",
  tags: TAGS,
  summary: "Rename, move or re-scope a shared device",
  description: `Changes a device's name, location or project limit. A new project limit applies to the people unlocked on it from their next request.${ADMIN_NOTE}`,
  middleware: [...adminDevice] as const,
  request: { params: deviceIdParam, body: jsonBody(updateDeviceBody) },
  responses: {
    200: jsonResponse("The device", sharedDeviceSchema),
    400: errorResponse("Invalid name, location or projects"),
    403: sessionOrForbidden,
    404: errorResponse("Unknown device, or one in another workspace"),
  },
});

const setupLinkRoute = createRoute({
  method: "post",
  operationId: "createSharedDeviceSetupLink",
  path: "/{id}/setup-link",
  tags: TAGS,
  summary: "Make a new setup link for a shared device",
  description: `To set a device up again (a new tablet, a cleared browser). The device's current credential keeps working until the new link is used; then it stops, and everyone unlocked on the old one is locked.${ADMIN_NOTE}${FRESH_NOTE}`,
  middleware: [...adminDevice, requireFreshSession] as const,
  request: { params: deviceIdParam },
  responses: {
    200: jsonResponse(
      "The device and its setup code, shown once",
      sharedDeviceSetupLinkSchema,
    ),
    403: errorResponse(
      "Not a fresh user session, or missing workspace:manage_settings",
    ),
    404: errorResponse("Unknown device, or one in another workspace"),
  },
});

const revokeRoute = createRoute({
  method: "delete",
  operationId: "revokeSharedDevice",
  path: "/{id}",
  tags: TAGS,
  summary: "Revoke a shared device",
  description: `Deletes the device and its credential. Everyone unlocked on it is locked at once and their live connections close; the tablet shows that it is no longer set up.${ADMIN_NOTE}`,
  middleware: [...adminDevice] as const,
  request: { params: deviceIdParam },
  responses: {
    200: jsonResponse(
      "The revoked device's id",
      sharedDeviceSchema.pick({ id: true }),
    ),
    403: sessionOrForbidden,
    404: errorResponse("Unknown device, or one in another workspace"),
  },
});

// Each PIN change runs the password hasher: bounded per person.
const pinWriteLimit = createRateLimiter({
  name: "shared-device-pin-write",
  windowSeconds: 60,
  max: 10,
});

const pinLimited = async (
  c: { get: (key: "userId") => string },
  next: () => Promise<void>,
) => {
  await enforceRateLimits([[pinWriteLimit, c.get("userId")]]);
  return next();
};

const pinStatusRoute = createRoute({
  method: "get",
  operationId: "getSharedDevicePin",
  path: "/pin",
  tags: TAGS,
  summary: "Your shared-device PIN",
  description: `Whether you have a PIN and a badge code, and which of your workspaces use shared devices or ask for a PIN. The PIN and badge code themselves are never returned.${OWN_NOTE}`,
  middleware: [requireUserSession] as const,
  responses: {
    200: jsonResponse("Your PIN status", sharedDevicePinStatusSchema),
    403: errorResponse("Not a user session"),
  },
});

const setPinRoute = createRoute({
  method: "put",
  operationId: "setSharedDevicePin",
  path: "/pin",
  tags: TAGS,
  summary: "Set your shared-device PIN",
  description: `Sets or changes your PIN (6 to 8 digits; easily guessed ones are refused). It is stored with the same hashing as passwords and never shown again. Changing it locks every shared device you are unlocked on.${OWN_NOTE}`,
  middleware: [requireUserSession, pinLimited] as const,
  request: { body: jsonBody(setPinBody) },
  responses: {
    200: jsonResponse("Your PIN status", sharedDevicePinStatusSchema),
    400: errorResponse("Not 6 to 8 digits, or too easy to guess"),
    403: errorResponse("Not a user session"),
    429: errorResponse("Too many changes; see Retry-After"),
  },
});

const removePinRoute = createRoute({
  method: "delete",
  operationId: "removeSharedDevicePin",
  path: "/pin",
  tags: TAGS,
  summary: "Remove your shared-device PIN",
  description: `Removes your PIN and badge code. You disappear from lock screens, and every shared device you are unlocked on locks.${OWN_NOTE}`,
  middleware: [requireUserSession] as const,
  responses: {
    200: jsonResponse("Your PIN status", sharedDevicePinStatusSchema),
    403: errorResponse("Not a user session"),
  },
});

const setBadgeRoute = createRoute({
  method: "put",
  operationId: "setSharedDeviceBadge",
  path: "/pin/badge",
  tags: TAGS,
  summary: "Set your badge code",
  description: `Stores what your badge's barcode or QR code contains (keyed hash only), so scanning it on a lock screen picks you. A badge never unlocks anything alone: your PIN is still asked for. Needs a PIN first.${OWN_NOTE}`,
  middleware: [requireUserSession, pinLimited] as const,
  request: { body: jsonBody(setBadgeBody) },
  responses: {
    200: jsonResponse("Your PIN status", sharedDevicePinStatusSchema),
    400: errorResponse("Invalid badge code"),
    403: errorResponse("Not a user session"),
    409: errorResponse("No PIN yet"),
  },
});

const removeBadgeRoute = createRoute({
  method: "delete",
  operationId: "removeSharedDeviceBadge",
  path: "/pin/badge",
  tags: TAGS,
  summary: "Remove your badge code",
  description: `Forgets your badge code; your PIN stays.${OWN_NOTE}`,
  middleware: [requireUserSession] as const,
  responses: {
    200: jsonResponse("Your PIN status", sharedDevicePinStatusSchema),
    403: errorResponse("Not a user session"),
  },
});

const sessionRoute = createRoute({
  method: "get",
  operationId: "getSharedDeviceSession",
  path: "/session",
  tags: TAGS,
  summary: "The shared device you are unlocked on",
  description:
    "For a session opened on a shared device: the device, its workspace and projects, and when it locks. Any other caller gets 404. Each call counts as use, so the device stays unlocked while someone works on it.",
  responses: {
    200: jsonResponse("The device session", sharedDeviceSessionSchema),
    404: errorResponse("Not a shared-device session"),
  },
});

// Literal paths (/pin, /session) before /{id}, which would capture them.
const sharedDevice = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(pinStatusRoute, async (c) =>
    c.json(await pinStatus(c.get("userId")), 200),
  )
  .openapi(setPinRoute, async (c) =>
    c.json(await setPin(c.get("userId"), c.req.valid("json").pin), 200),
  )
  .openapi(removePinRoute, async (c) =>
    c.json(await removePin(c.get("userId")), 200),
  )
  .openapi(setBadgeRoute, async (c) =>
    c.json(await setBadge(c.get("userId"), c.req.valid("json").badgeCode), 200),
  )
  .openapi(removeBadgeRoute, async (c) =>
    c.json(await removeBadge(c.get("userId")), 200),
  )
  .openapi(sessionRoute, async (c) => {
    const device = c.get("apiKey")?.sharedDevice;
    const sessionId = c.get("session")?.id;
    if (!device || !sessionId) {
      throw new HTTPException(404, { message: "Not a shared-device session" });
    }
    const [[link], settings] = await Promise.all([
      db
        .select({
          expiresAt: sharedDeviceSessionTable.expiresAt,
          location: sharedDeviceTable.location,
        })
        .from(sharedDeviceSessionTable)
        .innerJoin(
          sharedDeviceTable,
          eq(sharedDeviceTable.id, sharedDeviceSessionTable.deviceId),
        )
        .where(eq(sharedDeviceSessionTable.sessionId, sessionId))
        .limit(1),
      sharedDeviceSettings(device.workspaceId),
    ]);
    if (!link) {
      throw new HTTPException(404, { message: "Not a shared-device session" });
    }
    c.header("Cache-Control", "no-store");
    return c.json(
      {
        device: { id: device.id, name: device.name, location: link.location },
        workspaceId: device.workspaceId,
        projectIds: device.projectIds,
        idleMinutes: settings.idleMinutes,
        expiresAt: link.expiresAt,
      },
      200,
    );
  })
  .openapi(listRoute, async (c) =>
    c.json(await listDevices(c.get("workspaceId")), 200),
  )
  .openapi(settingsRoute, async (c) =>
    c.json(
      await updateSettings(c.get("workspaceId"), c.req.valid("json")),
      200,
    ),
  )
  .openapi(enrollRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await enrollDevice(
        c.get("workspaceId"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    );
  })
  .openapi(updateRoute, async (c) =>
    c.json(
      await updateDevice(c.req.valid("param").id, c.req.valid("json")),
      200,
    ),
  )
  .openapi(setupLinkRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await createSetupLink(c.req.valid("param").id), 200);
  })
  .openapi(revokeRoute, async (c) =>
    c.json(await revokeDevice(c.req.valid("param").id), 200),
  );

export default sharedDevice;

// The lock screen. These run before the app-wide auth middleware: the
// device's own cookie is the credential, and they answer nothing without it.

const lockScreenLimit = createRateLimiter({
  name: "shared-device-lock-screen",
  windowSeconds: 60,
  max: 120,
});
const badgeLimit = createRateLimiter({
  name: "shared-device-badge",
  windowSeconds: 60,
  max: 30,
});

const notEnrolled = () =>
  new HTTPException(401, { message: "This device is not set up" });

async function enrolledDevice(headers: Headers) {
  const device = await findEnrolledDevice(readDeviceSecret(headers));
  if (!device) throw notEnrolled();
  return device;
}

const lockScreenRoute = createRoute({
  method: "get",
  operationId: "getSharedDeviceLockScreen",
  path: "/",
  tags: TAGS,
  summary: "A shared device's lock screen",
  description:
    "For an enrolled device's browser (its device cookie is the credential): the device, its workspace's name, whether unlocking is on, the idle minutes, and the members who set a PIN, by name only. Any other caller gets 401.",
  security: [],
  middleware: [perIpLimit(lockScreenLimit)] as const,
  responses: {
    200: jsonResponse("The lock screen", sharedDeviceLockScreenSchema),
    401: errorResponse("This browser is not an enrolled device"),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

const badgeRoute = createRoute({
  method: "post",
  operationId: "findSharedDeviceBadge",
  path: "/badge",
  tags: TAGS,
  summary: "Find who a badge belongs to",
  description:
    "On an enrolled device: the member of its workspace whose badge code this is, to pick them on the lock screen. It unlocks nothing; the person's PIN is still needed. 404 when no single member matches.",
  security: [],
  request: { body: jsonBody(badgeLookupBody) },
  responses: {
    200: jsonResponse("The person", sharedDeviceBadgeMatchSchema),
    401: errorResponse("This browser is not an enrolled device"),
    404: errorResponse("No single member of the workspace has this badge"),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

export const sharedDeviceLockScreen = apiRouter()
  .openapi(lockScreenRoute, async (c) => {
    const device = await enrolledDevice(c.req.raw.headers);
    const [[workspace], settings, people] = await Promise.all([
      db
        .select({ name: workspaceTable.name })
        .from(workspaceTable)
        .where(eq(workspaceTable.id, device.workspaceId))
        .limit(1),
      sharedDeviceSettings(device.workspaceId),
      lockScreenPeople(device.workspaceId),
    ]);
    c.header("Cache-Control", "no-store");
    return c.json(
      {
        device: {
          id: device.id,
          name: device.name,
          location: device.location,
          workspaceId: device.workspaceId,
          workspaceName: workspace?.name ?? "",
          projectIds: device.projectIds,
        },
        enabled: settings.enabled,
        idleMinutes: settings.idleMinutes,
        people: settings.enabled ? people : [],
      },
      200,
    );
  })
  .openapi(badgeRoute, async (c) => {
    const device = await enrolledDevice(c.req.raw.headers);
    await enforceRateLimits([[badgeLimit, device.id]]);
    const settings = await sharedDeviceSettings(device.workspaceId);
    const person = settings.enabled
      ? await findPersonByBadge(
          device.workspaceId,
          c.req.valid("json").badgeCode,
        )
      : null;
    if (!person) throw new HTTPException(404, { message: "No match" });
    c.header("Cache-Control", "no-store");
    return c.json({ person }, 200);
  });
