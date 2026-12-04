import { inArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  registerItemTable,
  taskRegisterItemTable,
  taskTable,
} from "../../database/schema";
import type { SetFilterKey } from "./registry";

// Assets and locations linked to the task (asset-register/). Values are
// register item ids of the query's workspace. Never on a public board: the
// register is private to the workspace.

const LINK_ALIAS = "task_asset_filter";
const ITEM_ALIAS = "asset_filter_item";
const link = alias(taskRegisterItemTable, LINK_ALIAS);
const item = alias(registerItemTable, ITEM_ALIAS);

function linkExists(workspaceId: string, condition?: SQL): SQL {
  return sql`exists (
    select 1 from ${taskRegisterItemTable} as ${sql.identifier(LINK_ALIAS)}
    inner join ${registerItemTable} as ${sql.identifier(ITEM_ALIAS)}
      on ${item.id} = ${link.registerItemId}
      and ${item.workspaceId} = ${workspaceId}
    where ${link.taskId} = ${taskTable.id}${condition ? sql` and (${condition})` : sql``}
  )`;
}

export const assetKey: SetFilterKey = {
  key: "asset",
  kind: "set",
  personal: true,
  matchAny: (values, context) =>
    linkExists(context.workspaceId, inArray(link.registerItemId, [...values])),
  isEmpty: (context) => sql`not ${linkExists(context.workspaceId)}`,
};
