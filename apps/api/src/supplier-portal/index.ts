import type { Context } from "hono";
import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  z,
} from "../openapi";
import { requestLocale } from "../project-template/create";
import { requirePurchasingApp } from "../purchasing/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  disablePortalAccount,
  enablePortalAccount,
  invitePortalContact,
  listPortalAccounts,
  resendPortalInvite,
  signOutPortalAccount,
} from "./accounts";
import {
  countPortalAccounts,
  loadPortalSettings,
  updatePortalSettings,
} from "./settings";
import { ACCOUNT_NOT_FOUND } from "./types";
import "./subscribers";

// Supplier portal accounts as the workspace manages them. Chained onto the
// Purchasing router, so mounted under /purchasing. Reading needs
// supplier:read; inviting, turning off and on and signing out need
// supplier:approve, because an account lets someone outside see every order
// sent to that supplier. The switch needs workspace:manage_settings.

const TAGS = ["Purchasing"];
const APP_OFF = "the Purchasing app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePurchasingApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`Missing ${permission}, or ${APP_OFF}`);

const workspaceParam = z.object({ workspaceId: z.string() });
const supplierParam = workspaceParam.extend({ supplierId: z.string() });
const accountParam = workspaceParam.extend({ accountId: z.string() });

const accountSchema = z
  .object({
    id: z.string(),
    supplierId: z.string(),
    contactId: z.string(),
    contactName: z.string(),
    email: z.string(),
    status: z.enum(["invited", "active", "disabled"]),
    invitedAt: nullableResponseTimestamp,
    inviteExpiresAt: nullableResponseTimestamp.openapi({
      description: "Null when no invite can be used now",
    }),
    activatedAt: nullableResponseTimestamp,
    lastSignInAt: nullableResponseTimestamp,
    lockedUntil: nullableResponseTimestamp.openapi({
      description: "Set while wrong passwords keep it from signing in",
    }),
    disabledAt: nullableResponseTimestamp,
    sessions: z.number().int().openapi({
      description: "Browsers signed in now",
    }),
  })
  .openapi("SupplierPortalAccount");

const inviteSchema = z
  .object({
    account: accountSchema,
    inviteUrl: z.string().openapi({
      description:
        "Shown once: the page where the contact chooses a password. It can't be read back",
    }),
    inviteExpiresAt: z.string(),
    emailed: z.boolean().openapi({
      description: "False when this server can't send email",
    }),
  })
  .openapi("SupplierPortalInviteResult");

const settingsSchema = z
  .object({
    enabled: z.boolean(),
    accounts: z.object({ active: z.number().int(), invited: z.number().int() }),
  })
  .openapi("SupplierPortalSettings");

