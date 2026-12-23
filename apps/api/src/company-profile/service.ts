import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Executor } from "../approval-policy/service";
import {
  workspaceCompanyProfileTable,
  workspaceTable,
} from "../database/schema";
import {
  type PaperSize,
  paperForTimeZone,
  workspacePaperSize,
} from "../pdf/paper";

// How the company signs its documents: name, address, contact details, tax
// ID and the currency new documents start with. No row means nobody filled
// it in; documents then show the workspace name.

export const DEFAULT_CURRENCY = "USD";

export type CompanyProfile = {
  /** The legal name, or the workspace name until one is set. */
  displayName: string;
  legalName: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  taxId: string | null;
  currency: string;
  /** The paper every PDF prints on; null follows the time zone. */
  paperSize: PaperSize | null;
  /** What "automatic" prints on now; null: each reader's language. */
  paperSizeAuto: PaperSize | null;
  updatedAt: Date | null;
};

/** The workspace's company profile, with defaults when nobody saved one. */
export async function loadCompanyProfile(
  executor: Executor,
  workspaceId: string,
): Promise<CompanyProfile> {
  const [row] = await executor
    .select({
      workspaceName: workspaceTable.name,
      timeZone: workspaceTable.timezone,
      profile: workspaceCompanyProfileTable,
    })
    .from(workspaceTable)
    .leftJoin(
      workspaceCompanyProfileTable,
      eq(workspaceCompanyProfileTable.workspaceId, workspaceTable.id),
    )
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Workspace not found" });
  const { profile } = row;
  return {
    displayName: profile?.legalName || row.workspaceName,
    legalName: profile?.legalName ?? null,
    addressLine1: profile?.addressLine1 ?? null,
    addressLine2: profile?.addressLine2 ?? null,
    city: profile?.city ?? null,
    region: profile?.region ?? null,
    postalCode: profile?.postalCode ?? null,
    country: profile?.country ?? null,
    phone: profile?.phone ?? null,
    email: profile?.email ?? null,
    website: profile?.website ?? null,
    taxId: profile?.taxId ?? null,
    currency: profile?.currency ?? DEFAULT_CURRENCY,
    paperSize: workspacePaperSize({
      paperSize: profile?.paperSize,
      timeZone: null,
    }),
    paperSizeAuto: paperForTimeZone(row.timeZone),
    updatedAt: profile?.updatedAt ?? null,
  };
}

type Address = Pick<
  CompanyProfile,
  "addressLine1" | "addressLine2" | "city" | "region" | "postalCode" | "country"
>;

/** An address as printed lines; empty parts are left out. */
export function addressLines(address: Address): string[] {
  const cityLine = [address.postalCode, address.city, address.region]
    .filter(Boolean)
    .join(" ");
  return [
    address.addressLine1,
    address.addressLine2,
    cityLine,
    address.country,
  ].filter((line): line is string => Boolean(line));
}
