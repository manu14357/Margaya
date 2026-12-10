import { sql } from "drizzle-orm";
import db from "../database";
import type { TaskFingerprint } from "./state";

type Reader = Pick<typeof db, "execute">;

type FingerprintRow = {
  id: string;
  title: string;
  description: string;
  fields: string;
  attachments: string;
};

/**
 * What an approval covers, as one hash per part: the title, the
 * description, the custom field values and the attachment list. Status,
 * position, assignees, dates and labels are left out, so moving an approved
 * task (or reassigning it) never reads as a change. Empty field values count
 * as no value. Formula values are left out too: they are derived, and a date
 * change (itself excluded) can recompute them. One statement for any number
 * of tasks.
 *
 * An NCR's affected material and its dispositions count as fields,
 * so changing what an MRB approved makes the approval stale. A task with no
 * NCR lines hashes exactly as before.
 */
export async function taskFingerprints(
  taskIds: readonly string[],
  reader: Reader = db,
): Promise<Map<string, TaskFingerprint>> {
  const ids = [...new Set(taskIds)];
  if (ids.length === 0) return new Map();
  const result = await reader.execute<FingerprintRow>(sql`
    select t.id,
      md5(coalesce(t.title, '')) as title,
      md5(coalesce(t.description, '')) as description,
      md5(coalesce((
        select string_agg(v.field_id || '=' || v.value, '|' order by v.field_id)
        from custom_field_value v
        join custom_field_definition d on d.id = v.field_id
        where v.task_id = t.id and v.value is not null and v.value <> ''
          and d.type <> 'formula'
      ), '') || coalesce('#ncr:' || (
        select string_agg(
          l.id || ':' || coalesce(l.description, '') || ':'
            || coalesce(l.lot_or_serial, '') || ':'
            || coalesce(l.quantity::text, '') || ':' || l.disposition,
          '|' order by l.id)
        from quality_issue_line l
        join quality_issue q on q.id = l.issue_id
        where q.task_id = t.id
      ), '')) as fields,
      md5(coalesce((
        select string_agg(a.id, '|' order by a.id)
        from asset a
        where a.task_id = t.id and a.surface = 'attachment'
      ), '')) as attachments
    from task t
    where t.id = any(${sql.param(ids)}::text[])
  `);
  const out = new Map<string, TaskFingerprint>();
  for (const row of result.rows) {
    out.set(row.id, {
      title: row.title,
      description: row.description,
      fields: row.fields,
      attachments: row.attachments,
    });
  }
  return out;
}

export async function taskFingerprint(
  taskId: string,
  reader: Reader = db,
): Promise<TaskFingerprint | null> {
  return (await taskFingerprints([taskId], reader)).get(taskId) ?? null;
}
