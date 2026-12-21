import { z } from "../openapi";
import { IDLE_LOCK_CHOICES } from "./settings";

// Request schemas of the workspace sign-in security routes (index.ts).

export const securityWorkspaceParam = z.object({
  workspaceId: z.string().min(1),
});

export const domainParam = z.object({
  workspaceId: z.string().min(1),
  domainId: z.string().min(1),
});

export const oauthAppParam = z.object({
  workspaceId: z.string().min(1),
  appId: z.string().min(1),
});

export const updateSecurityBody = z
  .strictObject({
    idleLockMinutes: z
      .number()
      .int()
      .refine(
        (value) => (IDLE_LOCK_CHOICES as readonly number[]).includes(value),
        { message: `Choose one of ${IDLE_LOCK_CHOICES.join(", ")} minutes` },
      )
      .nullable()
      .openapi({
        description: `Minutes without activity before the screen locks (${IDLE_LOCK_CHOICES.join(", ")}); null turns the idle lock off.`,
      }),
  })
  .openapi("UpdateWorkspaceSecurityInput");

export const addDomainBody = z
  .strictObject({
    domain: z.string().trim().min(3).max(253).openapi({
      description:
        "An email domain such as example.com. Stored in lower case (an international name in its ASCII form).",
    }),
  })
  .openapi("AddWorkspaceDomainInput");

export const updateDomainBody = z
  .strictObject({
    autoJoin: z.boolean().optional().openapi({
      description:
        "Add people whose verified email address is on this domain the next time they sign in. Only for a verified domain.",
    }),
    joinRole: z.enum(["member", "viewer"]).optional().openapi({
      description: "The role people get when they join this way.",
    }),
  })
  .openapi("UpdateWorkspaceDomainInput");

const appName = z.string().trim().min(1).max(80);
const redirectUris = z.array(z.string().trim().min(1).max(2048)).min(1).max(10);

export const createOAuthAppBody = z
  .strictObject({
    name: appName.openapi({
      description: "Shown to people on the consent page.",
    }),
    redirectUris: redirectUris.openapi({
      description:
        "Where the app may send people back to with a code: https addresses, http only for localhost, no # part.",
    }),
    allowWrite: z.boolean().default(false).openapi({
      description:
        "Whether the app may ask to make changes. People still choose on the consent page; without it every connection is read-only.",
    }),
  })
  .openapi("CreateOAuthAppInput");

export const updateOAuthAppBody = z
  .strictObject({
    name: appName.optional(),
    redirectUris: redirectUris.optional(),
    allowWrite: z.boolean().optional().openapi({
      description:
        "Turning it off ends the app's connections; people connect again read-only.",
    }),
    enabled: z.boolean().optional().openapi({
      description:
        "Off: the app can't sign anyone in or call the API, and its connections end.",
    }),
  })
  .openapi("UpdateOAuthAppInput", {
    description: "Send what changes.",
  });
