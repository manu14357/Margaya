import { z } from "../openapi";
import { userPreferencesShape } from "./schema";

export const avatarSchema = z
  .object({
    id: z.string(),
    url: z.string().openapi({
      description:
        "Public URL for the stored avatar, served from /api/user/avatar/{id}.",
    }),
    size: z.number().openapi({ description: "Decoded size in bytes." }),
  })
  .openapi("UserAvatar");

export const avatarDeletedSchema = z
  .object({
    deleted: z.boolean().openapi({
      description: "False when the user had no uploaded avatar to remove.",
    }),
  })
  .openapi("UserAvatarDeleted");

export const userSessionSchema = z
  .object({
    id: z.string(),
    userAgent: z.string().nullable().openapi({
      description: "The browser's user agent when the session started.",
    }),
    ipAddress: z.string().nullable().openapi({
      description: "The client IP when the session started, if known.",
    }),
    createdAt: z.string().openapi({ description: "When the session started." }),
    lastActiveAt: z.string().openapi({
      description:
        "When the session was last refreshed. Sessions refresh about once a day of use, so this is approximate.",
    }),
    expiresAt: z.string(),
    current: z.boolean().openapi({
      description: "True for the session that made this request.",
    }),
  })
  .openapi("UserSession");

export const connectedAppSchema = z
  .object({
    id: z.string(),
    clientName: z.string().nullable().openapi({
      description: "The name the app gave for itself.",
    }),
    clientHost: z.string().nullable().openapi({
      description:
        "The host that published the app's metadata document. Null for an app that registered itself: nobody checked its name.",
    }),
    resource: z.enum(["mcp", "a2a", "app"]).openapi({
      description:
        "The endpoint the connection works at: mcp, a2a, or app (a workspace's OAuth app, which reaches the REST API inside its workspace only).",
    }),
    write: z.boolean().openapi({
      description: "False for a read-only connection.",
    }),
    createdAt: z.string().openapi({ description: "When it was approved." }),
    lastUsedAt: z.string().nullable().openapi({
      description: "When the app last used it, to the minute.",
    }),
    expiresAt: z.string().openapi({
      description: "When it ends unless it is approved again.",
    }),
  })
  .openapi("ConnectedApp");

export const accountSecuritySchema = z
  .object({
    hasPassword: z.boolean().openapi({
      description:
        "Whether the account can sign in with a password (and so change it).",
    }),
    twoFactorEnabled: z.boolean().openapi({
      description:
        "Whether password sign-in asks for an authenticator code (TOTP).",
    }),
    twoFactorRequired: z.boolean().openapi({
      description:
        "Whether this server requires two-factor of this account. If it isn't on yet, every other request answers 403 with code TWO_FACTOR_REQUIRED until it is.",
    }),
    sessions: z.array(userSessionSchema).openapi({
      description: "Active sessions, most recently active first.",
    }),
    connections: z.array(connectedAppSchema).openapi({
      description:
        "Apps connected over MCP or A2A, newest first. Their tokens are never returned.",
    }),
  })
  .openapi("AccountSecurity");

export const sessionRevokedSchema = z
  .object({ revoked: z.literal(true) })
  .openapi("UserSessionRevoked");

export const passwordConfirmedSchema = z
  .object({
    reauthenticatedUntil: z.string().openapi({
      description: "Until when this session counts as recent (ISO 8601).",
    }),
  })
  .openapi("PasswordConfirmed");

export const connectionRevokedSchema = z
  .object({ revoked: z.literal(true) })
  .openapi("ConnectedAppRevoked");

export const userTimezoneSchema = z
  .object({
    timezone: z.string().nullable().openapi({
      description:
        "The user's IANA time zone, or null when not chosen (the server uses UTC).",
    }),
  })
  .openapi("UserTimezone");

export const userPreferencesSchema = z
  .object({
    preferences: z.object(userPreferencesShape).partial().nullable().openapi({
      description:
        "The stored preferences, or null when the user never saved any. Missing keys use the client's defaults.",
    }),
  })
  .openapi("UserPreferences");
