import { sql } from "drizzle-orm";
import { schema } from "../database";
import { PLANNED_STATUS } from "../task/scope";

// Whether a file reads as gone (C7), for the asset route's query: it joins the
// file's task, page and project, which these columns name.

const {
  activityTable,
  assetTable,
  columnTable,
  pageTable,
  projectPublicationTable,
  projectTable,
  taskTable,
  workspaceTable,
} = schema;

/** The file's own task, page or project is in the trash. */
export const assetInTrash = sql<boolean>`(${taskTable.deletedAt} is not null or ${pageTable.deletedAt} is not null or ${projectTable.deletedAt} is not null)`;

const linksAsset = (column: string) =>
  sql`${sql.raw(column)} like '%/api/asset/' || ${assetTable.id} || '%'`;

// A live task of a live project in the file's workspace.
const liveHolderTask = sql`holder_project.workspace_id = ${assetTable.workspaceId}
    and holder_project.deleted_at is null
    and holder_task.deleted_at is null`;

/**
 * The holder task is on its project's public board (public-board/board.ts
 * `visibleOnBoard`): the board is live, the task is not archived, not in
 * triage, and in the backlog only when the board shows the backlog.
 */
const holderTaskOnBoard = sql`holder_project.is_public = true
    and holder_project.archived_at is null
    and holder_task.archived_at is null
    and not exists (
      select 1 from ${columnTable} as holder_column
      where holder_column.project_id = holder_task.project_id
        and holder_column.slug = holder_task.status
        and holder_column.status_group = 'triage'
    )
    and (holder_task.status <> ${PLANNED_STATUS} or exists (
      select 1 from ${projectPublicationTable} as holder_publication
      where holder_publication.project_id = holder_task.project_id
        and holder_publication.show_backlog = true
    ))`;

/** The file's project's public board shows public comments. */
export const assetBoardShowsComments = sql<boolean>`exists (
  select 1 from ${projectPublicationTable} as asset_board_comments
  where asset_board_comments.project_id = ${assetTable.projectId}
    and asset_board_comments.comments_enabled = true
)`;

/**
 * The file belongs to what its project's public board shows: the board is
 * live, and the file's task (if any) is on it, by the same rule as
 * `holderTaskOnBoard`. A public project's flag alone is not enough: the board
 * hides triage, archived and (unless shown) backlog tasks, and their files
 * stay the workspace's.
 */
export const assetOnPublicBoard = sql<boolean>`(${projectTable.isPublic} = true
  and ${projectTable.archivedAt} is null
  and (${assetTable.taskId} is null or (
    ${taskTable.archivedAt} is null
    and not exists (
      select 1 from ${columnTable} as asset_task_column
      where asset_task_column.project_id = ${taskTable.projectId}
        and asset_task_column.slug = ${taskTable.status}
        and asset_task_column.status_group = 'triage'
    )
    and (${taskTable.status} <> ${PLANNED_STATUS} or exists (
      select 1 from ${projectPublicationTable} as asset_publication
      where asset_publication.project_id = ${taskTable.projectId}
        and asset_publication.show_backlog = true
    ))
  )))`;

/**
 * In the trash, and nothing live in the workspace shows it. A file is shared
 * by everything that links it: a page duplicate shows the original's files,
 * and a task copy or any other text keeps the links it was given. So a file
 * only goes once no live page, task description or comment on a live task,
 * in a live project, links it. A trashed project doesn't stamp its pages, so
 * the holder's project is checked too. The CASE keeps the searches to files
 * in the trash.
 */
export const assetGone = sql<boolean>`case when ${assetInTrash} then not exists (
  select 1 from ${pageTable} as holder
  left join ${projectTable} as holder_project on holder_project.id = holder.project_id
  where holder.workspace_id = ${assetTable.workspaceId}
    and holder.deleted_at is null
    and holder_project.deleted_at is null
    and ${linksAsset("holder.content_markdown")}
) and not exists (
  select 1 from ${taskTable} as holder_task
  inner join ${projectTable} as holder_project on holder_project.id = holder_task.project_id
  where ${liveHolderTask}
    and ${linksAsset("holder_task.description")}
) and not exists (
  select 1 from ${activityTable} as holder_comment
  inner join ${taskTable} as holder_task on holder_task.id = holder_comment.task_id
  inner join ${projectTable} as holder_project on holder_project.id = holder_task.project_id
  where ${liveHolderTask}
    and holder_comment.type = 'comment'
    and ${linksAsset("holder_comment.content")}
) else false end`;

/**
 * In the trash, and live public text still shows the file: the description
 * of a task its public board shows, a public comment on one while the board
 * shows comments, or a published page.
 * Only that keeps it readable signed out; whatever else links it, the file is
 * the workspace's alone. The CASE keeps the searches to files in the trash.
 */
export const assetPublicHolder = sql<boolean>`case when ${assetInTrash} then exists (
  select 1 from ${taskTable} as holder_task
  inner join ${projectTable} as holder_project on holder_project.id = holder_task.project_id
  where ${liveHolderTask}
    and ${holderTaskOnBoard}
    and ${linksAsset("holder_task.description")}
) or exists (
  select 1 from ${activityTable} as holder_comment
  inner join ${taskTable} as holder_task on holder_task.id = holder_comment.task_id
  inner join ${projectTable} as holder_project on holder_project.id = holder_task.project_id
  where ${liveHolderTask}
    and ${holderTaskOnBoard}
    and holder_comment.type = 'comment'
    and holder_comment.visibility = 'public'
    and exists (
      select 1 from ${projectPublicationTable} as holder_comments
      where holder_comments.project_id = holder_task.project_id
        and holder_comments.comments_enabled = true
    )
    and ${linksAsset("holder_comment.content")}
) or exists (
  select 1 from ${pageTable} as holder
  inner join ${projectTable} as holder_project on holder_project.id = holder.project_id
  inner join ${workspaceTable} as holder_workspace on holder_workspace.id = holder.workspace_id
  where holder.workspace_id = ${assetTable.workspaceId}
    and holder.deleted_at is null
    and holder.archived_at is null
    and holder.access = 'public'
    and holder.public_token is not null
    and holder_project.deleted_at is null
    and holder_project.archived_at is null
    and holder_project.pages_enabled = true
    and holder_workspace.allow_public_pages = true
    and holder_workspace.deletion_due_at is null
    and ${linksAsset("holder.content_markdown")}
) else false end`;
