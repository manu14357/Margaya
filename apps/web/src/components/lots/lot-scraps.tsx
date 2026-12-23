import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  RecordSection,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type { LotDetail } from "@/fetchers/lots/lots";
import { listLotScraps, undoLotScrap } from "@/fetchers/lots/lots";
import { lotKeys } from "@/hooks/queries/lots/use-lots";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatCalendarDate } from "@/lib/recurrence";
import { toast } from "@/lib/toast";
import { useFormatQuantity } from "../inventory/quantity";

// What of the lot was scrapped, with one button to take a scrap back. The
// section stays away until there is a scrap to show.

export function LotScraps({
  workspaceId,
  lot,
}: {
  workspaceId: string;
  lot: LotDetail;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const queryClient = useQueryClient();
  const { canReadStock } = useWorkspacePermission();
  const key = [...lotKeys.all(workspaceId), "scraps", lot.id];
  const scraps = useQuery({
    queryKey: key,
    queryFn: () => listLotScraps(workspaceId, lot.id),
    enabled: canReadStock() && lot.stock !== null,
  });
  const undo = useMutation({
    mutationFn: (lineId: string) =>
      undoLotScrap(workspaceId, lot.id, lineId, t("lots:page.scraps.note")),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      toast.success(t("lots:page.scraps.undone"));
      void queryClient.invalidateQueries({
        queryKey: lotKeys.all(workspaceId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["inventory", workspaceId],
      });
    },
    onError: (caught) =>
      toast.error(errorText(caught, t("lots:page.scraps.failed"))),
  });
  const rows = scraps.data?.scraps ?? [];
  if (rows.length === 0) return null;
  const { unitCode } = lot.item;
  return (
    <RecordSection id="lot-scraps" title={t("lots:page.scraps.title")}>
      <ul className="divide-y divide-border/60 rounded-md border bg-card">
        {rows.map((scrap) => (
          <li
            key={`${scrap.documentId}-${scrap.lineId ?? ""}`}
            className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
          >
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-medium tabular-nums">
                {format(scrap.quantity, unitCode)}
              </span>{" "}
              <span className="text-muted-foreground">
                {t("lots:page.scraps.where", {
                  place: scrap.bin
                    ? `${scrap.site.name} · ${scrap.bin.code}`
                    : scrap.site.name,
                  date: formatCalendarDate(scrap.postingDate, i18n.language),
                })}
              </span>
              {scrap.reason && (
                <span className="block text-muted-foreground text-xs">
                  {scrap.reason} · {scrap.number}
                </span>
              )}
            </span>
            {scrap.canUndo && scrap.lineId && (
              <Button
                size="xs"
                variant="outline"
                loading={undo.isPending && undo.variables === scrap.lineId}
                disabled={undo.isPending}
                onClick={() => scrap.lineId && undo.mutate(scrap.lineId)}
              >
                <Undo2 aria-hidden />
                {t("lots:page.scraps.undo")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </RecordSection>
  );
}
