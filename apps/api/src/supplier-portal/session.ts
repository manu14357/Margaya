import { and, asc, desc, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  supplierContactTable,
  supplierPortalAccountTable,
  supplierPortalSessionTable,
  supplierTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { isPurchasingAppOn } from "../purchasing/platform";
import { publicCompany } from "../share-link/company";
import { hashPassword, verifyPasswordHash } from "../utils/password-hash";
import { checkNewPassword } from "../utils/password-policy";
import type { Transaction } from "../utils/posting";
import { isWorkspacePendingDeletion } from "../workspace-deletion/lock";
import { BLOCKED_SUPPLIER_STATUSES } from "./accounts";
import { loadPortalSettings } from "./settings";
import { hashToken, newToken, normalEmail, wellFormed } from "./tokens";
import {
  INVITE_UNAVAILABLE,
  LOCK_MINUTES,
  MAX_ACCOUNTS_PER_EMAIL,
  MAX_FAILED_ATTEMPTS,
  MAX_SESSIONS,
  SEEN_EVERY_MS,
  SESSION_DAYS,
  SESSION_IDLE_HOURS,
  SESSION_REFUSED,
  SIGN_IN_REFUSED,
  type SupplierPortalEvent,
} from "./types";

// Signing in to the supplier portal, and the one check every portal request
// passes. A portal session is a token in the X-Supplier-Session header,
// stored as its hash; it is never a cookie and never a workspace session.
//
// What a stranger learns is the same whatever is wrong: an unknown email, a
// wrong password, a locked, invited or disabled account, a supplier that is
// blocked, the portal or the Purchasing app off all answer one 401 (sign-in)
// or one 401 (session). An email without a usable account costs one
// password check, the same as an email with one account, so timing doesn't
// tell those apart. An email with accounts at several companies costs one
// check each: timing can show that it has several, never where.
//
// While the workspace is pending deletion the portal is read-only, as it is
// for members: signing in and reading go on, invites and answers don't.

type AccountRow = typeof supplierPortalAccountTable.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Who a portal request is for. Every read and write filters by both ids. */
export type PortalScope = {
  workspaceId: string;
  supplierId: string;
  accountId: string;
  sessionId: string;
  contactId: string;
};

export const signInRefused = () =>
  new HTTPException(401, { message: SIGN_IN_REFUSED });
export const sessionRefused = () =>
  new HTTPException(401, { message: SESSION_REFUSED });
export const inviteUnavailable = () =>
  new HTTPException(404, { message: INVITE_UNAVAILABLE });

let decoy: Promise<string> | null = null;
/** A hash nobody's password matches, so a missing account costs the same. */
function decoyHash() {
  decoy ??= hashPassword(`decoy-${Math.random()}-${Date.now()}`);
  return decoy;
}

/**
 * Whether the account's workspace lets it in now: the portal on, the
 * Purchasing app on, and its supplier neither gone nor blocked.
 */
async function workspaceLetsIn(
  executor: typeof db | Transaction,
  account: Pick<AccountRow, "workspaceId" | "supplierId">,
): Promise<boolean> {
  const [settings, appOn, [supplier]] = await Promise.all([
    loadPortalSettings(executor, account.workspaceId),
    isPurchasingAppOn(account.workspaceId),
    executor
      .select({ status: supplierTable.status })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.id, account.supplierId),
          eq(supplierTable.workspaceId, account.workspaceId),
        ),
      )
      .limit(1),
  ]);
  return (
    settings.enabled &&
    appOn &&
    !!supplier &&
    !BLOCKED_SUPPLIER_STATUSES.has(supplier.status)
  );
}

function announce(
  name: "supplier_portal.signed_in" | "supplier_portal.activated",
  account: Pick<AccountRow, "workspaceId" | "id" | "supplierId">,
) {
  return publishEvent(name, {
    workspaceId: account.workspaceId,
    accountId: account.id,
    supplierId: account.supplierId,
    userId: null,
  } satisfies SupplierPortalEvent);
}

export type NewSession = { token: string; expiresAt: Date };

/** A new session for the account; past MAX_SESSIONS the oldest ends. */
async function startSession(
  tx: Transaction,
  account: Pick<AccountRow, "id" | "workspaceId">,
): Promise<NewSession> {
  const { token, hash } = newToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY_MS);
  await tx.insert(supplierPortalSessionTable).values({
    workspaceId: account.workspaceId,
    accountId: account.id,
    tokenHash: hash,
    lastSeenAt: now,
    expiresAt,
  });
  // Ended sessions go now; at most MAX_SESSIONS stay, so no job is needed.
  await tx
    .delete(supplierPortalSessionTable)
    .where(
      and(
        eq(supplierPortalSessionTable.accountId, account.id),
        or(
          lte(supplierPortalSessionTable.expiresAt, now),
          lte(
            supplierPortalSessionTable.lastSeenAt,
            new Date(now.getTime() - SESSION_IDLE_HOURS * HOUR_MS),
          ),
        ),
      ),
    );
  const sessions = await tx
    .select({ id: supplierPortalSessionTable.id })
    .from(supplierPortalSessionTable)
    .where(eq(supplierPortalSessionTable.accountId, account.id))
    .orderBy(asc(supplierPortalSessionTable.createdAt));
  const extra = sessions.slice(0, Math.max(0, sessions.length - MAX_SESSIONS));
  if (extra.length > 0) {
    await tx.delete(supplierPortalSessionTable).where(
      inArray(
        supplierPortalSessionTable.id,
        extra.map((row) => row.id),
      ),
    );
  }
  await tx
    .update(supplierPortalAccountTable)
    .set({
      lastSignInAt: now,
      failedAttempts: 0,
      failedSince: null,
      lockedUntil: null,
      updatedAt: now,
    })
    .where(eq(supplierPortalAccountTable.id, account.id));
  return { token, expiresAt };
}

