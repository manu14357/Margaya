import { and, asc, count, eq, gt, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  supplierContactTable,
  supplierPortalAccountTable,
  supplierPortalSessionTable,
  supplierTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Transaction } from "../utils/posting";
import { sendInviteEmail } from "./email";
import { loadPortalSettings } from "./settings";
import { inviteUrl, newToken, normalEmail } from "./tokens";
import {
  ACCOUNT_NOT_FOUND,
  INVITE_DAYS,
  type SupplierPortalEvent,
  type SupplierPortalEventName,
} from "./types";

// Portal accounts as the workspace manages them: invite a supplier contact,
// send the invite again (also how a forgotten password is reset), turn an
// account off and on, and sign it out everywhere. The routes check
// supplier:approve and the Purchasing app; these functions check that the
// supplier, the contact and the account are this workspace's.

type AccountRow = typeof supplierPortalAccountTable.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Suppliers that can't be ordered from can't sign in either. */
export const BLOCKED_SUPPLIER_STATUSES = new Set(["inactive", "rejected"]);

export type PortalAccountView = {
  id: string;
  supplierId: string;
  contactId: string;
  contactName: string;
  email: string;
  status: AccountRow["status"];
  invitedAt: Date | null;
  inviteExpiresAt: Date | null;
  activatedAt: Date | null;
  lastSignInAt: Date | null;
  lockedUntil: Date | null;
  disabledAt: Date | null;
  sessions: number;
};

export async function listPortalAccounts(
  workspaceId: string,
  supplierId: string,
): Promise<PortalAccountView[]> {
  const account = supplierPortalAccountTable;
  const live = db
    .select({
      accountId: supplierPortalSessionTable.accountId,
      sessions: count().as("sessions"),
    })
    .from(supplierPortalSessionTable)
    .where(
      and(
        eq(supplierPortalSessionTable.workspaceId, workspaceId),
        gt(supplierPortalSessionTable.expiresAt, new Date()),
      ),
    )
    .groupBy(supplierPortalSessionTable.accountId)
    .as("live");
  const rows = await db
    .select({
      id: account.id,
      supplierId: account.supplierId,
      contactId: account.contactId,
      contactName: supplierContactTable.name,
      email: account.email,
      status: account.status,
      invitedAt: account.invitedAt,
      inviteExpiresAt: account.inviteExpiresAt,
      activatedAt: account.activatedAt,
      lastSignInAt: account.lastSignInAt,
      lockedUntil: account.lockedUntil,
      disabledAt: account.disabledAt,
      sessions: sql<number>`coalesce(${live.sessions}, 0)::int`,
    })
    .from(account)
    .innerJoin(
      supplierContactTable,
      eq(supplierContactTable.id, account.contactId),
    )
    .leftJoin(live, eq(live.accountId, account.id))
    .where(
      and(
        eq(account.workspaceId, workspaceId),
        eq(account.supplierId, supplierId),
      ),
    )
    .orderBy(asc(supplierContactTable.name));
  const now = Date.now();
  return rows.map((row) => ({
    ...row,
    // An invite that ran out is no invite; the dialog offers a new one.
    inviteExpiresAt:
      row.inviteExpiresAt && row.inviteExpiresAt.getTime() > now
        ? row.inviteExpiresAt
        : null,
    lockedUntil:
      row.lockedUntil && row.lockedUntil.getTime() > now
        ? row.lockedUntil
        : null,
  }));
}

