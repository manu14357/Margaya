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
import { PAPER_SIZES } from "../pdf/paper";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { saveCompanyProfile } from "./save";
import { loadCompanyProfile } from "./service";

// How the company signs its documents. Mounted under /workspace.

type Variables = BaseVariables & { workspaceId: string };

const TAGS = ["Workspaces"];
const workspaceParam = z.object({ workspaceId: z.string() });

const companyProfileSchema = z
  .object({
    displayName: z.string().openapi({
      description:
        "The name documents show: the legal name, or the workspace name while it is empty.",
    }),
    legalName: z.string().nullable(),
    addressLine1: z.string().nullable(),
    addressLine2: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    postalCode: z.string().nullable(),
    country: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    website: z.string().nullable(),
    taxId: z.string().nullable(),
    currency: z.string().openapi({
      description: "The currency new suppliers and documents start with.",
    }),
    paperSize: z.enum(PAPER_SIZES).nullable().openapi({
      description:
        "The paper every PDF of the workspace prints on. Null is automatic: see paperSizeAuto.",
    }),
    paperSizeAuto: z.enum(PAPER_SIZES).nullable().openapi({
      description:
        "What automatic prints on, from the workspace time zone. Null while the zone is UTC: each document then follows the language of the person it is made for.",
    }),
    updatedAt: nullableResponseTimestamp,
  })
  .openapi("CompanyProfile");

const text = z.string().max(500).nullable().optional();
const saveBody = z
  .object({
    legalName: text,
    addressLine1: text,
    addressLine2: text,
    city: text,
    region: text,
    postalCode: text,
    country: text,
    phone: text,
    email: text,
    website: text,
    taxId: text,
    currency: z.string().max(10).optional().openapi({
      description: "An ISO 4217 code, for example EUR.",
    }),
    paperSize: z.enum(PAPER_SIZES).nullable().optional().openapi({
      description:
        "A4 or Letter for every PDF; null goes back to automatic (from the time zone).",
    }),
  })
  .openapi("SaveCompanyProfileRequest");

const getRoute = createRoute({
  method: "get",
  operationId: "getCompanyProfile",
  path: "/{workspaceId}/company-profile",
  tags: TAGS,
  summary: "Get the company profile",
  description:
    "The company name, address, contact details, tax ID, currency and paper size that every PDF (purchase orders, quotes, invoices and the rest) is printed with. Needs workspace:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The company profile", companyProfileSchema),
    403: errorResponse("No workspace access, or missing workspace:read"),
  },
});

const saveRoute = createRoute({
  method: "patch",
  operationId: "updateCompanyProfile",
  path: "/{workspaceId}/company-profile",
  tags: TAGS,
  summary: "Update the company profile",
  description:
    "Changes the fields sent; an empty text clears one. Documents already sent keep the details they were printed with. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: workspaceParam,
    body: {
      required: true,
      content: { "application/json": { schema: saveBody } },
    },
  },
  responses: {
    200: jsonResponse("The company profile", companyProfileSchema),
    400: errorResponse("An invalid email, web address or currency"),
    403: errorResponse("Missing workspace:manage_settings"),
  },
});

const companyProfile = apiRouter<Variables>()
  .openapi(getRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await loadCompanyProfile(db, workspaceId), 200);
  })
  .openapi(saveRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await saveCompanyProfile({
        workspaceId,
        userId: c.get("userId"),
        fields: c.req.valid("json"),
      }),
      200,
    );
  });

export default companyProfile;