export type SignInResult =
  | { session: NewSession; choices: null }
  | {
      session: null;
      /** One email, several workspaces: pick one and sign in again. */
      choices: { accountId: string; company: string }[];
    };

/**
 * Checks the password against each active account of the email (one per
 * workspace); a password that fits none counts against each. With one match it signs in;
 * with several, and no `accountId`, it asks which.
 */
export async function signIn(input: {
  email: string;
  password: string;
  accountId?: string | null;
}): Promise<SignInResult> {
  const email = normalEmail(input.email);
  const accounts = await db
    .select()
    .from(supplierPortalAccountTable)
    .where(
      and(
        sql`lower(${supplierPortalAccountTable.email}) = ${email}`,
        eq(supplierPortalAccountTable.status, "active"),
        input.accountId
          ? eq(supplierPortalAccountTable.id, input.accountId)
          : undefined,
      ),
    )
    .orderBy(
      sql`${supplierPortalAccountTable.lastSignInAt} desc nulls last`,
      desc(supplierPortalAccountTable.createdAt),
    )
    .limit(MAX_ACCOUNTS_PER_EMAIL + 1);
  if (accounts.length > MAX_ACCOUNTS_PER_EMAIL) {
    accounts.length = MAX_ACCOUNTS_PER_EMAIL;
    // Not the email. A new invite puts a left-out account first again.
    console.warn("Supplier portal: an email has too many accounts to check", {
      checked: MAX_ACCOUNTS_PER_EMAIL,
    });
  }
  const now = Date.now();
  const candidates = accounts.filter(
    (account) =>
      account.passwordHash &&
      !(account.lockedUntil && account.lockedUntil.getTime() > now),
  );
  if (candidates.length === 0) {
    await verifyPasswordHash(await decoyHash(), input.password);
    throw signInRefused();
  }
  const matched: AccountRow[] = [];
  for (const account of candidates) {
    if (await verifyPasswordHash(account.passwordHash ?? "", input.password)) {
      matched.push(account);
    }
  }
  // Only a sign-in that opens nothing is a wrong password. Counted per
  // account, the right password of one company would lock the same email's
  // account at another. The per-email limit still bounds every guess.
  if (matched.length === 0) {
    for (const account of candidates) await countFailure(account.id);
  }
  const open: AccountRow[] = [];
  for (const account of matched) {
    if (await workspaceLetsIn(db, account)) open.push(account);
  }
  const [only] = open;
  if (!only) throw signInRefused();
  if (open.length > 1) {
    const choices = [];
    for (const account of open) {
      const company = await publicCompany(db, account.workspaceId);
      choices.push({ accountId: account.id, company: company.name });
    }
    return { session: null, choices };
  }
  const session = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(supplierPortalAccountTable)
      .where(eq(supplierPortalAccountTable.id, only.id))
      .for("update");
    // Turned off, or the password changed, while the hash was being checked.
    if (
      locked?.status !== "active" ||
      locked.passwordHash !== only.passwordHash
    ) {
      throw signInRefused();
    }
    return startSession(tx, locked);
  });
  await announce("supplier_portal.signed_in", only);
  return { session, choices: null };
}

/**
 * One more wrong password; enough of them within LOCK_MINUTES lock the
 * account a while. The count starts again at 1 once those minutes, or a
 * lock, are over: old mistakes never add up to a lock.
 */
async function countFailure(accountId: string) {
  const { failedAttempts, failedSince, lockedUntil } =
    supplierPortalAccountTable;
  const window = sql`make_interval(mins => ${LOCK_MINUTES})`;
  const fresh = sql`(${failedSince} is null or ${failedSince} <= now() - ${window} or ${lockedUntil} <= now())`;
  const attempts = sql`case when ${fresh} then 1 else ${failedAttempts} + 1 end`;
  await db
    .update(supplierPortalAccountTable)
    .set({
      failedAttempts: attempts,
      failedSince: sql`case when ${fresh} then now() else ${failedSince} end`,
      lockedUntil: sql`case when ${attempts} >= ${MAX_FAILED_ATTEMPTS} then now() + ${window} else null end`,
      updatedAt: new Date(),
    })
    .where(eq(supplierPortalAccountTable.id, accountId));
}

