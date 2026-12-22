import {
  type CountEntryInput,
  type MoveStockInput,
  moveStock,
  recordCountEntry,
} from "@/fetchers/inventory/counts";
import {
  type SetPickingLineInput,
  setPickingLine,
} from "@/fetchers/inventory/picking";
import {
  type IssueInput,
  issueMaterial,
  type ReturnInput,
  returnMaterial,
} from "@/fetchers/production/materials";
import { type ReceiveInput, receiveOrder } from "@/fetchers/purchasing/orders";
import { sendOrQueue } from "./runtime";
import type { OutboxItem, OutboxKind } from "./store";

// Stock writes made at a shelf or a machine with bad wifi: material issued
// to and returned from an order, a move, a count entry, a picked line and a
// purchase-order receipt. Each route takes the outbox key in its body, so a
// replay posts once, and every one of them replays in the order it was made.
// A refusal on replay (the stock is gone, someone counted first) needs
// attention in the outbox with the server's reason.

export type StockKind = OutboxKind & `stock.${string}`;

/** What one stock write is about, by kind. */
export type StockRef = {
  "stock.issue": { orderId: string };
  "stock.return": { orderId: string };
  // Nothing beyond the workspace. Not Record<string, never>: intersected
  // with the payload, that would make workspaceId `never`.
  "stock.move": Record<never, never>;
  "stock.count": { countId: string };
  "stock.pick": { documentId: string; lineId: string };
  "stock.receipt": { orderId: string };
};

type StockInput = {
  "stock.issue": IssueInput;
  "stock.return": ReturnInput;
  "stock.move": MoveStockInput;
  "stock.count": CountEntryInput;
  "stock.pick": SetPickingLineInput;
  "stock.receipt": ReceiveInput;
};

export type StockPayload<K extends StockKind = StockKind> = {
  workspaceId: string;
  input: Omit<StockInput[K & keyof StockInput], "idempotencyKey">;
  /** Set when a person sends it again after reading its warnings. */
  acknowledgedWarnings?: string[];
} & StockRef[K & keyof StockRef];

/** The server's answer, or null while the write waits on this device. */
export type StockSent<T> =
  | { queued: false; data: T }
  | { queued: true; data: null };

type Extra = { acknowledgedWarnings?: string[]; idempotencyKey?: string };

/** Each kind's request, given its payload and the warnings and key to add. */
const senders: {
  [K in keyof StockInput]: (
    payload: StockPayload<K>,
    extra: Extra,
  ) => Promise<unknown>;
} = {
  "stock.issue": ({ workspaceId, orderId, input }, extra) =>
    issueMaterial({ workspaceId, orderId }, { ...input, ...extra }),
  "stock.return": ({ workspaceId, orderId, input }, extra) =>
    returnMaterial({ workspaceId, orderId }, { ...input, ...extra }),
  "stock.move": ({ workspaceId, input }, extra) =>
    moveStock(workspaceId, { ...input, ...extra }),
  "stock.count": ({ workspaceId, countId, input }, extra) =>
    recordCountEntry(workspaceId, countId, { ...input, ...extra }),
  "stock.pick": ({ workspaceId, documentId, lineId, input }, extra) =>
    setPickingLine(workspaceId, documentId, lineId, { ...input, ...extra }),
  "stock.receipt": ({ workspaceId, orderId, input }, extra) =>
    receiveOrder({ workspaceId, orderId }, { ...input, ...extra }),
};

function call<K extends keyof StockInput>(
  kind: K,
  payload: StockPayload<K>,
  key: string | undefined,
): Promise<unknown> {
  const send: (payload: StockPayload<K>, extra: Extra) => Promise<unknown> =
    senders[kind];
  return send(payload, {
    ...(payload.acknowledgedWarnings && {
      acknowledgedWarnings: payload.acknowledgedWarnings,
    }),
    ...(key && { idempotencyKey: key }),
  });
}

/** The outbox's sender for stock kinds. */
export function sendStockChange(item: OutboxItem): Promise<unknown> {
  return call(
    item.kind as keyof StockInput,
    item.payload as StockPayload,
    item.idempotencyKey,
  );
}

/**
 * Sends a stock write now, or keeps it on this device while the server
 * can't be reached. A key the caller made (for a resend after a lost answer)
 * is used where the write goes straight out without an outbox.
 */
export async function sendStockOrQueue<K extends keyof StockInput, T>({
  kind,
  summary,
  payload,
  idempotencyKey,
  send,
}: {
  kind: K;
  summary: string;
  payload: StockPayload<K>;
  idempotencyKey?: string | null;
  /** The screen's own online call (its mutation), given the keyed input. */
  send?: (input: StockInput[K]) => Promise<T>;
}): Promise<StockSent<T>> {
  // The key is the outbox's, never one kept in the payload.
  const { idempotencyKey: _ignored, ...input } = payload.input as Record<
    string,
    unknown
  >;
  const kept = { ...payload, input } as StockPayload<K>;
  const outcome = await sendOrQueue({
    change: {
      kind,
      workspaceId: payload.workspaceId,
      summary,
      payload: kept as unknown as Record<string, unknown>,
    },
    direct: (key) => {
      const used = key ?? idempotencyKey ?? undefined;
      if (!send) return call(kind, kept, used) as Promise<T>;
      return send({
        ...kept.input,
        ...(kept.acknowledgedWarnings && {
          acknowledgedWarnings: kept.acknowledgedWarnings,
        }),
        ...(used && { idempotencyKey: used }),
      } as StockInput[K]);
    },
  });
  return outcome.queued
    ? { queued: true, data: null }
    : { queued: false, data: outcome.data };
}
