import { useMemo } from "react";
import { stockItemCode } from "@/components/inventory/pickers";
import { useDay } from "@/components/purchasing/quote-ui";
import { LabelSheetDialog } from "@/components/qr/label-sheet-dialog";
import { generateLink } from "@/lib/generate-link";
import type { QrLabel } from "@/lib/qr/targets";

// Labels of batches and serial numbers, on the shared label sheets and
// label-printer files. The code opens the lot's page.

type LabelLot = {
  id: string;
  number: string;
  expiresOn: string | null;
  item: { number: string; revision: string; name: string };
};

export function lotQrLabels(
  workspaceId: string,
  lots: readonly LabelLot[],
  day: (value: string) => string,
): QrLabel[] {
  return lots.map((lot) => ({
    id: lot.id,
    url: generateLink(
      `/dashboard/workspace/${encodeURIComponent(workspaceId)}/lots/lot/${encodeURIComponent(lot.id)}`,
    ),
    title: [lot.number, lot.expiresOn && day(lot.expiresOn)]
      .filter(Boolean)
      .join(" · "),
    subtitle: `${stockItemCode(lot.item)} ${lot.item.name}`,
  }));
}

export function LotLabelsDialog({
  workspaceId,
  lots,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  lots: readonly LabelLot[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const day = useDay();
  // biome-ignore lint/correctness/useExhaustiveDependencies: day follows the language only
  const labels = useMemo(
    () => lotQrLabels(workspaceId, lots, day),
    [workspaceId, lots],
  );
  return open ? (
    <LabelSheetDialog labels={labels} open onOpenChange={onOpenChange} />
  ) : null;
}
