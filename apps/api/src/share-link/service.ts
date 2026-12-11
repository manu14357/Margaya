import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  purchasingSettingsTable,
  type ShareLinkKind,
  shareLinkTable,
} from "../database/schema";
import { isPurchasingAppOn, recordEvent } from "../purchasing/platform";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";

// Links for people outside the workspace. The rules every kind follows:
//
// - The token is 32 random bytes. Only its SHA-256 hash is stored, so the
//   database, a backup or a log can't open a link. The URL is returned once,
//   when the link is made.
// - The token never goes into events, history, errors or logs. The public
//   API reads it from a header, not from its URL, for the same reason.
// - An answer that carries a link is never kept for replay: don't give
//   withSafePosting an idempotency key, or a route idempotent(), around a
//   createShareLink whose URL is in the result (both store the answer).
// - Unknown, malformed, expired, revoked, of another kind, cancelled record
//   and module off all answer the same 404, so a stranger learns nothing.

export type ShareLinkRow = typeof shareLinkTable.$inferSelect;

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type LinkContext = { tx: Transaction };

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const MAX_LINK_DAYS = 365;
const DEFAULT_LINK_DAYS = 30;
/** Live links one record may have; more is a sign of a runaway client. */
const MAX_LIVE_LINKS = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Reloads within this time count as one visit. */
const VISIT_MINUTES = 5;

/** Where each kind opens in the web app, and the record it is about. */
export const SHARE_LINK_TARGETS: Record<
  ShareLinkKind,
  { path: string; recordType: string }
> = {
  supplier_quote: {
    path: "/supplier-quote",
    recordType: SUPPLIER_QUOTE_RECORD_TYPE,
  },
  po_ack: {
    path: "/order-confirmation",
    recordType: PURCHASE_ORDER_RECORD_TYPE,
  },
};

const LINK_UNAVAILABLE = "This link isn't available";

/** The one answer for every link that can't be used, whatever the reason. */
export function shareLinkUnavailable(): HTTPException {
  return new HTTPException(404, { message: LINK_UNAVAILABLE });
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function clientUrl() {
  return (process.env.MARGAYA_CLIENT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
}

const notExpired = () => gt(shareLinkTable.expiresAt, new Date());

/**
 * Makes a link to a record, in the caller's transaction. The caller has
 * checked the record, its workspace and the person's permission. The URL is
 * shown once: it can't be read back later, only replaced by a new link.
 */
export async function createShareLink(
  { tx }: LinkContext,
  input: {
    workspaceId: string;
    userId: string;
    kind: ShareLinkKind;
    recordType: string;
    recordId: string;
    recipientName?: string | null;
    recipientEmail?: string | null;
    /** 1 to 365; the workspace's own default when left out. */
    expiresInDays?: number | null;
  },
): Promise<{ id: string; url: string; expiresAt: Date }> {
  const target = SHARE_LINK_TARGETS[input.kind];
  if (target.recordType !== input.recordType) {
    throw new HTTPException(400, {
      message: `A ${input.kind} link can't open a ${input.recordType}`,
    });
  }
  let days = input.expiresInDays ?? null;
  if (days === null) {
    const [settings] = await tx
      .select({ days: purchasingSettingsTable.shareLinkDays })
      .from(purchasingSettingsTable)
      .where(eq(purchasingSettingsTable.workspaceId, input.workspaceId))
      .limit(1);
    days = settings?.days ?? DEFAULT_LINK_DAYS;
  }
  if (!Number.isInteger(days) || days < 1 || days > MAX_LINK_DAYS) {
    throw new HTTPException(400, {
      message: `expiresInDays: from 1 to ${MAX_LINK_DAYS}`,
    });
  }
  const [live] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(shareLinkTable)
    .where(
      and(
        eq(shareLinkTable.workspaceId, input.workspaceId),
        eq(shareLinkTable.recordType, input.recordType),
        eq(shareLinkTable.recordId, input.recordId),
        isNull(shareLinkTable.revokedAt),
        notExpired(),
      ),
    );
  if ((live?.count ?? 0) >= MAX_LIVE_LINKS) {
    throw new HTTPException(422, {
      message: `This record already has ${MAX_LIVE_LINKS} live links. Turn one off first`,
    });
  }

  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(Date.now() + days * DAY_MS);
  const [row] = await tx
    .insert(shareLinkTable)
    .values({
      workspaceId: input.workspaceId,
      kind: input.kind,
      recordType: input.recordType,
      recordId: input.recordId,
      tokenHash: hashToken(token),
      recipientName: input.recipientName?.trim() || null,
      recipientEmail: input.recipientEmail?.trim() || null,
      expiresAt,
      createdBy: input.userId,
    })
    .returning({ id: shareLinkTable.id });
  if (!row) throw new Error("The share link was not saved");
  await recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: input.recordType,
    recordId: input.recordId,
    action: "link_created",
    actorId: input.userId,
    changes: input.recipientEmail ? { recipient: input.recipientEmail } : null,
  });
  return {
    id: row.id,
    url: `${clientUrl()}${target.path}/${token}`,
    expiresAt,
  };
}

