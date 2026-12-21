import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { domainToASCII } from "node:url";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit } from "../audit-log/record";
import { syncWorkspaceSeats } from "../billing/controllers/sync-seats";
import db from "../database";
import {
  ssoProviderTable,
  userTable,
  workspaceDomainJoinTable,
  workspaceDomainTable,
  workspaceUserTable,
} from "../database/schema";
import { isFloorOperatorEmail } from "../floor-operator/identity";
import { emailInDomains } from "../identity/saml-policy";
import { emailDomainOf } from "../utils/email-domains";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { publishMembersChanged } from "../workspace/members-realtime";
import { isWorkspacePendingDeletion } from "../workspace-deletion/lock";
import { announceDomainChanged } from "./events";

// Email domains a workspace claims. A domain is proven by a DNS TXT record
// that only its owner can publish; until then it does nothing. A proven
// domain may auto-join people: someone whose verified address is on it
// becomes a member (or viewer) the next time they sign in, once. Single
// sign-on (instance-admin/identity) decides how they sign in; this decides
// which workspace they land in. A verified domain belongs to one workspace.

export const DNS_RECORD_PREFIX = "_margaya-challenge";
export const DNS_VALUE_PREFIX = "margaya-domain-verification=";
export const MAX_DOMAINS = 20;

export type DomainCheckError = "NOT_FOUND" | "MISMATCH" | "DNS_ERROR";

/** The DNS lookup, replaceable in tests. */
export const domainDns = {
  async resolveTxt(name: string): Promise<string[][]> {
    const resolver = new Resolver({ timeout: 5000, tries: 2 });
    return resolver.resolveTxt(name);
  },
};

const verifyLimiter = createRateLimiter({
  name: "workspace-domain-verify",
  windowSeconds: 60,
  max: 10,
});

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * A domain as stored: lower case, ASCII (an internationalised name in its
 * punycode form), no trailing dot. Null when it is not a domain name with at
 * least two labels.
 */
export function normalizeDomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (value.startsWith("@")) value = value.slice(1);
  value = value.replace(/\.$/, "");
  if (!value || value.length > 253) return null;
  const ascii = domainToASCII(value);
  if (!ascii || ascii.length > 253) return null;
  const labels = ascii.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((label) => LABEL.test(label))) return null;
  // The last label is a top-level domain: never only digits.
  if (/^\d+$/.test(labels[labels.length - 1] ?? "")) return null;
  return ascii;
}

export function recordNameOf(domain: string) {
  return `${DNS_RECORD_PREFIX}.${domain}`;
}

export function recordValueOf(token: string) {
  return `${DNS_VALUE_PREFIX}${token}`;
}

/** Whether the TXT answers hold the expected value; chunks are joined. */
export function txtProves(answers: string[][], token: string): boolean {
  const expected = recordValueOf(token);
  return answers.some((chunks) => chunks.join("").trim() === expected);
}

/** What the DNS says about the record. */
export async function checkDomainRecord(
  domain: string,
  token: string,
): Promise<DomainCheckError | null> {
  let answers: string[][];
  try {
    answers = await domainDns.resolveTxt(recordNameOf(domain));
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "ENOTFOUND" || code === "ENODATA") return "NOT_FOUND";
    return "DNS_ERROR";
  }
  if (answers.length === 0) return "NOT_FOUND";
  return txtProves(answers, token) ? null : "MISMATCH";
}

type DomainRow = typeof workspaceDomainTable.$inferSelect;

async function ssoDomains(): Promise<string> {
  const rows = await db
    .select({ domain: ssoProviderTable.domain })
    .from(ssoProviderTable);
  return rows.map((row) => row.domain).join(",");
}

function viewOf(row: DomainRow, sso: string) {
  return {
    id: row.id,
    domain: row.domain,
    status: row.verifiedAt ? ("verified" as const) : ("pending" as const),
    recordName: recordNameOf(row.domain),
    recordValue: recordValueOf(row.token),
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    lastCheckError: (row.lastCheckError as DomainCheckError | null) ?? null,
    autoJoin: row.autoJoin,
    joinRole: row.joinRole,
    // A single sign-on connection of the instance covers it.
    singleSignOn: Boolean(sso) && emailInDomains(`x@${row.domain}`, sso),
    createdAt: row.createdAt.toISOString(),
  };
}

export type WorkspaceDomainView = ReturnType<typeof viewOf>;

