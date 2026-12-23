import { useMemo } from "react";
import { LabelSheetDialog } from "@/components/qr/label-sheet-dialog";
import { generateLink } from "@/lib/generate-link";
import type { QrLabel } from "@/lib/qr/targets";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";

// Labels of stock locations and kanban cards, on the shared label sheets and
// label-printer files. The code opens the page; a scan never changes stock.

const inventoryPath = (workspaceId: string) =>
  `/dashboard/workspace/${encodeURIComponent(workspaceId)}/inventory`;

type LabelLocation = { id: string; code: string; name: string };

export function locationQrLabels(
  workspaceId: string,
  locations: readonly LabelLocation[],
): QrLabel[] {
  return locations.map((location) => ({
    id: location.id,
    url: generateLink(
      `${inventoryPath(workspaceId)}/locations/${encodeURIComponent(location.id)}`,
    ),
    title: location.name,
    subtitle: location.code,
  }));
}

type LabelCard = {
  id: string;
  number: string;
  item: { number: string; revision: string; name: string; unitCode: string };
  quantity: string;
  bin: { code: string } | null;
};

/** The card's link carries `tab` and `view`, which the scanner keeps. */
export function kanbanQrLabels(
  workspaceId: string,
  cards: readonly LabelCard[],
  format: (quantity: string, unit: string) => string,
): QrLabel[] {
  return cards.map((card) => ({
    id: card.id,
    url: generateLink(
      `${inventoryPath(workspaceId)}?tab=kanban&view=${encodeURIComponent(card.id)}`,
    ),
    title: [
      card.item.name,
      format(card.quantity, card.item.unitCode),
      card.bin?.code,
    ]
      .filter(Boolean)
      .join(" · "),
    subtitle: `${card.number} · ${stockItemCode(card.item)}`,
  }));
}

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

export function LocationLabelsDialog({
  workspaceId,
  locations,
  ...dialog
}: DialogProps & {
  workspaceId: string;
  locations: readonly LabelLocation[];
}) {
  const labels = useMemo(
    () => locationQrLabels(workspaceId, locations),
    [workspaceId, locations],
  );
  return dialog.open ? <LabelSheetDialog labels={labels} {...dialog} /> : null;
}

export function KanbanLabelsDialog({
  workspaceId,
  cards,
  ...dialog
}: DialogProps & { workspaceId: string; cards: readonly LabelCard[] }) {
  const format = useFormatQuantity();
  return dialog.open ? (
    <LabelSheetDialog
      labels={kanbanQrLabels(workspaceId, cards, format)}
      {...dialog}
    />
  ) : null;
}
