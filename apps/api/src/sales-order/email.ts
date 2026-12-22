import { isSmtpConfigured, sendSupplierOrderEmail } from "@margaya/email";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  customerContactTable,
  postingKeyTable,
  userTable,
} from "../database/schema";
import type { PdfPaper } from "../pdf/spec";
import { pdfTranslator } from "../pdf/text";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { createShareLink, revokeShareLinks } from "../share-link/service";
import { emailAddresses } from "../utils/document-email";
import { assertPreflight, type PostingProblem } from "../utils/posting";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import {
  acknowledgeInHistory,
  assertAllowed,
  type OrderCall,
  onOrder,
} from "./action";
import {
  announceOrder,
  loadOrder,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { renderConfirmation } from "./pdf";

// Sending the order confirmation by email, with its PDF and, if wanted, a
// private link to follow the order. That page never has prices; the PDF does.
//
// A mail can't be taken back, so it is claimed before it goes: one
// transaction takes the dialog's key and marks the order, and only its winner
// sends. When sending fails the claim is undone, so trying again works.

const AGAIN_WITHIN_MS = 2 * 60 * 1000;
const ORDER_EMAILS = createRateLimiter({
  name: "sales-order-email",
  windowSeconds: 60 * 60,
  max: 200,
});

async function senderOf(userId: string) {
  const [user] = await db
    .select({ name: userTable.name, email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return user ?? { name: "", email: "" };
}

/** What the send dialog starts with. No amounts. */
export async function emailDraft(input: OrderCall & { locale: string }) {
  const order = await loadOrder(db, input.workspaceId, input.orderId);
  const [contact] = order.contactId
    ? await db
        .select({
          name: customerContactTable.name,
          email: customerContactTable.email,
        })
        .from(customerContactTable)
        .where(eq(customerContactTable.id, order.contactId))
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
    subject: t("sales:orders.email.subject", values),
    message: [
      contact
        ? t("sales:orders.email.greeting", { name: contact.name })
        : t("sales:orders.email.greetingNoName"),
      t("sales:orders.email.body", values),
      [sender.name, company].filter(Boolean).join("\n"),
    ].join("\n\n"),
    emailedAt: order.emailedAt,
    emailedTo: order.emailedTo,
  };
}

type Emailed = Pick<OrderRow, "emailedAt" | "emailedTo">;

/** The same people again, moments after the last time. */
function againProblems(
  order: Emailed,
  to: string,
  now: Date,
): PostingProblem[] {
  return order.emailedAt &&
    order.emailedTo === to &&
    now.getTime() - order.emailedAt.getTime() < AGAIN_WITHIN_MS
    ? [
        {
          code: "recently_sent",
          severity: "warn",
          message: `This order was sent to ${to} a moment ago.`,
          values: { to },
        },
      ]
    : [];
}

type SendEmail = OrderCall & {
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
};

/** The caller was checked for sales_price:read: the PDF has prices. */
export async function sendOrderEmail(
  call: SendEmail,
): Promise<{ sent: true; replayed: boolean }> {
  if (!isSmtpConfigured()) {
    assertPreflight([
      {
        code: "email_off",
        severity: "block",
        message: "Email isn't set up on this server",
      },
    ]);
  }
  const { to, cc } = emailAddresses(call.to, call.cc);
  const claimedAt = new Date();
  // Kept out of the posting's result, which is stored with the key.
  const claim: {
    link: { id: string; url: string } | null;
    previous: Emailed;
  } = { link: null, previous: { emailedAt: null, emailedTo: null } };
  const { replayed } = await onOrder(
    call,
    "order_send",
    async (order, lines, context) => {
      const { tx } = context;
      await assertAllowed(tx, "send", order, lines);
      const { acknowledged } = assertPreflight(
        againProblems(order, to, claimedAt),
        call.acknowledgedWarnings,
      );
      // In here, a key sent twice counts once.
      await enforceRateLimits([[ORDER_EMAILS, call.workspaceId]]);
      claim.previous = {
        emailedAt: order.emailedAt,
        emailedTo: order.emailedTo,
      };
      await saveOrder(tx, order, { emailedAt: claimedAt, emailedTo: to });
      await acknowledgeInHistory(tx, order, call.userId, acknowledged);
      if (call.includeLink) {
        claim.link = await createShareLink(context, {
          workspaceId: order.workspaceId,
          userId: call.userId,
          kind: "order_status",
          recordType: SALES_ORDER_RECORD_TYPE,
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
      "Sales order: the mail was not sent",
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
      });
      announceOrder(context, order);
    },
  );
  return { sent: true, replayed: false };
}

async function deliver(
  call: SendEmail,
  { to, cc }: { to: string; cc: string | null },
  link: { url: string } | null,
) {
  const t = pdfTranslator(call.locale);
  const [pdf, { displayName: company }, sender] = await Promise.all([
    renderConfirmation({ ...call, prices: true }),
    loadCompanyProfile(db, call.workspaceId),
    senderOf(call.userId),
  ]);
  // A plain letter with a file; the same one suppliers get.
  const result = await sendSupplierOrderEmail(
    to,
    call.subject,
    {
      title: call.subject,
      message: call.message,
      link: link
        ? {
            url: link.url,
            label: t("sales:orders.email.follow"),
            note: t("sales:orders.email.linkNote"),
          }
        : null,
      footer: t("sales:orders.email.footer", { company }),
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
  call: SendEmail,
  claimedAt: Date,
  claim: { link: { id: string } | null; previous: Emailed },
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
          recordType: SALES_ORDER_RECORD_TYPE,
          recordId: call.orderId,
          linkId: claim.link.id,
        });
      }
      // Somebody else may have sent it since; theirs stays.
      if (order.emailedAt?.getTime() === claimedAt.getTime()) {
        await saveOrder(tx, order, claim.previous);
      }
      await orderHistory(tx, order, "send_failed", call.userId);
      announceOrder(context, order);
    },
  );
}
