import { clearCadCache } from "@margaya/file-preview";
import { useItemDrawingAction } from "@/components/drawing/item-drawing-action";
import { registerItemPagePart } from "@/components/items/item-changes-slot";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { useUpdateItem } from "@/hooks/mutations/item/use-item-mutations";
import { onSignOut } from "@/lib/sign-out";
import { RecordFields } from "./record-fields";
import { RecordFiles } from "./record-files";
import { RecordModelCard } from "./record-model-card";
import { RecordTags } from "./record-tags";

// The shared record parts on the item page: the 3D model and files (with
// the item's thumbnail), custom fields and tags. Imported once from
// src/feature-registrations.ts.

type ItemFilesProps = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  canEdit: boolean;
  compact?: boolean;
};

/** An item's 3D model; the side shown can become its thumbnail. */
function ItemModel(props: Omit<ItemFilesProps, "compact">) {
  const update = useUpdateItem(props.workspaceId, props.recordId);
  return (
    <RecordModelCard
      {...props}
      onThumbnailSet={async (file: RecordFile) => {
        await update.mutateAsync({ thumbnailFileId: file.id });
      }}
    />
  );
}

/** An item's files; a captured 3D view or a picture becomes its thumbnail. */
function ItemFiles(props: ItemFilesProps) {
  const update = useUpdateItem(props.workspaceId, props.recordId);
  const drawings = useItemDrawingAction(props.workspaceId, props.recordId);
  return (
    <>
      <RecordFiles
        {...props}
        onThumbnailSet={async (file: RecordFile) => {
          await update.mutateAsync({ thumbnailFileId: file.id });
        }}
        extraOf={drawings.extraOf}
      />
      {drawings.dialog}
    </>
  );
}

registerItemPagePart("model", ItemModel);
registerItemPagePart("files", ItemFiles);
registerItemPagePart("fields", RecordFields);
registerItemPagePart("tags", RecordTags);

// Converted CAD models are cached in this browser (IndexedDB); signing out
// clears them, so the next person on the machine never sees them.
onSignOut(() => {
  void clearCadCache().catch(() => undefined);
});
