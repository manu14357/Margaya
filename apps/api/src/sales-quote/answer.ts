import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  salesQuoteLineTable,
  salesQuoteTable,
  salesReasonTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { SALES_EVENTS } from "../sales/types";
import type { PostingContext } from "../utils/posting";
import {
  announceQuote,
  assertQuoteAllows,
  type LockedQuote,
  onQuote,
  publishQuoteEvent,
  type QuoteCall,
  type QuoteRow,
  quoteHistory,
} from "./core";
import { notifyQuoteAnswered } from "./notify";
import { type SnapshotLine, sentSnapshot } from "./snapshot";

// The customer's answer. It comes from the quote's page (nobody signed in,
// `userId` null) or is written down by hand, and runs the same way: under the
// quote's lock, against what was sent. It names lines and quantities, never a
// price. An answered quote takes no second answer.

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const text = (value: string | null | undefined) => value?.trim() || null;

export type Choice = { lineId: string; breakId: string };

/**
 * The quantity taken per line. Charges always count, so they need not be
 * named. 400 for a line or a quantity that was not offered.
 */
export function chosenBreaks(
  lines: readonly SnapshotLine[],
  choices: readonly Choice[],
): Map<string, string> {
  const offered = new Map(
    lines.filter((line) => !line.noQuote).map((line) => [line.id, line]),
  );
  const taken = new Map<string, string>();
  for (const { lineId, breakId } of choices) {
    const line = offered.get(lineId);
    if (!line?.breaks.some((entry) => entry.id === breakId)) {
      bad("lines: that was not offered");
    }
    if (taken.has(lineId)) bad("lines: choose one quantity per line");
    taken.set(lineId, breakId);
  }
  const goods = [...offered.values()].filter((line) => line.kind === "item");
  if (goods.length > 0 && !goods.some((line) => taken.has(line.id))) {
    bad("lines: choose at least one line");
  }
  for (const line of offered.values()) {
    const [only] = line.breaks;
    if (line.kind === "charge" && only) taken.set(line.id, only.id);
  }
  return taken;
}

export type AcceptInput = {
  /** Who said yes, as the customer. */
  name?: string | null;
  email?: string | null;
  lines: readonly Choice[];
  customerPo?: string | null;
  note?: string | null;
};

/** In the caller's transaction, with the quote locked. */
export async function applyAcceptance(
  context: PostingContext,
  state: LockedQuote,
  input: AcceptInput & { userId: string | null },
): Promise<void> {
  const { tx } = context;
  assertQuoteAllows("accept", state);
  const { quote } = state;
  const offer = sentSnapshot(quote);
  if (!offer) throw new Error("A sent quote has no snapshot");
  const taken = chosenBreaks(offer.lines, input.lines);
  for (const [lineId, breakId] of taken) {
    await tx
      .update(salesQuoteLineTable)
      .set({ acceptedBreakId: breakId })
      .where(
        and(
          eq(salesQuoteLineTable.id, lineId),
          eq(salesQuoteLineTable.quoteId, quote.id),
        ),
      );
  }
  const all = offer.lines.filter((line) => !line.noQuote).length === taken.size;
  await saveAnswer(context, quote, {
    status: all ? "accepted" : "partly_accepted",
    answeredByName: text(input.name),
    answeredByEmail: text(input.email),
    answerRecordedBy: input.userId,
    answerNote: text(input.note),
    customerPo: text(input.customerPo),
  });
}

export async function applyLoss(
  context: PostingContext,
  state: LockedQuote,
  input: {
    userId: string | null;
    name?: string | null;
    email?: string | null;
    reasonId?: string | null;
    note?: string | null;
  },
): Promise<void> {
  // By hand also after the last day: that is when people find out.
  assertQuoteAllows(input.userId === null ? "accept" : "lose", state);
  if (input.reasonId) {
    await assertLostReason(context.tx, state.quote.workspaceId, input.reasonId);
  }
  await saveAnswer(context, state.quote, {
    status: "lost",
    answeredByName: text(input.name),
    answeredByEmail: text(input.email),
    answerRecordedBy: input.userId,
    lostReasonId: input.reasonId ?? null,
    lostNote: text(input.note),
  });
}

async function assertLostReason(
  executor: Executor,
  workspaceId: string,
  reasonId: string,
) {
  const [reason] = await executor
    .select({ id: salesReasonTable.id })
    .from(salesReasonTable)
    .where(
      and(
        eq(salesReasonTable.id, reasonId),
        eq(salesReasonTable.workspaceId, workspaceId),
        eq(salesReasonTable.kind, "lost"),
      ),
    )
    .limit(1);
  if (!reason) bad("reasonId: reason not found");
}

async function saveAnswer(
  context: PostingContext,
  quote: QuoteRow,
  answer: Partial<typeof salesQuoteTable.$inferInsert> & {
    status: "accepted" | "partly_accepted" | "lost";
    answerRecordedBy: string | null;
  },
) {
  const userId = answer.answerRecordedBy;
  const [saved] = await context.tx
    .update(salesQuoteTable)
    .set({
      ...answer,
      answeredAt: new Date(),
      ...(userId ? { updatedBy: userId } : {}),
      updatedAt: new Date(),
    })
    .where(eq(salesQuoteTable.id, quote.id))
    .returning();
  if (!saved) throw new Error("The answer was not saved");
  await quoteHistory(context.tx, quote, answer.status, userId, {
    by: answer.answeredByName ?? null,
    online: userId === null,
  });
  announceQuote(context, quote);
  await publishQuoteEvent(
    context,
    SALES_EVENTS.quoteAnswered,
    saved,
    userId,
    quote.status,
  );
  if (userId === null) {
    context.afterCommit(() => notifyQuoteAnswered(saved));
  }
}

/** Writes down a yes that came by phone, email or paper. */
export async function acceptQuoteByHand(
  call: QuoteCall & { userId: string } & AcceptInput,
): Promise<void> {
  await onQuote(call, "quote_accept", (state, context) =>
    applyAcceptance(context, state, call),
  );
}

export async function loseQuote(
  call: QuoteCall & {
    userId: string;
    reasonId?: string | null;
    note?: string | null;
  },
): Promise<void> {
  await onQuote(call, "quote_lose", (state, context) =>
    applyLoss(context, state, call),
  );
}
