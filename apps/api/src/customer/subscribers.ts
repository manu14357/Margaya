import { and, asc, eq, ne } from "drizzle-orm";
import { recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import { itemTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import { copyPartNumbers } from "./parts";
import { copyItemPrices } from "./price-lists";
import {
  CUSTOMER_CHANGED_EVENT,
  CUSTOMER_EVENTS,
  CUSTOMER_IMPORTED_EVENT,
  type CustomerChangedEvent,
  type CustomerEvent,
  type CustomerImportedEvent,
  type CustomerRecordType,
  PRICE_LIST_EVENT,
  type PriceListEvent,
} from "./types";

// The customers' realtime hint: CUSTOMERS_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<
  CustomerRecordType,
  Record<string, readonly string[]>
> = {
  customer: { customer: ["read"] },
  price_list: { customer: ["read"] },
};

void subscribeToEvent<CustomerChangedEvent>(
  CUSTOMER_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    const hint = {
      type: "CUSTOMERS_CHANGED",
      workspaceId: data.workspaceId,
      recordType: data.recordType,
      recordId: data.recordId,
    };
    const readers = await memberIdsWith(data.workspaceId, needed);
    for (const userId of data.projectId
      ? await usersWhoCanSeeProject(data.projectId, readers)
      : readers) {
      broadcastToUser(userId, hint);
    }
  },
);

// An import changes many customers at once: one hint without an id.
void subscribeToEvent<CustomerImportedEvent>(
  CUSTOMER_IMPORTED_EVENT,
  async (data) => {
    const hint = { type: "CUSTOMERS_CHANGED", workspaceId: data.workspaceId };
    const readers = await memberIdsWith(data.workspaceId, {
      customer: ["read"],
    });
    for (const userId of readers) broadcastToUser(userId, hint);
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: "customer.imported",
        target: { type: "customer", id: null, label: null },
        metadata: { created: data.created, updated: data.updated },
        actor: { userId: data.userId },
      }),
    );
  },
);

// Numbers and statuses only: never an address, a price or a note.
const audited = (
  action: "customer.created" | "customer.status_changed" | "customer.deleted",
  data: CustomerEvent,
) =>
  trackAudit(() =>
    recordAudit({
      workspaceId: data.workspaceId,
      action,
      target: {
        type: "customer",
        id: data.customer.id,
        label: data.customer.number,
      },
      metadata: {
        from: data.changes?.status?.old ?? null,
        to: data.changes?.status?.new ?? null,
      },
      actor: { userId: data.userId },
    }),
  );
void subscribeToEvent<CustomerEvent>(CUSTOMER_EVENTS.created, (data) =>
  audited("customer.created", data),
);
void subscribeToEvent<CustomerEvent>(CUSTOMER_EVENTS.updated, async (data) => {
  if (data.changes?.status) await audited("customer.status_changed", data);
});
void subscribeToEvent<CustomerEvent>(CUSTOMER_EVENTS.deleted, (data) =>
  audited("customer.deleted", data),
);

void subscribeToEvent<PriceListEvent>(PRICE_LIST_EVENT, async (data) => {
  await trackAudit(() =>
    recordAudit({
      workspaceId: data.workspaceId,
      action: "price_list.changed",
      target: {
        type: "price_list",
        id: data.priceListId,
        label: data.name,
      },
      metadata: { change: data.change },
      actor: { userId: data.userId },
    }),
  );
});

// A new revision is sold at the prices and under the customers' numbers of
// the one it replaces, until someone changes them.
void subscribeToEvent<{ workspaceId?: string; itemId?: string }>(
  "item.revision_created",
  async (data) => {
    const { workspaceId, itemId } = data;
    if (!workspaceId || !itemId) return;
    const [item] = await db
      .select({
        id: itemTable.id,
        number: itemTable.number,
        kind: itemTable.kind,
      })
      .from(itemTable)
      .where(
        and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!item) return;
    const [source] = await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, workspaceId),
          eq(itemTable.number, item.number),
          eq(itemTable.kind, item.kind),
          eq(itemTable.isCurrentRevision, true),
          ne(itemTable.id, item.id),
        ),
      )
      .orderBy(asc(itemTable.createdAt))
      .limit(1);
    if (!source) return;
    await db.transaction(async (tx) => {
      await copyPartNumbers(tx, source.id, item.id);
      await copyItemPrices(tx, source.id, item.id);
    });
  },
);
