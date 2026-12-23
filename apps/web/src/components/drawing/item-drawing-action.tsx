import { useNavigate } from "@tanstack/react-router";
import { CircleDot } from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RecordFileExtra } from "@/components/record-page/record-files";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { useItem } from "@/hooks/queries/item/use-items";
import { useDrawings } from "@/hooks/queries/quality/use-drawings";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

// Item pages load this with their files; the dialog only when it is asked for.
const NewDrawingDialog = lazy(() =>
  import("./drawing-dialogs").then((module) => ({
    default: module.NewDrawingDialog,
  })),
);

const SHEET = /\.(pdf|png|jpe?g)$/i;

/**
 * "Add balloons" on the drawing files of an item, or the way to the drawing
 * that was made of a file before.
 */
export function useItemDrawingAction(
  workspaceId: string,
  itemId: string,
): {
  extraOf: (file: RecordFile) => RecordFileExtra | null;
  dialog: ReactNode;
} {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const quality = useWorkspaceApps(workspaceId).isEnabled("quality");
  const {
    canReadInspectionPlans,
    canUpdateInspectionPlans,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const reads = quality && !isCheckingPermissions && canReadInspectionPlans();
  const edits = reads && canUpdateInspectionPlans();
  const drawings = useDrawings(workspaceId, { itemId }, reads);
  const item = useItem(workspaceId, itemId).data;
  const [file, setFile] = useState<RecordFile | null>(null);
  const open = (drawingId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/drawings/$drawingId",
      params: { workspaceId, drawingId },
    });
  const made = new Map(
    (drawings.data?.drawings ?? []).map((row) => [row.fileName, row.id]),
  );
  return {
    extraOf: (row) => {
      if (!reads || !SHEET.test(row.fileName)) return null;
      const drawingId = made.get(row.fileName);
      if (drawingId) {
        return {
          action: {
            label: t("quality:drawings.fromItem.open"),
            icon: CircleDot,
            onSelect: () => open(drawingId),
          },
        };
      }
      return edits
        ? {
            action: {
              label: t("quality:drawings.fromItem.add"),
              icon: CircleDot,
              onSelect: () => setFile(row),
            },
          }
        : null;
    },
    dialog: file && (
      <Suspense>
        <NewDrawingDialog
          open
          workspaceId={workspaceId}
          onOpenChange={(next) => !next && setFile(null)}
          onCreated={open}
          item={
            item
              ? {
                  id: item.id,
                  number: item.number,
                  name: item.name,
                  revision: item.revision,
                }
              : null
          }
          source={{
            recordType: "item",
            recordId: itemId,
            fileId: file.id,
            fileName: file.fileName,
          }}
        />
      </Suspense>
    ),
  };
}
