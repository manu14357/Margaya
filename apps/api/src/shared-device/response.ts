import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const sharedDeviceSettingsSchema = z
  .object({
    enabled: z.boolean(),
    pinRequired: z.boolean(),
    idleMinutes: z.number().int(),
  })
  .openapi("SharedDeviceSettings");

export const sharedDeviceSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    location: z.string().nullable(),
    projectIds: z.array(z.string()).nullable(),
    enrolled: z.boolean().openapi({
      description:
        "Whether a browser has used the setup link and holds the device credential",
    }),
    setupExpiresAt: nullableResponseTimestamp.openapi({
      description: "When the open setup link stops working, if there is one",
    }),
    activeSessions: z.number().int().openapi({
      description: "People unlocked on the device right now",
    }),
    createdAt: responseTimestamp,
    enrolledAt: nullableResponseTimestamp,
    lastUsedAt: nullableResponseTimestamp,
  })
  .openapi("SharedDevice");

export const sharedDeviceListSchema = z
  .object({
    settings: sharedDeviceSettingsSchema,
    devices: z.array(sharedDeviceSchema),
  })
  .openapi("SharedDeviceList");

export const sharedDeviceSetupLinkSchema = z
  .object({
    device: sharedDeviceSchema,
    setupCode: z.string().openapi({
      description:
        "The one-time code for the device's setup link. Shown only now; only a hash is stored. The web app opens it at /shared-device/setup#code=<setupCode>.",
    }),
    setupExpiresAt: responseTimestamp,
  })
  .openapi("SharedDeviceSetupLink");

export const sharedDevicePinStatusSchema = z
  .object({
    hasPin: z.boolean(),
    hasBadge: z.boolean(),
    updatedAt: nullableResponseTimestamp,
    requiredBy: z
      .array(z.object({ id: z.string(), name: z.string() }))
      .openapi({
        description:
          "Your workspaces that use shared devices and ask members to set a PIN",
      }),
    usedBy: z.array(z.object({ id: z.string(), name: z.string() })).openapi({
      description: "Your workspaces that use shared devices",
    }),
  })
  .openapi("SharedDevicePinStatus");

export const sharedDeviceLockScreenSchema = z
  .object({
    device: z.object({
      id: z.string(),
      name: z.string(),
      location: z.string().nullable(),
      workspaceId: z.string(),
      workspaceName: z.string(),
      projectIds: z.array(z.string()).nullable(),
    }),
    enabled: z.boolean(),
    idleMinutes: z.number().int(),
    people: z.array(z.object({ id: z.string(), name: z.string() })).openapi({
      description:
        "Members of the workspace who set a PIN, by name; no addresses or pictures",
    }),
  })
  .openapi("SharedDeviceLockScreen");

export const sharedDeviceBadgeMatchSchema = z
  .object({ person: z.object({ id: z.string(), name: z.string() }) })
  .openapi("SharedDeviceBadgeMatch");

export const sharedDeviceSessionSchema = z
  .object({
    device: z.object({
      id: z.string(),
      name: z.string(),
      location: z.string().nullable(),
    }),
    workspaceId: z.string(),
    projectIds: z.array(z.string()).nullable(),
    idleMinutes: z.number().int(),
    expiresAt: responseTimestamp,
  })
  .openapi("SharedDeviceSession");