async function findDomain(workspaceId: string, domainId: string) {
  const [row] = await db
    .select()
    .from(workspaceDomainTable)
    .where(
      and(
        eq(workspaceDomainTable.id, domainId),
        eq(workspaceDomainTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Domain not found" });
  return row;
}

export async function listWorkspaceDomains(workspaceId: string) {
  const [rows, sso] = await Promise.all([
    db
      .select()
      .from(workspaceDomainTable)
      .where(eq(workspaceDomainTable.workspaceId, workspaceId))
      .orderBy(asc(workspaceDomainTable.createdAt)),
    ssoDomains(),
  ]);
  return { domains: rows.map((row) => viewOf(row, sso)) };
}

function isUniqueViolation(error: unknown): boolean {
  const code =
    (error as { code?: string })?.code ??
    (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

export async function addWorkspaceDomain(input: {
  workspaceId: string;
  userId: string;
  domain: string;
}) {
  const domain = normalizeDomain(input.domain);
  if (!domain) {
    throw new HTTPException(400, {
      message: "domain: Enter a domain such as example.com",
    });
  }
  const existing = await db
    .select({
      id: workspaceDomainTable.id,
      domain: workspaceDomainTable.domain,
    })
    .from(workspaceDomainTable)
    .where(eq(workspaceDomainTable.workspaceId, input.workspaceId));
  if (existing.some((row) => row.domain === domain)) {
    throw new HTTPException(409, {
      message: "This domain is already on the list",
    });
  }
  if (existing.length >= MAX_DOMAINS) {
    throw new HTTPException(422, {
      message: `A workspace can claim at most ${MAX_DOMAINS} domains`,
    });
  }
  let row: DomainRow | undefined;
  try {
    [row] = await db
      .insert(workspaceDomainTable)
      .values({
        workspaceId: input.workspaceId,
        domain,
        token: randomBytes(18).toString("base64url"),
        createdBy: input.userId,
      })
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "This domain is already on the list",
      });
    }
    throw error;
  }
  if (!row) throw new Error("The domain was not added");
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "workspace.domain_added",
    target: { type: "workspace_domain", id: row.id, label: domain },
  });
  await announceDomainChanged(input.workspaceId, row.id);
  return viewOf(row, await ssoDomains());
}

/**
 * Looks the record up and marks the domain verified when it is there. A
 * domain another workspace already verified stays pending here (409). A
 * verified domain is looked up again only while its record is missing
 * (domain-recheck.ts).
 */
export async function verifyWorkspaceDomain(input: {
  workspaceId: string;
  domainId: string;
}) {
  await enforceRateLimits([[verifyLimiter, input.workspaceId]]);
  const row = await findDomain(input.workspaceId, input.domainId);
  if (row.verifiedAt && !row.lastCheckError) {
    return viewOf(row, await ssoDomains());
  }

  const error = await checkDomainRecord(row.domain, row.token);
  const now = new Date();
  if (error) {
    const [updated] = await db
      .update(workspaceDomainTable)
      .set({ lastCheckedAt: now, lastCheckError: error })
      .where(eq(workspaceDomainTable.id, row.id))
      .returning();
    await announceDomainChanged(input.workspaceId, row.id);
    return viewOf(updated ?? row, await ssoDomains());
  }

  let updated: DomainRow | undefined;
  try {
    [updated] = await db
      .update(workspaceDomainTable)
      .set({
        verifiedAt: row.verifiedAt ?? now,
        lastCheckedAt: now,
        lastCheckError: null,
        missingSince: null,
      })
      .where(eq(workspaceDomainTable.id, row.id))
      .returning();
  } catch (failure) {
    if (isUniqueViolation(failure)) {
      throw new HTTPException(409, {
        message: "Another workspace has already verified this domain",
      });
    }
    throw failure;
  }
  if (!row.verifiedAt) {
    await recordAudit({
      workspaceId: input.workspaceId,
      action: "workspace.domain_verified",
      target: { type: "workspace_domain", id: row.id, label: row.domain },
    });
  }
  await announceDomainChanged(input.workspaceId, row.id);
  return viewOf(updated ?? row, await ssoDomains());
}

export async function updateWorkspaceDomain(input: {
  workspaceId: string;
  domainId: string;
  autoJoin?: boolean;
  joinRole?: "member" | "viewer";
}) {
  const row = await findDomain(input.workspaceId, input.domainId);
  if (input.autoJoin && !row.verifiedAt) {
    throw new HTTPException(400, {
      message: "Verify the domain before people can join through it",
    });
  }
  if (input.autoJoin && row.missingSince) {
    throw new HTTPException(400, {
      message: "The domain's DNS record is missing. Add it and check it first",
    });
  }
  const patch: Partial<typeof workspaceDomainTable.$inferInsert> = {};
  if (input.autoJoin !== undefined) patch.autoJoin = input.autoJoin;
  if (input.joinRole !== undefined) patch.joinRole = input.joinRole;
  if (Object.keys(patch).length === 0) return viewOf(row, await ssoDomains());
  const [updated] = await db
    .update(workspaceDomainTable)
    .set(patch)
    .where(eq(workspaceDomainTable.id, row.id))
    .returning();
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "workspace.domain_settings_changed",
    target: { type: "workspace_domain", id: row.id, label: row.domain },
    metadata: {
      autoJoin: updated?.autoJoin ?? row.autoJoin,
      joinRole: updated?.joinRole ?? row.joinRole,
    },
  });
  await announceDomainChanged(input.workspaceId, row.id);
  return viewOf(updated ?? row, await ssoDomains());
}

