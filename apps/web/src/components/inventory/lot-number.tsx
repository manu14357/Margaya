import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/maintenance/datetime";
import { LotLink, type LotStatus } from "../lots/lot-status";

/** A batch or serial number on an Inventory screen; a link to its page. */
export function LotNumber({
  workspaceId,
  lot,
  className,
}: {
  workspaceId: string;
  lot: { id?: string; number: string };
  className?: string;
}) {
  const { canReadLots } = useWorkspacePermission();
  const style = cn("min-w-0 break-all font-mono", className);
  return lot.id && canReadLots() ? (
    <LotLink
      workspaceId={workspaceId}
      lotId={lot.id}
      number={lot.number}
      className={style}
    />
  ) : (
    <span className={style}>{lot.number}</span>
  );
}

/** A lot in one line of text: its number, why it can't be used, its expiry. */
export function useLotText() {
  const { t, i18n } = useTranslation();
  return (lot: {
    number: string;
    status?: LotStatus;
    expiresOn?: string | null;
  }) =>
    [
      lot.number,
      lot.status === "on_hold" && t("lots:list.status.on_hold"),
      lot.status === "rejected" && t("lots:list.status.rejected"),
      lot.expiresOn &&
        t("lots:fields.expires", {
          date: formatDay(lot.expiresOn, i18n.language),
        }),
    ]
      .filter(Boolean)
      .join(" · ");
}