/** The invite a link holds, if it can still be used; else the neutral 404. */
async function inviteAccount(
  executor: typeof db | Transaction,
  rawToken: string | null | undefined,
  forUpdate: boolean,
): Promise<AccountRow> {
  const token = wellFormed(rawToken);
  if (!token) throw inviteUnavailable();
  const query = executor
    .select()
    .from(supplierPortalAccountTable)
    .where(
      and(
        eq(supplierPortalAccountTable.inviteTokenHash, hashToken(token)),
        gt(supplierPortalAccountTable.inviteExpiresAt, new Date()),
      ),
    )
    .limit(1);
  const [account] = forUpdate ? await query.for("update") : await query;
  if (!account || account.status === "disabled") throw inviteUnavailable();
  if (
    !(await workspaceLetsIn(executor, account)) ||
    (await isWorkspacePendingDeletion(account.workspaceId))
  ) {
    throw inviteUnavailable();
  }
  return account;
}

/** What the "choose a password" page shows: who invites, and as whom. */
export async function inviteDetails(rawToken: string | null | undefined) {
  const account = await inviteAccount(db, rawToken, false);
  const [[contact], [supplier], company] = await Promise.all([
    db
      .select({ name: supplierContactTable.name })
      .from(supplierContactTable)
      .where(eq(supplierContactTable.id, account.contactId))
      .limit(1),
    db
      .select({ name: supplierTable.name })
      .from(supplierTable)
      .where(eq(supplierTable.id, account.supplierId))
      .limit(1),
    publicCompany(db, account.workspaceId),
  ]);
  return {
    company: company.name,
    supplierName: supplier?.name ?? "",
    contactName: contact?.name ?? null,
    email: account.email,
    /** True when it resets the password of an account in use. */
    reset: account.status === "active",
  };
}

/**
 * Accepts an invite: stores the chosen password, makes the account active,
 * ends its other sessions (a reset), uses up the invite and signs in. A
 * second use of the same link finds nothing.
 */
export async function acceptInvite(input: {
  token: string | null | undefined;
  password: string;
}): Promise<NewSession> {
  // Before the transaction: hashing is slow and holds no lock.
  const passwordHash = await hashPassword(input.password);
  const { session, account } = await db.transaction(async (tx) => {
    const account = await inviteAccount(tx, input.token, true);
    // The length is the route's; ten spaces or "password12" are refused as
    // they are for members, since this account sees prices.
    const weak = checkNewPassword(input.password, { email: account.email });
    if (weak && weak.code !== "PASSWORD_TOO_LONG") {
      throw new HTTPException(400, { message: weak.message });
    }
    const now = new Date();
    await tx
      .delete(supplierPortalSessionTable)
      .where(eq(supplierPortalSessionTable.accountId, account.id));
    await tx
      .update(supplierPortalAccountTable)
      .set({
        passwordHash,
        status: "active",
        activatedAt: account.activatedAt ?? now,
        inviteTokenHash: null,
        inviteExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(supplierPortalAccountTable.id, account.id));
    return { session: await startSession(tx, account), account };
  });
  await announce("supplier_portal.activated", account);
  return session;
}

/**
 * The check of every portal request: a live session of an active account
 * whose workspace lets it in now. Anything else ends the session (when
 * there is one) and answers the one 401.
 */
export async function resolveSession(
  rawToken: string | null | undefined,
): Promise<PortalScope> {
  const token = wellFormed(rawToken);
  if (!token) throw sessionRefused();
  const [row] = await db
    .select({
      sessionId: supplierPortalSessionTable.id,
      expiresAt: supplierPortalSessionTable.expiresAt,
      lastSeenAt: supplierPortalSessionTable.lastSeenAt,
      account: supplierPortalAccountTable,
    })
    .from(supplierPortalSessionTable)
    .innerJoin(
      supplierPortalAccountTable,
      eq(supplierPortalAccountTable.id, supplierPortalSessionTable.accountId),
    )
    .where(eq(supplierPortalSessionTable.tokenHash, hashToken(token)))
    .limit(1);
  if (!row) throw sessionRefused();
  const now = Date.now();
  const { account } = row;
  const usable =
    row.expiresAt.getTime() > now &&
    row.lastSeenAt.getTime() > now - SESSION_IDLE_HOURS * HOUR_MS &&
    account.status === "active" &&
    (await workspaceLetsIn(db, account));
  if (!usable) {
    await db
      .delete(supplierPortalSessionTable)
      .where(eq(supplierPortalSessionTable.id, row.sessionId));
    throw sessionRefused();
  }
  if (row.lastSeenAt.getTime() < now - SEEN_EVERY_MS) {
    await db
      .update(supplierPortalSessionTable)
      .set({ lastSeenAt: new Date(now) })
      .where(eq(supplierPortalSessionTable.id, row.sessionId));
  }
  return {
    workspaceId: account.workspaceId,
    supplierId: account.supplierId,
    accountId: account.id,
    sessionId: row.sessionId,
    contactId: account.contactId,
  };
}

export async function signOut(scope: PortalScope) {
  await db
    .delete(supplierPortalSessionTable)
    .where(
      and(
        eq(supplierPortalSessionTable.id, scope.sessionId),
        eq(supplierPortalSessionTable.accountId, scope.accountId),
      ),
    );
}