export async function removeWorkspaceDomain(input: {
  workspaceId: string;
  domainId: string;
}) {
  const row = await findDomain(input.workspaceId, input.domainId);
  await db
    .delete(workspaceDomainTable)
    .where(eq(workspaceDomainTable.id, row.id));
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "workspace.domain_removed",
    target: { type: "workspace_domain", id: row.id, label: row.domain },
  });
  await announceDomainChanged(input.workspaceId, row.id);
  return { id: row.id, deleted: true as const };
}

// --- Joining -------------------------------------------------------------------

/**
 * A member who was removed, or who left, is not added back when they next
 * sign in: the row below is what joinByVerifiedDomain takes as "joined
 * before". Written whether or not the workspace has a domain yet, since one
 * may be added later. An invitation still brings them back.
 */
export async function keepOutOfDomainJoin(workspaceId: string, userId: string) {
  const [user] = await db
    .select({ email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  if (!user) return;
  await db
    .insert(workspaceDomainJoinTable)
    .values({ workspaceId, userId, domain: emailDomainOf(user.email) ?? "" })
    .onConflictDoNothing();
}

/**
 * Adds a person who just signed in to every workspace that verified their
 * email domain and lets it auto-join people. Only verified addresses of
 * human accounts count; guests (anonymous), agents and floor operators never
 * join this way, a workspace pending deletion takes nobody, and a person
 * joins a workspace this way once. Never throws: sign-in goes on.
 */
export async function joinByVerifiedDomain(userId: string): Promise<string[]> {
  try {
    const [user] = await db
      .select({
        email: userTable.email,
        emailVerified: userTable.emailVerified,
        kind: userTable.kind,
        banned: userTable.banned,
        isAnonymous: userTable.isAnonymous,
      })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1);
    if (
      !user?.emailVerified ||
      user.kind !== "human" ||
      user.banned === true ||
      user.isAnonymous === true ||
      isFloorOperatorEmail(user.email)
    ) {
      return [];
    }
    const domain = emailDomainOf(user.email);
    if (!domain) return [];
    const offers = await db
      .select({
        workspaceId: workspaceDomainTable.workspaceId,
        joinRole: workspaceDomainTable.joinRole,
      })
      .from(workspaceDomainTable)
      .where(
        and(
          eq(workspaceDomainTable.domain, domain),
          eq(workspaceDomainTable.autoJoin, true),
          isNotNull(workspaceDomainTable.verifiedAt),
        ),
      );
    const joined: string[] = [];
    for (const offer of offers) {
      if (await isWorkspacePendingDeletion(offer.workspaceId)) continue;
      const added = await db.transaction(async (tx) => {
        // One join per person and workspace, even with two sign-ins at once.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`domain-join:${offer.workspaceId}:${userId}`}))`,
        );
        const [already] = await tx
          .select({ id: workspaceDomainJoinTable.userId })
          .from(workspaceDomainJoinTable)
          .where(
            and(
              eq(workspaceDomainJoinTable.workspaceId, offer.workspaceId),
              eq(workspaceDomainJoinTable.userId, userId),
            ),
          )
          .limit(1);
        if (already) return false;
        const [member] = await tx
          .select({ id: workspaceUserTable.id })
          .from(workspaceUserTable)
          .where(
            and(
              eq(workspaceUserTable.workspaceId, offer.workspaceId),
              eq(workspaceUserTable.userId, userId),
            ),
          )
          .limit(1);
        await tx.insert(workspaceDomainJoinTable).values({
          workspaceId: offer.workspaceId,
          userId,
          domain,
        });
        if (member) return false;
        await tx.insert(workspaceUserTable).values({
          workspaceId: offer.workspaceId,
          userId,
          role: offer.joinRole,
          joinedAt: new Date(),
        });
        return true;
      });
      if (!added) continue;
      joined.push(offer.workspaceId);
      await recordAudit({
        workspaceId: offer.workspaceId,
        action: "member.domain_joined",
        target: { type: "user", id: userId, label: user.email },
        metadata: { domain, role: offer.joinRole },
        actor: { userId },
      });
      void syncWorkspaceSeats(offer.workspaceId).catch((error) => {
        console.error("Seat sync after a domain join failed:", error);
      });
      await publishMembersChanged({ workspaceId: offer.workspaceId, userId });
    }
    return joined;
  } catch (error) {
    console.error("Joining by verified domain failed:", error);
    return [];
  }
}
