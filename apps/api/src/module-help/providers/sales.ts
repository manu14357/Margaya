import { and, eq, inArray } from "drizzle-orm";
import {
  customerTable,
  salesOrderTable,
  salesQuoteTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Sales: first steps only. A quote counts once it was sent (whatever its
// answer since), an order once it was confirmed.

const SENT_QUOTE = [
  "sent",
  "accepted",
  "partly_accepted",
  "lost",
  "expired",
  "replaced",
] as const;
const CONFIRMED_ORDER = [
  "open",
  "partly_shipped",
  "shipped",
  "closed",
] as const;

registerModuleHelp({
  appKey: "sales",
  steps: [
    {
      key: "firstCustomer",
      done: (workspaceId) =>
        exists(customerTable, eq(customerTable.workspaceId, workspaceId)),
    },
    {
      key: "firstQuote",
      done: (workspaceId) =>
        exists(
          salesQuoteTable,
          and(
            eq(salesQuoteTable.workspaceId, workspaceId),
            inArray(salesQuoteTable.status, [...SENT_QUOTE]),
          ),
        ),
    },
    {
      key: "firstOrder",
      done: (workspaceId) =>
        exists(
          salesOrderTable,
          and(
            eq(salesOrderTable.workspaceId, workspaceId),
            inArray(salesOrderTable.status, [...CONFIRMED_ORDER]),
          ),
        ),
    },
  ],
});
