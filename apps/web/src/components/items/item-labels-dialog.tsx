import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { LabelSheetDialog } from "@/components/qr/label-sheet-dialog";
import { generateLink } from "@/lib/generate-link";
import type { QrLabel } from "@/lib/qr/targets";

type LabelItem = { id: string; number: string; revision: string; name: string };

/** The item page's path in the web app. */
export function itemPath(workspaceId: string, itemId: string) {
  return `/dashboard/workspace/${encodeURIComponent(workspaceId)}/items/item/${encodeURIComponent(itemId)}`;
}

/** One QR label per item: the code opens the item's page (signed in). */
export function itemQrLabels(
  workspaceId: string,
  items: readonly LabelItem[],
  revLabel: (revision: string) => string,
): QrLabel[] {
  return items.map((item) => ({
    id: item.id,
    url: generateLink(itemPath(workspaceId, item.id)),
    title: item.name,
    subtitle: item.revision
      ? `${item.number} · ${revLabel(item.revision)}`
      : item.number,
  }));
}

/** "Print labels" for chosen items, on the shared label sheets. */
export function ItemLabelsDialog({
  workspaceId,
  items,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  items: readonly LabelItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useMemo(
    () =>
      itemQrLabels(workspaceId, items, (revision) =>
        t("items:revision.label", { revision }),
      ),
    [workspaceId, items, t],
  );
  if (!open) return null;
  return (
    <LabelSheetDialog labels={labels} open={open} onOpenChange={onOpenChange} />
  );
}
