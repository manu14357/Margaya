import { useTranslation } from "react-i18next";
import {
  MetaLine,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type { StockDocument } from "@/fetchers/inventory/documents";
import { formatDateMedium } from "@/lib/format";
import { useDocumentLabels } from "./document-labels";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";

/** The stock entries of a document, oldest first, with their reversals. */
export function DocumentMovements({ document }: { document: StockDocument }) {
  const { t, i18n } = useTranslation();
  const labels = useDocumentLabels();
  const format = useFormatQuantity();
  return (
    <div className="flex flex-col gap-2">
      <SectionList>
        {document.movements.map((entry) => {
          const out = entry.quantity.startsWith("-");
          return (
            <li
              key={entry.id}
              className="flex min-w-0 items-start justify-between gap-3 px-3 py-2.5"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex min-w-0 flex-col gap-x-2 sm:flex-row sm:items-baseline">
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {stockItemCode(entry.item)}
                  </span>
                  <span className="min-w-0 break-words font-medium text-sm">
                    {entry.item.name}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {entry.reversal && (
                    <Badge variant="outline">
                      {t("inventory:documents.reversal")}
                    </Badge>
                  )}
                  <MetaLine
                    parts={[
                      labels.entryType[entry.entryType] ?? entry.entryType,
                      entry.bin
                        ? `${entry.site.code} / ${entry.bin.code}`
                        : entry.site.code,
                      formatDateMedium(
                        `${entry.postingDate}T00:00:00`,
                        i18n.language,
                      ),
                      entry.createdBy?.name,
                      entry.comment,
                    ]}
                  />
                </div>
              </div>
              <span className="shrink-0 font-medium text-sm tabular-nums">
                {out ? "" : "+"}
                {format(entry.quantity, entry.unit)}
              </span>
            </li>
          );
        })}
      </SectionList>
      {document.moreMovements && (
        <p className="text-muted-foreground text-xs">
          {t("inventory:documents.movementsMore")}
        </p>
      )}
    </div>
  );
}
