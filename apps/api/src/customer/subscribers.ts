import { and, asc, eq, ne } from "drizzle-orm";
import { recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import { itemTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { hintRecordReaders, type Need } from "../ws/record-hints";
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

const READ_PERMISSION: Record<CustomerRecordType, Need> = {
  customer: { customer: ["read"] },
  price_list: { customer: ["read"] },
};

void subscribeToEvent<CustomerChangedEvent>(
  CUSTOMER_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "CUSTOMERS_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
        projectId: data.projectId,
      },
      needed,
    );
  },
);

// The named events reach the same screens even where a writer publishes no
// customer.changed; a pair for one record within the window is one hint.
for (const name of Object.values(CUSTOMER_EVENTS)) {
  void subscribeToEvent<CustomerEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.customer?.id) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "CUSTOMERS_CHANGED",
        recordType: "customer",
        recordId: data.customer.id,
      },
      READ_PERMISSION.customer,
    );
  });
}
void subscribeToEvent<PriceListEvent>(PRICE_LIST_EVENT, async (data) => {
  if (!data?.workspaceId || !data.priceListId) return;
  await hintRecordReaders(
    {
      workspaceId: data.workspaceId,
      type: "CUSTOMERS_CHANGED",
      recordType: "price_list",
      recordId: data.priceListId,
    },
    READ_PERMISSION.price_list,
  );
});

// An import changes many customers at once: one hint without an id.
void subscribeToEvent<CustomerImportedEvent>(
  CUSTOMER_IMPORTED_EVENT,
  async (data) => {
    await hintRecordReaders(
      { workspaceId: data.workspaceId, type: "CUSTOMERS_CHANGED" },
      READ_PERMISSION.customer,
    );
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