async function lockAccount(
  tx: Transaction,
  workspaceId: string,
  accountId: string,
): Promise<AccountRow> {
  const [row] = await tx
    .select()
    .from(supplierPortalAccountTable)
    .where(
      and(
        eq(supplierPortalAccountTable.id, accountId),
        eq(supplierPortalAccountTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  if (!row) throw new HTTPException(404, { message: ACCOUNT_NOT_FOUND });
  return row;
}

/**
 * The contact's email, ready to sign in with, in this workspace: there is
 * one, and no other account has it.
 */
async function freeEmail(
  tx: Transaction,
  workspaceId: string,
  contact: { id: string; email: string | null },
): Promise<string> {
  const email = contact.email ? normalEmail(contact.email) : "";
  if (!email?.includes("@")) {
    throw new HTTPException(422, {
      message: "Give this contact an email address first",
    });
  }
  const [taken] = await tx
    .select({ contactId: supplierPortalAccountTable.contactId })
    .from(supplierPortalAccountTable)
    .where(
      and(
        eq(supplierPortalAccountTable.workspaceId, workspaceId),
        ne(supplierPortalAccountTable.contactId, contact.id),
        sql`lower(${supplierPortalAccountTable.email}) = ${email}`,
      ),
    )
    .limit(1);
  if (taken) {
    throw new HTTPException(409, {
      message: "Another contact has a portal account with this email",
    });
  }
  return email;
}

async function portalMustBeOn(tx: Transaction, workspaceId: string) {
  if (!(await loadPortalSettings(tx, workspaceId)).enabled) {
    throw new HTTPException(409, {
      message: "Turn on the supplier portal in the Purchasing settings first",
    });
  }
}

async function supplierMayUsePortal(
  tx: Transaction,
  workspaceId: string,
  supplierId: string,
) {
  const [supplier] = await tx
    .select({ status: supplierTable.status })
    .from(supplierTable)
    .where(
      and(
        eq(supplierTable.id, supplierId),
        eq(supplierTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!supplier)
    throw new HTTPException(404, { message: "Supplier not found" });
  if (BLOCKED_SUPPLIER_STATUSES.has(supplier.status)) {
    throw new HTTPException(422, {
      message: "This supplier is inactive or rejected, so it can't sign in",
    });
  }
}

function announce(
  name: SupplierPortalEventName,
  account: Pick<AccountRow, "workspaceId" | "id" | "supplierId">,
  userId: string | null,
) {
  return publishEvent(name, {
    workspaceId: account.workspaceId,
    accountId: account.id,
    supplierId: account.supplierId,
    userId,
  } satisfies SupplierPortalEvent);
}

export type InviteResult = {
  account: PortalAccountView;
  /** Shown once; it can't be read back. */
  inviteUrl: string;
  inviteExpiresAt: Date;
  emailed: boolean;
};

async function sendInvite(
  input: {
    workspaceId: string;
    userId: string;
    locale: string | null;
  },
  sent: {
    account: AccountRow;
    contactName: string;
    token: string;
    expiresAt: Date;
  },
  event: SupplierPortalEventName,
): Promise<InviteResult> {
  const url = inviteUrl(sent.token);
  await announce(event, sent.account, input.userId);
  const emailed = await sendInviteEmail({
    workspaceId: input.workspaceId,
    userId: input.userId,
    to: sent.account.email,
    contactName: sent.contactName,
    url,
    expiresAt: sent.expiresAt,
    locale: input.locale,
  });
  const [view] = (
    await listPortalAccounts(input.workspaceId, sent.account.supplierId)
  ).filter((row) => row.id === sent.account.id);
  if (!view) throw new HTTPException(404, { message: ACCOUNT_NOT_FOUND });
  return {
    account: view,
    inviteUrl: url,
    inviteExpiresAt: sent.expiresAt,
    emailed,
  };
}

/** Gives a supplier contact a portal account and sends the invite. */
export async function invitePortalContact(input: {
  workspaceId: string;
  supplierId: string;
  contactId: string;
  userId: string;
  locale: string | null;
}): Promise<InviteResult> {
  const { workspaceId, supplierId, contactId, userId } = input;
  const { token, hash } = newToken();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * DAY_MS);
  const sent = await db.transaction(async (tx) => {
    await portalMustBeOn(tx, workspaceId);
    await supplierMayUsePortal(tx, workspaceId, supplierId);
    const [contact] = await tx
      .select()
      .from(supplierContactTable)
      .where(
        and(
          eq(supplierContactTable.id, contactId),
          eq(supplierContactTable.supplierId, supplierId),
          eq(supplierContactTable.workspaceId, workspaceId),
        ),
      )
      .for("update");
    if (!contact)
      throw new HTTPException(404, { message: "Contact not found" });
    const email = await freeEmail(tx, workspaceId, contact);
    const [own] = await tx
      .select({ id: supplierPortalAccountTable.id })
      .from(supplierPortalAccountTable)
      .where(eq(supplierPortalAccountTable.contactId, contactId))
      .limit(1);
    if (own) {
      throw new HTTPException(409, {
        message:
          "This contact has a portal account already. Send the invite again instead",
      });
    }
    const now = new Date();
    const [account] = await tx
      .insert(supplierPortalAccountTable)
      .values({
        workspaceId,
        supplierId,
        contactId,
        email,
        status: "invited",
        inviteTokenHash: hash,
        inviteExpiresAt: expiresAt,
        invitedAt: now,
        invitedBy: userId,
      })
      .returning();
    if (!account) throw new Error("The portal account was not saved");
    return { account, contactName: contact.name, token, expiresAt };
  });
  return sendInvite(input, sent, "supplier_portal.invited");
}

/**
 * A new invite link; the old one stops. For an active account it is how a
 * forgotten password is reset: accepting it replaces the password and ends
 * the account's sessions.
 */
export async function resendPortalInvite(input: {
  workspaceId: string;
  accountId: string;
  userId: string;
  locale: string | null;
}): Promise<InviteResult> {
  const { workspaceId, accountId, userId } = input;
  const { token, hash } = newToken();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * DAY_MS);
  const sent = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, workspaceId, accountId);
    await portalMustBeOn(tx, workspaceId);
    await supplierMayUsePortal(tx, workspaceId, account.supplierId);
    if (account.status === "disabled") {
      throw new HTTPException(409, {
        message: "Turn the account on before sending an invite",
      });
    }
    const [contact] = await tx
      .select({ name: supplierContactTable.name })
      .from(supplierContactTable)
      .where(eq(supplierContactTable.id, account.contactId))
      .limit(1);
    const [updated] = await tx
      .update(supplierPortalAccountTable)
      .set({
        inviteTokenHash: hash,
        inviteExpiresAt: expiresAt,
        invitedAt: new Date(),
        invitedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(supplierPortalAccountTable.id, account.id))
      .returning();
    if (!updated) throw new HTTPException(404, { message: ACCOUNT_NOT_FOUND });
    return {
      account: updated,
      contactName: contact?.name ?? "",
      token,
      expiresAt,
    };
  });
  return sendInvite(input, sent, "supplier_portal.invited");
}

/** Turns an account off: no sign-in, every session ends, the invite stops. */
export async function disablePortalAccount(input: {
  workspaceId: string;
  accountId: string;
  userId: string;
}): Promise<PortalAccountView> {
  const account = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, input.workspaceId, input.accountId);
    await tx
      .delete(supplierPortalSessionTable)
      .where(eq(supplierPortalSessionTable.accountId, account.id));
    if (account.status === "disabled") return null;
    const [updated] = await tx
      .update(supplierPortalAccountTable)
      .set({
        status: "disabled",
        inviteTokenHash: null,
        inviteExpiresAt: null,
        disabledAt: new Date(),
        disabledBy: input.userId,
        updatedAt: new Date(),
      })
      .where(eq(supplierPortalAccountTable.id, account.id))
      .returning();
    return updated ?? null;
  });
  if (account)
    await announce("supplier_portal.disabled", account, input.userId);
  return viewOf(input.workspaceId, input.accountId);
}

