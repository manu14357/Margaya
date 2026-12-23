import {
  type BetterAuthPlugin,
  type GenericEndpointContext,
  HIDE_METADATA,
} from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  getSessionFromCtx,
} from "better-auth/api";
import { deleteSessionCookie, setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import { sharedDeviceSessionTable } from "../database/schema";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  DEVICE_SESSION_MAX_MS,
  deviceCookieName,
  endSession,
  endSharedDeviceSessions,
  readDeviceSecret,
  setDeviceCookie,
} from "./session";
import { newDeviceSessionToken } from "./tokens";
import { attemptUnlock, redeemSetupCode, type UnlockRefusal } from "./unlock";

// The Better Auth side of shared devices: only these routes set cookies.
//   POST /shared-device/redeem  a setup link's code for the device cookie
//   POST /shared-device/unlock  a PIN for a person's device session
//   POST /shared-device/forget  drops the device cookie from this browser
// They take cookies only: a Bearer header is refused, so no script or other
// client can turn a device into a session it holds itself.

// Browsers keep a cookie at most 400 days; the device keeps its credential
// until an admin revokes it.
const DEVICE_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

const MESSAGES: Record<UnlockRefusal["code"], string> = {
  NOT_ENROLLED: "This device is not enrolled.",
  TURNED_OFF: "Shared devices are turned off for this workspace.",
  WRONG_PIN: "That PIN doesn't match.",
  LOCKED_OUT: "Too many tries. Wait a moment and try again.",
  TWO_FACTOR_SETUP_NEEDED:
    "Set up two-factor authentication on your account before using a shared device.",
};

const API_STATUS = {
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  429: "TOO_MANY_REQUESTS",
} as const;

function deviceCookie(ctx: Pick<GenericEndpointContext, "context">) {
  return ctx.context.createAuthCookie("shared_device", {
    maxAge: DEVICE_COOKIE_MAX_AGE,
  });
}

function refuseBearer(ctx: GenericEndpointContext) {
  if (ctx.headers?.get("authorization")) throw new APIError("UNAUTHORIZED");
}

/** Ends the session this browser holds, whoever's it is. */
async function endCurrentSession(ctx: GenericEndpointContext) {
  const current = await getSessionFromCtx(ctx, { disableRefresh: true }).catch(
    () => null,
  );
  if (current?.session) {
    await endSession(current.session.id, current.session.userId);
  }
  return current;
}

export const sharedDeviceAuth = () =>
  ({
    id: "shared-device",
    init(context) {
      setDeviceCookie(
        context.createAuthCookie("shared_device", {
          maxAge: DEVICE_COOKIE_MAX_AGE,
        }),
      );
    },
    endpoints: {
      redeemSharedDeviceLink: createAuthEndpoint(
        "/shared-device/redeem",
        {
          method: "POST",
          body: z.object({ code: z.string().min(1).max(128) }),
          metadata: HIDE_METADATA,
        },
        async (ctx) => {
          refuseBearer(ctx);
          ctx.setHeader("Cache-Control", "no-store");
          const redeemed = await redeemSetupCode(ctx.body.code);
          if (!redeemed) {
            throw new APIError("BAD_REQUEST", {
              message: "This setup link is invalid, used or expired.",
              code: "INVALID_SETUP_LINK",
            });
          }
          // This browser becomes the device: whoever was signed in here
          // (usually the admin setting it up) is signed out.
          if (await endCurrentSession(ctx)) deleteSessionCookie(ctx);
          const cookie = deviceCookie(ctx);
          ctx.setCookie(cookie.name, redeemed.secret, cookie.attributes);
          return ctx.json({
            device: {
              id: redeemed.device.id,
              name: redeemed.device.name,
              workspaceId: redeemed.device.workspaceId,
            },
          });
        },
      ),
      unlockSharedDevice: createAuthEndpoint(
        "/shared-device/unlock",
        {
          method: "POST",
          body: z
            .object({
              userId: z.string().min(1).max(128).optional(),
              badgeCode: z.string().min(1).max(256).optional(),
              pin: z.string().min(1).max(32),
            })
            .refine(
              (body) => Boolean(body.userId) !== Boolean(body.badgeCode),
              "Give a person or a badge code",
            ),
          metadata: HIDE_METADATA,
        },
        async (ctx) => {
          refuseBearer(ctx);
          ctx.setHeader("Cache-Control", "no-store");
          const headers = ctx.headers ?? new Headers();
          const result = await attemptUnlock({
            secret: readDeviceSecret(headers),
            userId: ctx.body.userId,
            badgeCode: ctx.body.badgeCode,
            pin: ctx.body.pin,
          });
          if (!result.ok) {
            throw new APIError(
              API_STATUS[result.status],
              { message: MESSAGES[result.code], code: result.code },
              result.retryAfterSeconds
                ? { "Retry-After": String(result.retryAfterSeconds) }
                : undefined,
            );
          }
          const { device, person } = result;

          // Switching person: whoever was unlocked here is locked, and the
          // person's own earlier session on this device ends too.
          await endCurrentSession(ctx);
          await endSharedDeviceSessions({
            deviceId: device.id,
            userId: person.id,
          });

          const expiresAt = new Date(Date.now() + DEVICE_SESSION_MAX_MS);
          const session = await ctx.context.internalAdapter.createSession(
            person.id,
            true,
            {
              token: newDeviceSessionToken(),
              expiresAt,
              activeOrganizationId: device.workspaceId,
            },
            true,
          );
          const user = session
            ? await ctx.context.internalAdapter.findUserById(person.id)
            : null;
          if (!session || !user) {
            throw new APIError("INTERNAL_SERVER_ERROR", {
              message: "Couldn't start a session.",
            });
          }
          try {
            await db.insert(sharedDeviceSessionTable).values({
              sessionId: session.id,
              deviceId: device.id,
              userId: person.id,
              workspaceId: device.workspaceId,
              lastSeenAt: new Date(),
              expiresAt,
            });
          } catch (error) {
            await endSession(session.id, person.id);
            throw error;
          }
          // A browser-session cookie: closing the browser locks the device.
          await setSessionCookie(ctx, { session, user }, true);
          await recordAudit({
            workspaceId: device.workspaceId,
            action: "shared_device.unlocked",
            target: {
              type: "shared_device",
              id: device.id,
              label: device.name,
            },
            actor: { userId: person.id },
          });
          const onlyProject =
            device.projectIds?.length === 1 ? device.projectIds[0] : null;
          return ctx.json({
            user: { id: person.id, name: person.name },
            workspaceId: device.workspaceId,
            projectId: onlyProject ?? null,
            // The device opens on the shop floor where there is one.
            floor: await isWorkspaceAppEnabled(
              device.workspaceId,
              "production",
            ),
          });
        },
      ),
      forgetSharedDevice: createAuthEndpoint(
        "/shared-device/forget",
        { method: "POST", metadata: HIDE_METADATA },
        async (ctx) => {
          refuseBearer(ctx);
          ctx.setHeader("Cache-Control", "no-store");
          await endCurrentSession(ctx);
          deleteSessionCookie(ctx);
          const cookie = deviceCookie(ctx);
          ctx.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 });
          return ctx.json({ success: true });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;

export { deviceCookieName };
