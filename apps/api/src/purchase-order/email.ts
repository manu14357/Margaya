import { isSmtpConfigured, sendSupplierOrderEmail } from "@margaya/email";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  postingKeyTable,
  supplierContactTable,
  userTable,
} from "../database/schema";
import type { PdfPaper } from "../pdf/spec";
import { pdfTranslator } from "../pdf/text";
import { limitSupplierEmails } from "../purchasing/platform";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { createShareLink, revokeShareLinks } from "../share-link/service";
import { emailAddresses } from "../utils/document-email";
import { assertPreflight, type PostingProblem } from "../utils/posting";
import {
  acknowledgeInHistory,
  assertAllowed,
  type OrderCall,
  onOrder,
  publishOrderEvent,
} from "./action";
import { announceOrder, loadOrder, orderHistory, saveOrder } from "./core";
import { renderOrderPdf } from "./pdf";

// Sending a released order to the supplier, with its PDF and, if wanted, a
// private link to confirm it.
//
// A mail can't be taken back, so it is claimed before it goes: one
// transaction takes the dialog's key and marks the order sent, and only its
// winner sends. A second press finds the key and sends nothing; the same
// people again within two minutes need a confirmation. When sending fails
// the claim is undone, so trying again works.

const AGAIN_WITHIN_MS = 2 * 60 * 1000;

export const EMAIL_OFF = "Email isn't set up on this server";