/**
 * A contact's email changed, so it may be another person now: the account's
 * sessions end, its invite stops, its password goes and it is turned off.
 * Runs in the contact's own transaction; announce the returned account once
 * that has committed. Turning it on again takes the contact's new email and
 * needs a new invite.
 */
export async function closeContactAccount(
  tx: Transaction,
  input: {
    workspaceId: string;
    contactId: string;
    /** The contact's new email. */
    email: string | null;
    userId: string;
  },
): Promise<AccountRow | null> {
  const account = supplierPortalAccountTable;
  const [row] = await tx
    .select()
    .from(account)
    .where(
      and(
        eq(account.contactId, input.contactId),
        eq(account.workspaceId, input.workspaceId),
      ),
    )
    .for("update");
  if (!row) return null;
  await tx
    .delete(supplierPortalSessionTable)
    .where(eq(supplierPortalSessionTable.accountId, row.id));
  const off = row.status === "disabled";
  // Follows the contact when it can, so the old address is free for whoever
  // has it now; turning the account on checks it again.
  const email = await freeEmail(tx, input.workspaceId, {
    id: input.contactId,
    email: input.email,
  }).catch((error) => {
    if (error instanceof HTTPException) return row.email;
    throw error;
  });
  await tx
    .update(account)
    .set({
      email,
      status: "disabled",
      passwordHash: null,
      inviteTokenHash: null,
      inviteExpiresAt: null,
      ...(off ? {} : { disabledAt: new Date(), disabledBy: input.userId }),
      updatedAt: new Date(),
    })
    .where(eq(account.id, row.id));
  return off ? null : row;
}

