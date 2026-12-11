import { useMutation } from "@tanstack/react-query";
import { ArrowLeftRight, Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  FILTER_DATE,
  FILTER_SELECT,
  ListToolbar,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { exportMovements, type MovementKind } from "@/fetchers/inventory/stock";
import { useMovements } from "@/hooks/queries/inventory/use-stock";
import type { ModuleTabProps } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";
import { useFormSite } from "./document-fields";
import { PagedList, SiteFilter } from "./list-parts";
import { MovementRow } from "./movement-list";
import { BinPicker, StockItemPicker } from "./pickers";

const KINDS: readonly MovementKind[] = [
  "receipt",
  "shipment",
  "move",
  "adjust",
  "count",
  "scrap",
  "issue",
  "output",
  "lot",
];
const PICKER = `${FILTER_SELECT} sm:max-w-52`;

/** Every change of stock, newest first; nothing here is ever edited. */
export function MovementsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { siteId: binSite } = useFormSite(workspaceId, search.siteId ?? null);
  const kind = KINDS.find((known) => known === search.kind);
  const filters = {
    itemId: search.itemId,
    siteId: search.siteId,
    binId: search.binId,
    kind,
    from: search.from,
    to: search.to,
  };
  const movements = useMovements(workspaceId, filters);
  const filtered = Object.values(filters).some(Boolean);
  const hasRows = (movements.data?.pages[0]?.movements.length ?? 0) > 0;
  const kindLabels: Record<MovementKind, string> = {
    receipt: t("inventory:movements.kinds.receipt"),
    shipment: t("inventory:movements.kinds.shipment"),
    move: t("inventory:movements.kinds.move"),
    adjust: t("inventory:movements.kinds.adjust"),
    count: t("inventory:movements.kinds.count"),
    scrap: t("inventory:movements.kinds.scrap"),
    issue: t("inventory:movements.kinds.issue"),
    output: t("inventory:movements.kinds.output"),
    lot: t("inventory:movements.kinds.lot"),
  };
  const exportFile = useMutation({
    mutationFn: () =>
      exportMovements(
        workspaceId,
        Object.fromEntries(
          Object.entries(filters).filter(([, value]) => Boolean(value)),
        ),
      ),
    onSuccess: ({ blob, truncated }) => {
      saveFile(
        blob,
        `stock-movements-${new Date().toISOString().slice(0, 10)}.csv`,
      );
      if (truncated) toast.warning(t("records:export.truncated"));
    },
    onError: (caught) =>
      toast.error(inventoryErrorText(caught, t("records:export.error"))),
  });

  return (
    <>
      <ListToolbar
        trailing={
          hasRows ? (
            <Button
              variant="outline"
              size="sm"
              className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
              title={t("records:export.button")}
              loading={exportFile.isPending}
              onClick={() => exportFile.mutate()}
            >
              <Download aria-hidden />
              <span className="max-sm:sr-only">
                {t("records:export.button")}
              </span>
            </Button>
          ) : undefined
        }
      >
        <StockItemPicker
          size="sm"
          className={PICKER}
          workspaceId={workspaceId}
          label={t("inventory:movements.filterItem")}
          noneLabel={t("inventory:movements.itemAll")}
          value={search.itemId ?? null}
          onChange={(itemId) => onSearchChange({ itemId: itemId ?? "" })}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:movements.filterKind")}
          value={kind ?? null}
          noneLabel={t("inventory:movements.kindAll")}
          options={KINDS.map((value) => ({ value, label: kindLabels[value] }))}
          onChange={(next) => onSearchChange({ kind: next ?? "" })}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId, binId: "" })}
        />
        {(binSite || search.binId) && (
          <BinPicker
            size="sm"
            className={PICKER}
            workspaceId={workspaceId}
            siteId={binSite}
            label={t("inventory:movements.filterBin")}
            noneLabel={t("inventory:movements.binAll")}
            value={search.binId ?? null}
            onChange={(binId) => onSearchChange({ binId: binId ?? "" })}
          />
        )}
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is inside */}
        <label className="flex items-center gap-1.5 text-muted-foreground text-xs">
          {t("inventory:movements.from")}
          <Input
            type="date"
            className={FILTER_DATE}
            value={search.from ?? ""}
            max={search.to}
            onChange={(event) => onSearchChange({ from: event.target.value })}
          />
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is inside */}
        <label className="flex items-center gap-1.5 text-muted-foreground text-xs">
          {t("inventory:movements.to")}
          <Input
            type="date"
            className={FILTER_DATE}
            value={search.to ?? ""}
            min={search.from}
            onChange={(event) => onSearchChange({ to: event.target.value })}
          />
        </label>
      </ListToolbar>
      <PagedList
        query={movements}
        rows={(page) => page.movements}
        label={t("inventory:tabs.movements")}
        row={(movement) => (
          <MovementRow
            key={movement.id}
            workspaceId={workspaceId}
            movement={movement}
          />
        )}
        filtered={filtered}
        onClear={() =>
          onSearchChange({
            itemId: "",
            siteId: "",
            binId: "",
            kind: "",
            from: "",
            to: "",
          })
        }
        empty={
          <EmptyState
            icon={<ArrowLeftRight aria-hidden />}
            title={t("inventory:movements.emptyTitle")}
            description={t("inventory:movements.emptyDescription")}
          />
        }
      />
    </>
  );
}