/** Turns off every live link of a record; they stop working at commit. */
export async function revokeShareLinks(
  { tx }: LinkContext,
  input: {
    workspaceId: string;
    userId: string | null;
    recordType: string;
    recordId: string;
    /** Only this link. */
    linkId?: string;
  },
): Promise<number> {
  const rows = await tx
    .update(shareLinkTable)
    .set({ revokedAt: new Date(), revokedBy: input.userId })
    .where(
      and(
        eq(shareLinkTable.workspaceId, input.workspaceId),
        eq(shareLinkTable.recordType, input.recordType),
        eq(shareLinkTable.recordId, input.recordId),
        isNull(shareLinkTable.revokedAt),
        input.linkId ? eq(shareLinkTable.id, input.linkId) : undefined,
      ),
    )
    .returning({ id: shareLinkTable.id });
  if (rows.length > 0) {
    await recordEvent(tx, {
      workspaceId: input.workspaceId,
      recordType: input.recordType,
      recordId: input.recordId,
      action: "link_revoked",
      actorId: input.userId,
      changes: { count: rows.length },
    });
  }
  return rows.length;
}

/**
 * The live link a token opens. Every other case throws the same 404. The
 * record's own state (a cancelled quote) is the caller's to check, with
 * shareLinkUnavailable() as the answer.
 */
export async function resolveShareLink(
  token: string | null | undefined,
  kind: ShareLinkKind,
): Promise<ShareLinkRow> {
  if (!token || !TOKEN_PATTERN.test(token)) throw shareLinkUnavailable();
  const [link] = await db
    .select()
    .from(shareLinkTable)
    .where(
      and(
        eq(shareLinkTable.tokenHash, hashToken(token)),
        eq(shareLinkTable.kind, kind),
        isNull(shareLinkTable.revokedAt),
        notExpired(),
      ),
    )
    .limit(1);
  if (!link || !(await isPurchasingAppOn(link.workspaceId))) {
    throw shareLinkUnavailable();
  }
  return link;
}

/**
 * Re-checks a resolved link under a lock, inside the transaction of an
 * answer, so a link revoked a moment ago writes nothing.
 */
export async function lockShareLink(
  { tx }: LinkContext,
  linkId: string,
): Promise<ShareLinkRow> {
  const [link] = await tx
    .select()
    .from(shareLinkTable)
    .where(
      and(
        eq(shareLinkTable.id, linkId),
        isNull(shareLinkTable.revokedAt),
        notExpired(),
      ),
    )
    .limit(1)
    .for("update");
  if (!link) throw shareLinkUnavailable();
  return link;
}

/** Counts a visit. Reloads within a few minutes are one visit. */
export async function recordShareLinkOpened(linkId: string): Promise<void> {
  await db
    .update(shareLinkTable)
    .set({
      firstOpenedAt: sql`coalesce(${shareLinkTable.firstOpenedAt}, now())`,
      lastOpenedAt: sql`now()`,
      openCount: sql`${shareLinkTable.openCount} + case when ${shareLinkTable.lastOpenedAt} is null or ${shareLinkTable.lastOpenedAt} < now() - make_interval(mins => ${VISIT_MINUTES}) then 1 else 0 end`,
    })
    .where(eq(shareLinkTable.id, linkId));
}

/** Notes that the person outside finished: submitted, declined, confirmed. */
export async function markShareLinkAnswered(
  { tx }: LinkContext,
  linkId: string,
): Promise<void> {
  await tx
    .update(shareLinkTable)
    .set({ answeredAt: new Date() })
    .where(eq(shareLinkTable.id, linkId));
}

/** A record's links, newest first. Never the hash. */
export async function listShareLinks(input: {
  workspaceId: string;
  recordType: string;
  recordId: string;
}) {
  return db
    .select({
      id: shareLinkTable.id,
      kind: shareLinkTable.kind,
      recipientName: shareLinkTable.recipientName,
      recipientEmail: shareLinkTable.recipientEmail,
      expiresAt: shareLinkTable.expiresAt,
      revokedAt: shareLinkTable.revokedAt,
      firstOpenedAt: shareLinkTable.firstOpenedAt,
      lastOpenedAt: shareLinkTable.lastOpenedAt,
      openCount: shareLinkTable.openCount,
      answeredAt: shareLinkTable.answeredAt,
      createdAt: shareLinkTable.createdAt,
    })
    .from(shareLinkTable)
    .where(
      and(
        eq(shareLinkTable.workspaceId, input.workspaceId),
        eq(shareLinkTable.recordType, input.recordType),
        eq(shareLinkTable.recordId, input.recordId),
      ),
    )
    .orderBy(desc(shareLinkTable.createdAt))
    .limit(100);
}
