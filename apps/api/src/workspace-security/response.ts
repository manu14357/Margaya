import { z } from "../openapi";

// Times are ISO strings, as the controllers write them.
const responseTimestamp = z.string().openapi({ format: "date-time" });
const nullableResponseTimestamp = responseTimestamp.nullable();

export const workspaceSecuritySchema = z
  .object({
    idleLockMinutes: z.number().int().nullable().openapi({
      description:
        "Minutes without activity before every tab of the workspace locks and asks for the password or a passkey; null: never.",
    }),
    updatedAt: nullableResponseTimestamp,
  })
  .openapi("WorkspaceSecurity");

export const workspaceDomainSchema = z
  .object({
    id: z.string(),
    domain: z.string(),
    status: z.enum(["pending", "verified"]),
    recordName: z.string().openapi({
      description: "The DNS name of the TXT record that proves the domain.",
    }),
    recordValue: z.string().openapi({
      description: "The TXT record's value.",
    }),
    verifiedAt: nullableResponseTimestamp,
    lastCheckedAt: nullableResponseTimestamp,
    lastCheckError: z.enum(["NOT_FOUND", "MISMATCH", "DNS_ERROR"]).nullable(),
    autoJoin: z.boolean(),
    joinRole: z.enum(["member", "viewer"]),
    singleSignOn: z.boolean().openapi({
      description:
        "A single sign-on connection of this server covers the domain, so its people sign in through it.",
    }),
    createdAt: responseTimestamp,
  })
  .openapi("WorkspaceDomain");

export const workspaceDomainListSchema = z
  .object({ domains: z.array(workspaceDomainSchema) })
  .openapi("WorkspaceDomainList");

export const deletedRecordSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedWorkspaceSecurityRecord");

export const oauthAppSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    clientId: z.string(),
    secretPreview: z.string().openapi({
      description: "The secret's last four characters.",
    }),
    redirectUris: z.array(z.string()),
    allowWrite: z.boolean(),
    enabled: z.boolean(),
    connections: z.number().int().openapi({
      description: "People with a live connection to the app.",
    }),
    lastUsedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("OAuthApp");

export const oauthAppListSchema = z
  .object({ apps: z.array(oauthAppSchema) })
  .openapi("OAuthAppList");

export const oauthAppWithSecretSchema = z
  .object({
    app: oauthAppSchema,
    clientSecret: z.string().openapi({
      description: "Shown this once; only a hash is kept.",
    }),
  })
  .openapi("OAuthAppWithSecret");