async function senderOf(userId: string) {
  const [user] = await db
    .select({ name: userTable.name, email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return user ?? { name: "", email: "" };
}

/** What the send dialog starts with. No amounts. */
export async function emailDraft(input: {
  workspaceId: string;
  orderId: string;
  userId: string;
  locale: string;
}) {
  const order = await loadOrder(db, input.workspaceId, input.orderId);
  const [contact] = order.contactId
    ? await db
        .select({
          name: supplierContactTable.name,
          email: supplierContactTable.email,
        })
        .from(supplierContactTable)
        .where(eq(supplierContactTable.id, order.contactId))
    : [];
  const [{ displayName: company }, sender] = await Promise.all([
    loadCompanyProfile(db, input.workspaceId),
    senderOf(input.userId),
  ]);
  const t = pdfTranslator(input.locale);
  const values = { number: order.number, company };
  return {
    available: isSmtpConfigured(),
    to: contact?.email ? [contact.email] : [],
    subject: t("purchasing:orders.email.subject", values),
    message: [
      contact
        ? t("purchasing:orders.email.greeting", { name: contact.name })
        : t("purchasing:orders.email.greetingNoName"),
      t("purchasing:orders.email.body", values),
      [sender.name, company].filter(Boolean).join("\n"),
    ].join("\n\n"),
    sentAt: order.sentAt,
    sentTo: order.sentTo,
  };
}

/** The same people again, moments after the last time. */
export function sentAgainProblem(
  order: { sentAt: Date | null; sentTo: string | null },
  to: string,
  now: Date,
): PostingProblem | null {
  if (
    !order.sentAt ||
    order.sentTo !== to ||
    now.getTime() - order.sentAt.getTime() >= AGAIN_WITHIN_MS
  ) {
    return null;
  }
  return {
    code: "recently_sent",
    severity: "warn",
    message: `This order was sent to ${to} a moment ago.`,
    values: { to },
  };
}

export async function sendOrderEmail(
  call: OrderCall & {
    /** One per dialog: the same key never sends twice. */
    idempotencyKey: string;
    to: readonly string[];
    cc?: readonly string[];
    subject: string;
    message: string;
    includeLink: boolean;
    locale: string;
    paper?: PdfPaper;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ sent: true; replayed: boolean }> {
  if (!isSmtpConfigured()) {
    assertPreflight([
      { code: "email_off", severity: "block", message: EMAIL_OFF },
    ]);
  }
  const { to, cc } = emailAddresses(call.to, call.cc);
  // Kept out of the posting's result, which is stored with the key.
  const claim: {
    link: { id: string; url: string } | null;
    previous: { sentAt: Date | null; sentTo: string | null };
  } = { link: null, previous: { sentAt: null, sentTo: null } };
  const claimedAt = new Date();
  const { replayed } = await onOrder(
    call,
    "order_send",
    async (order, lines, context) => {
      const { tx } = context;
      assertAllowed("send", order, lines);
      const again = sentAgainProblem(order, to, claimedAt);
      const { acknowledged } = assertPreflight(
        again ? [again] : [],
        call.acknowledgedWarnings,
      );
      // In here, a key sent twice counts once.
      await limitSupplierEmails(order.workspaceId);
      claim.previous = { sentAt: order.sentAt, sentTo: order.sentTo };
      await saveOrder(tx, order, { sentAt: claimedAt, sentTo: to });
      await acknowledgeInHistory(tx, order, call.userId, acknowledged);
      if (call.includeLink) {
        claim.link = await createShareLink(context, {
          workspaceId: order.workspaceId,
          userId: call.userId,
          kind: "po_ack",
          recordType: PURCHASE_ORDER_RECORD_TYPE,
          recordId: order.id,
          recipientEmail: to,
        });
      }
      return { sent: true };
    },
  );
  if (replayed) return { sent: true, replayed };

  try {
    await deliver(call, { to, cc }, claim.link);
  } catch (error) {
    console.error(
      "Purchase order: the mail was not sent",
      error instanceof Error ? error.message : error,
    );
    await undoClaim(call, claimedAt, claim);
    throw new HTTPException(502, {
      message: "The mail server didn't take the email. Nothing was sent",
    });
  }
  await onOrder(
    { ...call, idempotencyKey: null },
    "order_sent",
    async (order, _, context) => {
      await orderHistory(context.tx, order, "sent", call.userId, {
        to,
        ...(cc ? { cc } : {}),
        revision: order.revision,
      });
      announceOrder(context, order);
      publishOrderEvent(context, "purchase_order.sent", order, call.userId, {
        revision: order.revision,
      });
    },
  );
  return { sent: true, replayed: false };
}

async function deliver(
  call: Parameters<typeof sendOrderEmail>[0],
  { to, cc }: { to: string; cc: string | null },
  link: { url: string } | null,
) {
  const t = pdfTranslator(call.locale);
  const [pdf, { displayName: company }, sender] = await Promise.all([
    renderOrderPdf({
      workspaceId: call.workspaceId,
      orderId: call.orderId,
      prices: true,
      locale: call.locale,
      paper: call.paper,
    }),
    loadCompanyProfile(db, call.workspaceId),
    senderOf(call.userId),
  ]);
  const result = await sendSupplierOrderEmail(
    to,
    call.subject,
    {
      title: call.subject,
      message: call.message,
      link: link
        ? {
            url: link.url,
            label: t("purchasing:orders.email.confirm"),
            note: t("purchasing:orders.email.linkNote"),
          }
        : null,
      footer: t("purchasing:orders.email.footer", { company }),
    },
    {
      ...(sender.email ? { replyTo: sender.email } : {}),
      ...(cc ? { cc } : {}),
      attachments: [
        {
          filename: pdf.fileName,
          content: pdf.bytes,
          contentType: "application/pdf",
        },
      ],
    },
  );
  if (!result.success) throw new Error(result.reason);
}

async function undoClaim(
  call: OrderCall & { idempotencyKey: string },
  claimedAt: Date,
  claim: {
    link: { id: string } | null;
    previous: { sentAt: Date | null; sentTo: string | null };
  },
) {
  await onOrder(
    { ...call, idempotencyKey: null },
    "order_send_failed",
    async (order, _, context) => {
      const { tx } = context;
      await tx
        .delete(postingKeyTable)
        .where(
          and(
            eq(postingKeyTable.workspaceId, call.workspaceId),
            eq(postingKeyTable.key, call.idempotencyKey),
          ),
        );
      if (claim.link) {
        await revokeShareLinks(context, {
          workspaceId: call.workspaceId,
          userId: call.userId,
          recordType: PURCHASE_ORDER_RECORD_TYPE,
          recordId: call.orderId,
          linkId: claim.link.id,
        });
      }
      // Somebody else may have sent it since; theirs stays.
      if (order.sentAt?.getTime() === claimedAt.getTime()) {
        await saveOrder(tx, order, claim.previous);
      }
      await orderHistory(tx, order, "send_failed", call.userId);
      announceOrder(context, order);
    },
  );
}
