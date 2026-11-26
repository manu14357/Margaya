import { sql } from "drizzle-orm";
import db from "../database";
import {
  commentThreadTable,
  pageCommentTable,
  threadCommentTable,
} from "../database/schema";

// Flat page comments became page-level threads in migration 0053, which copies
// them once. During a rolling upgrade an older API instance can still write
// page_comment rows after that copy ran; nothing reads that table any more,
// so those comments would disappear. This repeats the copy at every boot for
// the rows that are still missing. Ids are reused (thread id = comment id =
// old id), so old notifications keep resolving, and a second boot writes
// nothing. page_comment timestamps are UTC wall times without a zone.
export async function migratePageCommentThreads() {
  const counts = await db.transaction(async (tx) => {
    const threads = await tx.execute(sql`
      INSERT INTO ${commentThreadTable}
        (id, page_id, anchor_kind, created_by_id, created_at, updated_at)
      SELECT pc.id, pc.page_id, 'page', pc.user_id,
        pc.created_at AT TIME ZONE 'UTC', pc.updated_at AT TIME ZONE 'UTC'
      FROM ${pageCommentTable} AS pc
      WHERE NOT EXISTS (
        SELECT 1 FROM ${commentThreadTable} AS t WHERE t.id = pc.id
      )
      ON CONFLICT (id) DO NOTHING
    `);
    const comments = await tx.execute(sql`
      INSERT INTO ${threadCommentTable}
        (id, thread_id, user_id, content, created_at, updated_at)
      SELECT pc.id, pc.id, pc.user_id, pc.content,
        pc.created_at AT TIME ZONE 'UTC', pc.updated_at AT TIME ZONE 'UTC'
      FROM ${pageCommentTable} AS pc
      WHERE EXISTS (
          SELECT 1 FROM ${commentThreadTable} AS t WHERE t.id = pc.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM ${threadCommentTable} AS c WHERE c.id = pc.id
        )
      ON CONFLICT (id) DO NOTHING
    `);
    return {
      threads: threads.rowCount ?? 0,
      comments: comments.rowCount ?? 0,
    };
  });
  if (counts.threads > 0 || counts.comments > 0) {
    console.log(
      `✅ Moved ${counts.comments} page comment(s) into ${counts.threads} thread(s)`,
    );
  }
}
