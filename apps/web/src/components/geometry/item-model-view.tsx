import { useState } from "react";
import { RowsSkeleton } from "@/components/maintenance/maintenance-common";
import { RecordModelCard } from "@/components/record-page/record-model-card";
import type { ItemDetail } from "@/fetchers/item/item";
import { useUpdateItem } from "@/hooks/mutations/item/use-item-mutations";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { modelFilesOf, shownModelFile } from "@/lib/record-files/preview";
import { ModelBomSection } from "./model-bom-section";
import { ModelCompareSection } from "./model-compare-section";
import { ModelDimensionsSection } from "./model-dimensions-section";
import { modelRefOf } from "./model-parts-ref";
import { ModelWeightSection } from "./model-weight-section";

/**
 * The item's 3D tab: the model with its parts, and below it what the model
 * can fill in for a person. Without a geometry service the sections that
 * need the parts it reads stay away.
 */
export function ItemModelView({
  workspaceId,
  item,
  canEdit,
  onOpenMethod,
}: {
  workspaceId: string;
  item: ItemDetail;
  canEdit: boolean;
  onOpenMethod: () => void;
}) {
  const ref = { workspaceId, recordType: "item", recordId: item.id };
  const files = useRecordFiles(ref);
  const update = useUpdateItem(workspaceId, item.id);
  const { canCreateItems, canUpdateItemMethods } = useWorkspacePermission();
  const [shownId, setShownId] = useState<string | null>(null);
  if (files.isPending) return <RowsSkeleton rows={6} />;
  const models = modelFilesOf(files.data?.files);
  const file = shownModelFile(models, shownId);
  const model = modelRefOf(file);
  const ready = file?.model?.size != null;

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <RecordModelCard
        {...ref}
        canEdit={canEdit}
        large
        shownId={shownId}
        onShownChange={setShownId}
        onThumbnailSet={async (thumbnail) => {
          await update.mutateAsync({ thumbnailFileId: thumbnail.id });
        }}
      />
      {file && ready && (
        <ModelWeightSection
          key={`weight-${file.id}`}
          workspaceId={workspaceId}
          item={item}
          volume={file.model?.volume ?? null}
          canEdit={canEdit}
        />
      )}
      {file && model && (file.model?.geometry?.dimensions ?? 0) > 0 && (
        <ModelDimensionsSection
          key={`dimensions-${file.id}`}
          workspaceId={workspaceId}
          item={item}
          file={file}
          model={model}
        />
      )}
      {file &&
        model &&
        (file.model?.parts ?? 0) > 1 &&
        item.supply !== "buy" &&
        canUpdateItemMethods() && (
          <ModelBomSection
            key={`bom-${file.id}`}
            workspaceId={workspaceId}
            itemId={item.id}
            model={model}
            canCreateItems={canCreateItems()}
            onSaved={onOpenMethod}
          />
        )}
      {file && (
        <ModelCompareSection
          key={`compare-${file.id}`}
          workspaceId={workspaceId}
          item={item}
          file={file}
          models={models}
        />
      )}
    </div>
  );
}
