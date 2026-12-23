import { Link } from "@tanstack/react-router";
import { PackageMinus, Undo2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDocumentLabels } from "@/components/inventory/document-labels";
import { stockItemCode } from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  AdjustStockDialog,
  type StockDefaults,
} from "@/components/inventory/stock-dialogs";
import {
  MetaLine,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import type { LotDetail, LotHold } from "@/fetchers/lots/lots";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { placeText } from "./lot-dialogs";
import { RecallStatusBadge, recallLink, useHoldSourceLabels } from "./lot-ui";
import { WorkOrderLink } from "./trace";

/** What keeps a lot from being used; closed holds are in its history. */
export function LotHolds({
  workspaceId,
  lot,
  onRelease,
}: {
  workspaceId: string;
  lot: LotDetail;
  onRelease?: (hold: LotHold) => void;
}) {
  const { t, i18n } = useTranslation();
  const sources = useHoldSourceLabels();
  const open = lot.holds.filter((hold) => !hold.releasedAt);
  if (open.length === 0) return null;
  return (
    <RecordSection id="lot-holds" title={t("lots:page.holds.title")}>
      <SectionList>
        {open.map((hold) => (
          <li
            key={hold.id}
            className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5"
          >
            <div className="min-w-0 flex-1 basis-56 space-y-0.5">
              {/* No reason: an NCR this person may not open. */}
              <p className="break-words text-sm">
                {hold.reason ?? sources[hold.source]}
              </p>
              <MetaLine
                parts={[
                  hold.reason !== null && sources[hold.source],
                  hold.sourceNumber && hold.sourceId ? (
                    <HoldSource
                      key="source"
                      workspaceId={workspaceId}
                      hold={hold}
                    />
                  ) : null,
                  hold.createdBy,
                  formatDateMedium(hold.createdAt, i18n.language),
                ]}
              />
            </div>
            {hold.source === "inspection" ? (
              <span className="text-muted-foreground text-xs">
                {t("lots:page.holds.inspectionDecides")}
              </span>
            ) : (
              onRelease && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onRelease(hold)}
                >
                  <Undo2 aria-hidden />
                  {t("lots:page.actions.release")}
                </Button>
              )
            )}
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}

function HoldSource({
  workspaceId,
  hold,
}: {
  workspaceId: string;
  hold: LotHold;
}) {
  const id = hold.sourceId ?? "";
  return (
    <span className={"[&_a]:underline-offset-4 hover:[&_a]:underline"}>
      {hold.source === "recall" ? (
        recallLink(workspaceId, id, hold.sourceNumber)
      ) : hold.source === "quality" ? (
        <Link
          to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
          params={{ workspaceId, issueId: id }}
        >
          {hold.sourceNumber}
        </Link>
      ) : (
        hold.sourceNumber
      )}
    </span>
  );
}

/** Where a lot is, and how much of it. */
export function LotStock({
  workspaceId,
  lot,
}: {
  workspaceId: string;
  lot: LotDetail;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { canAdjustStock } = useWorkspacePermission();
  const [scrapping, setScrapping] = useState<StockDefaults | null>(null);
  const [open, setOpen] = useState(false);
  if (!lot.stock) return null;
  const { unitCode } = lot.item;
  return (
    <RecordSection
      id="lot-stock"
      title={t("lots:page.stock.title")}
      actions={
        lot.onHand !== null && (
          <span className="text-sm tabular-nums">
            {lot.available === lot.onHand
              ? format(lot.onHand, unitCode)
              : t("lots:page.stock.ofWhich", {
                  onHand: format(lot.onHand, unitCode),
                  available: format(lot.available ?? "0", unitCode),
                })}
          </span>
        )
      }
    >
      {lot.stock.length === 0 ? (
        <SectionEmpty>{t("lots:page.stock.none")}</SectionEmpty>
      ) : (
        <SectionList>
          {lot.stock.map((place) => (
            <li
              key={`${place.site.id}-${place.bin?.id ?? ""}`}
              className="flex min-h-11 min-w-0 items-center gap-3 px-3 py-2"
            >
              <span className="min-w-0 flex-1 break-words text-sm">
                {place.bin ? (
                  <Link
                    to="/dashboard/workspace/$workspaceId/inventory/locations/$binId"
                    params={{ workspaceId, binId: place.bin.id }}
                    className={TEXT_LINK}
                  >
                    {placeText(place)}
                  </Link>
                ) : (
                  placeText(place)
                )}
                {!place.available && lot.status === "available" && (
                  <span className="block text-muted-foreground text-xs">
                    {t("lots:page.stock.notForUse")}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-medium text-sm tabular-nums">
                {format(place.onHand, unitCode)}
              </span>
              {canAdjustStock() && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("lots:page.stock.scrapHere", {
                    place: placeText(place),
                  })}
                  title={t("lots:page.stock.scrap")}
                  onClick={() => {
                    setScrapping({
                      itemId: lot.item.id,
                      siteId: place.site.id,
                      binId: place.bin?.id ?? null,
                      lotId: lot.id,
                      quantity: lot.kind === "serial" ? "1" : undefined,
                    });
                    setOpen(true);
                  }}
                >
                  <PackageMinus aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </SectionList>
      )}
      {canAdjustStock() && (
        <AdjustStockDialog
          workspaceId={workspaceId}
          open={open}
          onOpenChange={setOpen}
          defaults={scrapping ?? undefined}
        />
      )}
    </RecordSection>
  );
}

export function LotNotes({ lot }: { lot: LotDetail }) {
  const { t } = useTranslation();
  if (!lot.notes) return null;
  return (
    <RecordSection id="lot-notes" title={t("lots:page.fields.notes")}>
      <p className="whitespace-pre-line break-words text-sm">{lot.notes}</p>
    </RecordSection>
  );
}

/** The lot beside its sections. Empty fields stay out of the way. */
export function LotProperties({
  workspaceId,
  lot,
}: {
  workspaceId: string;
  lot: LotDetail;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const documents = useDocumentLabels();
  const { canReadItems } = useWorkspacePermission();
  const row = (label: string, value: ReactNode, key?: string) =>
    value ? (
      <PropertyRow key={key} label={label}>
        {value}
      </PropertyRow>
    ) : null;
  const code = `${stockItemCode(lot.item)} ${lot.item.name}`;
  const own = (property: LotDetail["properties"][number]) => {
    if (property.value === null) return null;
    if (typeof property.value === "boolean") {
      return property.value ? t("lots:page.yes") : t("lots:page.no");
    }
    return property.type === "date"
      ? day(String(property.value))
      : String(property.value);
  };
  return (
    <PropertyPanel title={t("lots:page.details")}>
      {row(
        t("lots:page.fields.item"),
        canReadItems() ? (
          <Link
            to="/dashboard/workspace/$workspaceId/items/item/$itemId"
            params={{ workspaceId, itemId: lot.item.id }}
            className={TEXT_LINK}
          >
            {code}
          </Link>
        ) : (
          code
        ),
      )}
      {row(
        t("lots:page.fields.expiresOn"),
        lot.expiresOn && day(lot.expiresOn),
      )}
      {row(
        t("lots:page.fields.manufacturedOn"),
        lot.manufacturedOn && day(lot.manufacturedOn),
      )}
      {row(t("lots:page.fields.supplierLot"), lot.supplierLot)}
      {row(t("lots:page.fields.supplierName"), lot.supplierName)}
      {lot.properties.map((property) =>
        row(property.label, own(property), property.id),
      )}
      {row(
        t("lots:page.fields.cameFrom"),
        lot.workOrder ? (
          <WorkOrderLink workspaceId={workspaceId} order={lot.workOrder} />
        ) : (
          lot.sourceDocument && (
            <span className="min-w-0">
              <Link
                to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                params={{ workspaceId, documentId: lot.sourceDocument.id }}
                className={TEXT_LINK}
              >
                {lot.sourceDocument.number}
              </Link>
              <span className="block text-muted-foreground text-xs">
                {documents.kind[lot.sourceDocument.kind]}
              </span>
            </span>
          )
        ),
      )}
      {row(
        t("lots:page.fields.recalls"),
        lot.recalls.length > 0 && (
          <span className="flex min-w-0 flex-col gap-1 [&_a]:underline-offset-4 hover:[&_a]:underline">
            {lot.recalls.map((recall) => (
              <span
                key={recall.id}
                className="flex flex-wrap items-center gap-x-2 whitespace-nowrap"
              >
                {recallLink(workspaceId, recall.id, recall.number)}
                <RecallStatusBadge status={recall.status} />
              </span>
            ))}
          </span>
        ),
      )}
      {row(
        t("lots:page.fields.created"),
        <span className="min-w-0">
          {formatDateMedium(lot.createdAt, i18n.language)}
          {lot.createdBy && (
            <span className="block break-words text-muted-foreground text-xs">
              {lot.createdBy}
            </span>
          )}
        </span>,
      )}
    </PropertyPanel>
  );
}
