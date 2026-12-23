import { eq } from "drizzle-orm";
import db from "../database";
import { workspaceCompanyProfileTable } from "../database/schema";
import { publishEvent } from "../events";
import { diffFields } from "../record-event";
import {
  cleanCurrency,
  cleanEmail,
  cleanLine,
  cleanWebsite,
} from "../supplier/clean";
import { type CompanyProfile, loadCompanyProfile } from "./service";

const MAX_LINE = 200;

export type CompanyProfileInput = Partial<
  Omit<CompanyProfile, "displayName" | "updatedAt" | "paperSizeAuto">
>;

const LINES = [
  ["legalName", MAX_LINE],
  ["addressLine1", MAX_LINE],
  ["addressLine2", MAX_LINE],
  ["city", 100],
  ["region", 100],
  ["postalCode", 30],
  ["country", 100],
  ["phone", 60],
  ["taxId", 100],
] as const;

function clean(input: CompanyProfileInput): CompanyProfileInput {
  const out: CompanyProfileInput = {};
  for (const [field, max] of LINES) {
    if (input[field] !== undefined) {
      out[field] = cleanLine(input[field], field, max);
    }
  }
  if (input.email !== undefined) out.email = cleanEmail(input.email, "email");
  if (input.website !== undefined) {
    out.website = cleanWebsite(input.website, "website");
  }
  if (input.currency !== undefined) {
    out.currency = cleanCurrency(input.currency);
  }
  if (input.paperSize !== undefined) {
    out.paperSize =
      input.paperSize === "letter" || input.paperSize === "a4"
        ? input.paperSize
        : null;
  }
  return out;
}

/**
 * Saves the fields given. Orders already sent keep the address they were
 * printed with: each revision stores its own copy.
 */
export async function saveCompanyProfile(input: {
  workspaceId: string;
  userId: string;
  fields: CompanyProfileInput;
}): Promise<CompanyProfile> {
  const { workspaceId, userId } = input;
  const fields = clean(input.fields);
  const changed = await db.transaction(async (tx) => {
    await tx
      .insert(workspaceCompanyProfileTable)
      .values({ workspaceId })
      .onConflictDoNothing();
    await tx
      .select({ id: workspaceCompanyProfileTable.workspaceId })
      .from(workspaceCompanyProfileTable)
      .where(eq(workspaceCompanyProfileTable.workspaceId, workspaceId))
      .for("update");
    const before = await loadCompanyProfile(tx, workspaceId);
    const names = Object.keys(
      diffFields(before, { ...before, ...fields }, Object.keys(fields)),
    );
    if (names.length > 0) {
      await tx
        .update(workspaceCompanyProfileTable)
        .set({ ...fields, updatedBy: userId, updatedAt: new Date() })
        .where(eq(workspaceCompanyProfileTable.workspaceId, workspaceId));
    }
    return names;
  });
  if (changed.length > 0) {
    // Field names only: the audit log doesn't need the tax ID.
    await publishEvent("workspace.company_profile_changed", {
      workspaceId,
      userId,
      changed,
    });
  }
  return loadCompanyProfile(db, workspaceId);
}
