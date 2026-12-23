import { currentAutomation } from "../automation-rule/context";
import { subscribeToEvent } from "../events";
import { insertTaskActivity } from "../task-activity/insert-activity";
import { hintRecordReaders } from "../ws/record-hints";

// Task history for asset links: one row per item added or removed, with a
// snapshot of its code and name so it stays readable after edits and
// deletes. A link without a person (a report label's request) writes nothing.

type ItemSnapshot = { id: string; code: string; name: string; kind: string };

subscribeToEvent<{
  taskId?: string;
  userId?: string | null;
  added?: ItemSnapshot[];
  removed?: ItemSnapshot[];
}>("task.assets_changed", async (data) => {
  const actor = data.userId || (currentAutomation() ? null : undefined);
  if (!data.taskId || actor === undefined) return;
  for (const [type, items] of [
    ["asset_linked", data.added ?? []],
    ["asset_unlinked", data.removed ?? []],
  ] as const) {
    for (const item of items) {
      await insertTaskActivity({
        taskId: data.taskId,
        type,
        userId: actor,
        eventData: {
          assetId: item.id,
          code: item.code,
          name: item.name,
          kind: item.kind,
        },
      });
    }
  }
});

// Assets and locations are workspace records: ASSETS_CHANGED with the id
// only, to members who may read them. A bulk import is one trailing hint.
subscribeToEvent<{ workspaceId?: string; itemId?: string }>(
  "asset.changed",
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "ASSETS_CHANGED",
        recordType: "asset",
        recordId: data.itemId ?? null,
      },
      { asset: ["read"] },
    );
  },
);