export const announceAccountDisabled = (
  account: Pick<AccountRow, "workspaceId" | "id" | "supplierId">,
  userId: string,
) => announce("supplier_portal.disabled", account, userId);

/**
 * Turns an account on again, under its contact's current email: active when
 * it has a password, else invited (and it needs a new invite, since turning
 * it off stopped the old one).
 */
export async function enablePortalAccount(input: {
  workspaceId: string;
  accountId: string;
  userId: string;
}): Promise<PortalAccountView> {
  const account = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, input.workspaceId, input.accountId);
    if (account.status !== "disabled") return null;
    await supplierMayUsePortal(tx, input.workspaceId, account.supplierId);
    const [contact] = await tx
      .select({
        id: supplierContactTable.id,
        email: supplierContactTable.email,
      })
      .from(supplierContactTable)
      .where(eq(supplierContactTable.id, account.contactId))
      .limit(1);
    if (!contact) throw new HTTPException(404, { message: ACCOUNT_NOT_FOUND });
    const [updated] = await tx
      .update(supplierPortalAccountTable)
      .set({
        email: await freeEmail(tx, input.workspaceId, contact),
        status: account.passwordHash ? "active" : "invited",
        disabledAt: null,
        disabledBy: null,
        failedAttempts: 0,
        failedSince: null,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(supplierPortalAccountTable.id, account.id))
      .returning();
    return updated ?? null;
  });
  if (account) await announce("supplier_portal.enabled", account, input.userId);
  return viewOf(input.workspaceId, input.accountId);
}

/** Ends every session of the account; it may sign in again. */
export async function signOutPortalAccount(input: {
  workspaceId: string;
  accountId: string;
  userId: string;
}): Promise<PortalAccountView> {
  const account = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, input.workspaceId, input.accountId);
    await tx
      .delete(supplierPortalSessionTable)
      .where(eq(supplierPortalSessionTable.accountId, account.id));
    return account;
  });
  await announce("supplier_portal.signed_out", account, input.userId);
  return viewOf(input.workspaceId, input.accountId);
}

async function viewOf(workspaceId: string, accountId: string) {
  const [account] = await db
    .select({ supplierId: supplierPortalAccountTable.supplierId })
    .from(supplierPortalAccountTable)
    .where(
      and(
        eq(supplierPortalAccountTable.id, accountId),
        eq(supplierPortalAccountTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  const view = account
    ? (await listPortalAccounts(workspaceId, account.supplierId)).find(
        (row) => row.id === accountId,
      )
    : undefined;
  if (!view) throw new HTTPException(404, { message: ACCOUNT_NOT_FOUND });
  return view;
}
