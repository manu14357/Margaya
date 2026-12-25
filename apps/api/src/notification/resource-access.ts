import { and, eq, inArray, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { currentRequestApiKey } from "../api-key/scope";
import db from "../database";
import { notificationTable, userTable } from "../database/schema";
import {
  projectTasksVisibleSql,
  projectVisibleSql,
  roleReadsSql,
} from "../project/visibility";

// Membership, rather than public visibility or global admin privileges, defines
// who may be subscribed to private task activity. Use the same predicate when
// creating, reading and delivering notifications, including historical rows.
// Rows of a trashed task or page, or of a task or page in a trashed project, are
// hidden while it is in the trash (C7) and come back with a restore; so are
// rows of a whiteboard in the trash (comment notifications, C3). Rows of a
// restricted project are hidden from people who may no longer see it.
export function notificationResourceAccess(
  userId: string,
  resourceId: string | null | SQLWrapper,
  resourceType: string | null | SQLWrapper,
) {
  return sql<boolean>`(
    (${resourceId}::text IS NULL AND ${resourceType}::text IS NULL)
    OR (${resourceType}::text = 'task' AND EXISTS (
      SELECT 1 FROM task AS notification_task
      JOIN project AS notification_project ON notification_project.id = notification_task.project_id
      JOIN workspace_member AS notification_member ON notification_member.workspace_id = notification_project.workspace_id
      WHERE notification_task.id = ${resourceId} AND notification_member.user_id = ${userId}
        AND notification_task.deleted_at IS NULL
        AND notification_project.deleted_at IS NULL
        AND ${projectTasksVisibleSql(sql`notification_project.id`, userId)}
    ))
    OR (${resourceType}::text = 'project' AND EXISTS (
      SELECT 1 FROM project AS notification_res_project
      JOIN workspace_member AS notification_member ON notification_member.workspace_id = notification_res_project.workspace_id
      WHERE notification_res_project.id = ${resourceId} AND notification_member.user_id = ${userId}
        AND notification_res_project.deleted_at IS NULL
        AND ${projectVisibleSql(sql`notification_res_project.id`, userId)}
        AND ${roleReadsSql(sql`notification_res_project.id`, userId, "project")}
    ))
    OR (${resourceType}::text = 'workspace' AND EXISTS (
      SELECT 1 FROM workspace_member AS notification_member
      WHERE notification_member.workspace_id = ${resourceId} AND notification_member.user_id = ${userId}
    ))
    OR (${resourceType}::text = 'page' AND EXISTS (
      SELECT 1 FROM page AS notification_page
      JOIN workspace_member AS notification_member ON notification_member.workspace_id = notification_page.workspace_id
      WHERE notification_page.id = ${resourceId} AND notification_member.user_id = ${userId}
        AND (notification_page.access = 'public' OR notification_page.owner_id = ${userId})
        AND notification_page.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM project AS notification_page_project
          WHERE notification_page_project.id = notification_page.project_id
            AND notification_page_project.deleted_at IS NOT NULL
        )
        AND ${projectVisibleSql(sql`notification_page.project_id`, userId)}
    ))
    OR (${resourceType}::text = 'whiteboard' AND EXISTS (
      SELECT 1 FROM whiteboard AS notification_whiteboard
      JOIN project AS notification_whiteboard_project ON notification_whiteboard_project.id = notification_whiteboard.project_id
      JOIN workspace_member AS notification_member ON notification_member.workspace_id = notification_whiteboard.workspace_id
      WHERE notification_whiteboard.id = ${resourceId} AND notification_member.user_id = ${userId}
        AND notification_whiteboard.deleted_at IS NULL
        AND notification_whiteboard_project.deleted_at IS NULL
        AND ${projectVisibleSql(sql`notification_whiteboard.project_id`, userId)}
        -- A page's canvas is as private as the page (page-canvas/): hidden
        -- from all but the owner of a private page (fails closed for an
        -- ownerless one), and while the page is in the trash.
        AND NOT EXISTS (
          SELECT 1 FROM page AS notification_canvas_page
          WHERE notification_canvas_page.canvas_whiteboard_id = notification_whiteboard.id
            AND (notification_canvas_page.deleted_at IS NOT NULL
              OR (notification_canvas_page.access = 'private'
                AND notification_canvas_page.owner_id IS DISTINCT FROM ${userId}))
        )
    ))
  )`;
}

/**
 * On a shared device (shared-device/scope.ts) the person's notifications
 * narrow to tasks of the device's workspace, and of its projects when it is
 * limited to some: no account notices, pages or other workspaces, which a
 * floor tablet can't open. Undefined for any other caller.
 */
export function sharedDeviceNotificationScope(): SQL | undefined {
  const key = currentRequestApiKey();
  const device = key?.sharedDevice;
  if (!device) return undefined;
  const projectIds = key.projectIds?.length ? key.projectIds : null;
  return sql`(${notificationTable.resourceType} = 'task' AND ${notificationTable.resourceId} IN (
    SELECT device_task.id FROM task AS device_task
    JOIN project AS device_project ON device_project.id = device_task.project_id
    WHERE device_project.workspace_id = ${device.workspaceId}
      ${projectIds ? sql`AND ${inArray(sql`device_project.id`, projectIds)}` : sql``}
  ))`;
}

export async function canReceiveResourceNotification(
  userId: string,
  resourceId?: string | null,
  resourceType?: string | null,
) {
  const [user] = await db
    .select({ id: userTable.id })
    .from(userTable)
    .where(
      and(
        eq(userTable.id, userId),
        notificationResourceAccess(
          userId,
          resourceId ?? null,
          resourceType ?? null,
        ),
      ),
    )
    .limit(1);
  return Boolean(user);
}
