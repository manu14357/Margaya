import { eq } from "drizzle-orm";
import {
  itemCategoryTable,
  itemMethodTable,
  itemTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Items: first steps only. Sample items wait for the Items screens; until
// then the card offers no sample data for this module.

registerModuleHelp({
  appKey: "items",
  steps: [
    {
      key: "category",
      done: (workspaceId) =>
        exists(
          itemCategoryTable,
          eq(itemCategoryTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstItem",
      done: (workspaceId) =>
        exists(itemTable, eq(itemTable.workspaceId, workspaceId)),
    },
    {
      key: "method",
      done: (workspaceId) =>
        exists(itemMethodTable, eq(itemMethodTable.workspaceId, workspaceId)),
    },
  ],
});
