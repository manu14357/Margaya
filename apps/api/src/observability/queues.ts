import { and, count, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import db from "../database";
import {
  geometryModelTable,
  notificationEmailQueueTable,
  webhookDeliveryTable,
} from "../database/schema";

// Backlogs of the PostgreSQL-backed queues. They are instance-wide (every
// replica reads the same tables), so a dashboard should not sum them.

export type QueueBacklogs = {
  /** Notification emails waiting for their batch window or a retry. */
  emailBacklog: number;
  /** Webhook deliveries not yet delivered or given up on. */
  webhookPending: number;
  /** Webhook deliveries that used up their retries in the last 24 hours. */
  webhookFailed24h: number;
  /** 3D files waiting for the geometry service. */
  geometryPending: number;
  /** Bytes stored of what the service made. */
  geometryBytes: number;
};

export async function readQueueBacklogs(
  now = new Date(),
): Promise<QueueBacklogs> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [email, pending, failed, models, stored] = await Promise.all([
    db.select({ value: count() }).from(notificationEmailQueueTable),
    db
      .select({ value: count() })
      .from(webhookDeliveryTable)
      .where(eq(webhookDeliveryTable.status, "pending")),
    db
      .select({ value: count() })
      .from(webhookDeliveryTable)
      .where(
        and(
          eq(webhookDeliveryTable.status, "failed"),
          gte(webhookDeliveryTable.createdAt, since),
        ),
      ),
    db
      .select({ value: count() })
      .from(geometryModelTable)
      .where(
        and(
          inArray(geometryModelTable.status, ["queued", "running"]),
          // A deleted file's row only waits to be cleared.
          sql`num_nonnulls(${geometryModelTable.fileId}, ${geometryModelTable.assetId}) = 1`,
        ),
      ),
    // Revisions that share a file share its folder, which counts once.
    db.select({ value: sql<string>`coalesce(sum(bytes), 0)` }).from(
      db
        .selectDistinct({
          folder: geometryModelTable.folderKey,
          bytes:
            sql<number>`coalesce(${geometryModelTable.webBytes}, 0) + coalesce(${geometryModelTable.posterBytes}, 0) + coalesce(${geometryModelTable.treeBytes}, 0) + coalesce(${geometryModelTable.pmiBytes}, 0)`.as(
              "bytes",
            ),
        })
        .from(geometryModelTable)
        .where(isNotNull(geometryModelTable.folderKey))
        .as("folders"),
    ),
  ]);
  return {
    emailBacklog: Number(email[0]?.value ?? 0),
    webhookPending: Number(pending[0]?.value ?? 0),
    webhookFailed24h: Number(failed[0]?.value ?? 0),
    geometryPending: Number(models[0]?.value ?? 0),
    geometryBytes: Number(stored[0]?.value ?? 0),
  };
}