const localeField = z.string().max(35).nullish().openapi({
  description: "The invite email's language; else yours",
});

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getSupplierPortalSettings",
  path: "/{workspaceId}/supplier-portal/settings",
  tags: TAGS,
  summary: "Get the supplier portal setting",
  description:
    "Whether supplier contacts may sign in to the supplier portal, and how many accounts there are. It starts off.",
  middleware: access({ supplier: ["read"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The setting", settingsSchema),
    403: denied("supplier:read"),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierPortalSettings",
  path: "/{workspaceId}/supplier-portal/settings",
  tags: TAGS,
  summary: "Turn the supplier portal on or off",
  description:
    "Turning it off ends every portal session at once and refuses sign-ins; accounts stay. Needs workspace:manage_settings.",
  middleware: access({ workspace: ["manage_settings"] }),
  request: {
    params: workspaceParam,
    body: json(
      z
        .strictObject({ enabled: z.boolean().optional() })
        .openapi("UpdateSupplierPortalSettings"),
    ),
  },
  responses: {
    200: jsonResponse("The setting", settingsSchema),
    400: errorResponse("An invalid field"),
    403: denied("workspace:manage_settings"),
  },
});

const listAccountsRoute = createRoute({
  method: "get",
  operationId: "listSupplierPortalAccounts",
  path: "/{workspaceId}/suppliers/{supplierId}/portal-accounts",
  tags: TAGS,
  summary: "List a supplier's portal accounts",
  description:
    "Its contacts that may sign in to the supplier portal, with their state and last sign-in. Never a password or a token.",
  middleware: access({ supplier: ["read"] }),
  request: { params: supplierParam },
  responses: {
    200: jsonResponse(
      "The accounts",
      z.object({ accounts: z.array(accountSchema) }),
    ),
    403: denied("supplier:read"),
  },
});

const inviteRoute = createRoute({
  method: "post",
  operationId: "inviteSupplierPortalContact",
  path: "/{workspaceId}/suppliers/{supplierId}/portal-accounts",
  tags: TAGS,
  summary: "Invite a supplier contact to the portal",
  description:
    "Makes a portal account for the contact, with its email as the sign-in, and emails the invite when this server can send email. The invite's address is in the answer once; it works for 7 days. Needs supplier:approve and the portal on.",
  middleware: access({ supplier: ["approve"] }),
  request: {
    params: supplierParam,
    body: json(
      z
        .strictObject({ contactId: z.string().min(1), locale: localeField })
        .openapi("InviteSupplierPortalContact"),
    ),
  },
  responses: {
    200: jsonResponse("The account and its invite", inviteSchema),
    400: errorResponse("An invalid field"),
    403: denied("supplier:approve"),
    404: errorResponse("Supplier or contact not found"),
    409: errorResponse(
      "The portal is off, or the contact or its email has an account already",
    ),
    422: errorResponse("The contact has no email, or the supplier is blocked"),
  },
});

const resendRoute = createRoute({
  method: "post",
  operationId: "resendSupplierPortalInvite",
  path: "/{workspaceId}/supplier-portal/accounts/{accountId}/invite",
  tags: TAGS,
  summary: "Send a supplier portal invite again",
  description:
    "A new invite; the old one stops. For an account in use it resets the password: accepting it ends the account's sessions. Needs supplier:approve.",
  middleware: access({ supplier: ["approve"] }),
  request: {
    params: accountParam,
    body: json(
      z
        .strictObject({ locale: localeField })
        .openapi("ResendSupplierPortalInvite"),
    ),
  },
  responses: {
    200: jsonResponse("The account and its invite", inviteSchema),
    403: denied("supplier:approve"),
    404: errorResponse(ACCOUNT_NOT_FOUND),
    409: errorResponse("The portal or the account is off"),
    422: errorResponse("The supplier is blocked"),
  },
});

const accountAction = <Path extends string>(
  path: Path,
  operationId: string,
  summary: string,
  description: string,
) =>
  createRoute({
    method: "post",
    operationId,
    path,
    tags: TAGS,
    summary,
    description: `${description} Needs supplier:approve.`,
    middleware: access({ supplier: ["approve"] }),
    request: { params: accountParam },
    responses: {
      200: jsonResponse("The account", accountSchema),
      403: denied("supplier:approve"),
      404: errorResponse(ACCOUNT_NOT_FOUND),
      422: errorResponse("The supplier is blocked"),
    },
  });

const disableRoute = accountAction(
  "/{workspaceId}/supplier-portal/accounts/{accountId}/disable",
  "disableSupplierPortalAccount",
  "Turn a supplier portal account off",
  "It can't sign in, its sessions end at once and its invite stops. Turning it off twice changes nothing.",
);
const enableRoute = accountAction(
  "/{workspaceId}/supplier-portal/accounts/{accountId}/enable",
  "enableSupplierPortalAccount",
  "Turn a supplier portal account on",
  "Active again when it has a password; otherwise it needs a new invite.",
);
const signOutRoute = accountAction(
  "/{workspaceId}/supplier-portal/accounts/{accountId}/sign-out",
  "signOutSupplierPortalAccount",
  "Sign a supplier portal account out everywhere",
  "Ends every session of the account. It may sign in again.",
);

const settingsAnswer = async (workspaceId: string) => ({
  ...(await loadPortalSettings(db, workspaceId)),
  accounts: await countPortalAccounts(workspaceId),
});

const actor = (c: Context<{ Variables: Variables }>) => ({
  workspaceId: c.get("workspaceId"),
  userId: c.get("userId"),
});

const supplierPortal = apiRouter<Variables>()
  .openapi(getSettingsRoute, async (c) =>
    c.json(await settingsAnswer(c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    await updatePortalSettings({
      workspaceId,
      userId: c.get("userId"),
      enabled: c.req.valid("json").enabled,
    });
    return c.json(await settingsAnswer(workspaceId), 200);
  })
  .openapi(listAccountsRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    return c.json(
      { accounts: await listPortalAccounts(workspaceId, supplierId) },
      200,
    );
  })
  .openapi(inviteRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await invitePortalContact({
      workspaceId,
      supplierId,
      contactId: body.contactId,
      userId: c.get("userId"),
      locale: await requestLocale(c, body.locale ?? undefined),
    });
    return c.json(
      { ...result, inviteExpiresAt: result.inviteExpiresAt.toISOString() },
      200,
    );
  })
  .openapi(resendRoute, async (c) => {
    const { workspaceId, accountId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await resendPortalInvite({
      workspaceId,
      accountId,
      userId: c.get("userId"),
      locale: await requestLocale(c, body.locale ?? undefined),
    });
    return c.json(
      { ...result, inviteExpiresAt: result.inviteExpiresAt.toISOString() },
      200,
    );
  })
  .openapi(disableRoute, async (c) =>
    c.json(
      await disablePortalAccount({
        ...actor(c),
        accountId: c.req.valid("param").accountId,
      }),
      200,
    ),
  )
  .openapi(enableRoute, async (c) =>
    c.json(
      await enablePortalAccount({
        ...actor(c),
        accountId: c.req.valid("param").accountId,
      }),
      200,
    ),
  )
  .openapi(signOutRoute, async (c) =>
    c.json(
      await signOutPortalAccount({
        ...actor(c),
        accountId: c.req.valid("param").accountId,
      }),
      200,
    ),
  );

export default supplierPortal;
