import { z } from "../openapi";
import { MAX_IDLE_MINUTES, MIN_IDLE_MINUTES } from "./session";
import { BADGE_CODE_MAX_LENGTH } from "./tokens";

export const MAX_DEVICE_PROJECTS = 50;

export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const deviceIdParam = z.object({ id: z.string() });

const deviceName = z.string().trim().min(1).max(80).openapi({
  description: 'What people call the device, such as "Line 3 tablet"',
});
const deviceLocation = z.string().trim().max(120).nullable().openapi({
  description: 'Where it is, such as "Dock 2"; null for none',
});
const deviceProjects = z
  .array(z.string().min(1))
  .max(MAX_DEVICE_PROJECTS)
  .nullable()
  .openapi({
    description:
      "Limits the device to these projects of the workspace; null or empty for every project the person who unlocks can see",
  });

export const enrollDeviceBody = z.object({
  name: deviceName,
  location: deviceLocation.optional(),
  projectIds: deviceProjects.optional(),
});

export const updateDeviceBody = z
  .object({
    name: deviceName.optional(),
    location: deviceLocation.optional(),
    projectIds: deviceProjects.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");

export const updateSettingsBody = z.object({
  enabled: z.boolean().openapi({
    description:
      "Whether devices of this workspace can be unlocked; turning it off locks every device at once",
  }),
  pinRequired: z.boolean().openapi({
    description:
      "Asks members to set a PIN in their account settings; nobody is blocked without one",
  }),
  idleMinutes: z
    .number()
    .int()
    .min(MIN_IDLE_MINUTES)
    .max(MAX_IDLE_MINUTES)
    .openapi({ description: "Minutes without use before a device locks" }),
});

export const setPinBody = z.object({
  pin: z.string().min(1).max(32).openapi({
    description:
      "6 to 8 digits. Easily guessed PINs (one digit repeated, a run such as 123456, a repeated pair) are refused.",
  }),
});

export const setBadgeBody = z.object({
  badgeCode: z.string().trim().min(1).max(BADGE_CODE_MAX_LENGTH).openapi({
    description:
      "What the barcode or QR code on your badge contains. It only picks you on the lock screen; your PIN is still needed.",
  }),
});

export const badgeLookupBody = z.object({
  badgeCode: z.string().min(1).max(256),
});
