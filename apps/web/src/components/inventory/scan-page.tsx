import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  ClipboardList,
  ListChecks,
  type LucideIcon,
  Search,
  SlidersHorizontal,
  Warehouse,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  EmptyState,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { FloorItem } from "@/fetchers/inventory/counts";
import {
  useFloorBin,
  useFloorItem,
} from "@/hooks/queries/inventory/use-counts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch } from "@/lib/module-search";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { stockItemCode } from "./pickers";
import { ScanCount } from "./scan-count";
import {
  FloorEmpty,
  FloorPending,
  FloorScanField,
  FloorSection,
  HiddenNote,
  ItemRows,
  type Notice,
  NoticeBar,
  PlaceRows,
  PRIMARY_BUTTON,
} from "./scan-floor";
import { type MovePlace, type MoveStart, ScanMove } from "./scan-move";
import { ScanPick } from "./scan-pick";
import { AdjustStockDialog, type StockDefaults } from "./stock-dialogs";

const JOBS = ["lookup", "move", "count", "pick"] as const;
type Job = (typeof JOBS)[number];

type ScanPageProps = { workspaceId: string; search: ModuleSearch };

/**
 * The floor Scan page: look stock up, move it and count it with a scanner,
 * the phone's camera or by typing. One column, large controls, one thing at
 * a time.
 */
export function ScanPage(props: ScanPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="inventory">
      <ScanFrame {...props} />
    </AppGate>
  );
}

function ScanFrame({ workspaceId, search }: ScanPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const onDevice = useSharedDeviceMode();
  const {
    canReadStock,
    canMoveStock,
    canCountStock,
    canAdjustStock,
    isCheckingPermissions,
  } = useWorkspacePermission();
  // A quick fix of what a place holds, for someone who may adjust stock.
  // Never on a shared device, whose rights never include stock:adjust.
  const [adjust, setAdjust] = useState<StockDefaults | null>(null);
  const mayAdjust = !onDevice && canAdjustStock();
  // What a lookup hands to the move. Each visit to Move starts afresh.
  const [start, setStart] = useState<MoveStart>({});
  const [visit, setVisit] = useState(0);

  const allowed: Record<Job, boolean> = {
    // Without stock:read a lookup names places and no quantities.
    lookup: canReadStock() || canCountStock() || canMoveStock(),
    move: canMoveStock(),
    count: canCountStock(),
    // Lists are read with stock:read and picked with stock:move.
    pick: canMoveStock() && canReadStock(),
  };
  const jobs = JOBS.filter((job) => allowed[job]);
  const job = jobs.find((known) => known === search.view) ?? jobs[0];
  const labels: Record<Job, string> = {
    lookup: t("inventory:scan.jobs.lookup"),
    move: t("inventory:scan.jobs.move"),
    count: t("inventory:scan.jobs.count"),
    pick: t("inventory:scan.jobs.pick"),
  };
  const icons: Record<Job, LucideIcon> = {
    lookup: Search,
    move: ArrowRightLeft,
    count: ListChecks,
    pick: ClipboardList,
  };
  const go = (next: ModuleSearch, replace = false) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/inventory/scan",
      params: { workspaceId },
      search: next,
      replace,
    });
  const openMove = (from: MoveStart) => {
    setStart(from);
    setVisit((current) => current + 1);
    go({ view: "move" });
  };

  return (
    <WorkspaceLayout
      title={t("inventory:pages.scan")}
      back={
        // A device, and a person who only moves stock, have only this page of
        // the module.
        onDevice || !(canReadStock() || canCountStock()) ? undefined : (
          <TopBarBack
            label={t("inventory:title")}
            link={
              <Link
                to="/dashboard/workspace/$workspaceId/inventory"
                params={{ workspaceId }}
              />
            }
          />
        )
      }
    >
      <PageTitle title={t("inventory:pages.scan")} />
      {isCheckingPermissions ? (
        <RecordSkeleton />
      ) : !job ? (
        <EmptyState
          icon={<Warehouse aria-hidden />}
          title={t("inventory:noAccess.title")}
          description={t("inventory:noAccess.description")}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-4 pb-10">
          {jobs.length > 1 && (
            <nav
              aria-label={t("inventory:scan.jobs.label")}
              className="grid auto-cols-fr grid-flow-col gap-2"
            >
              {jobs.map((option) => {
                const Icon = icons[option];
                const current = option === job;
                return (
                  <Button
                    key={option}
                    variant={current ? "default" : "outline"}
                    aria-current={current ? "page" : undefined}
                    className="h-16 min-w-0 flex-col gap-1 px-1 text-sm sm:h-16 sm:text-sm"
                    onClick={() =>
                      option === "move" ? openMove({}) : go({ view: option })
                    }
                  >
                    <Icon aria-hidden className="size-5" />
                    <span className="max-w-full truncate">
                      {labels[option]}
                    </span>
                  </Button>
                );
              })}
            </nav>
          )}
          {job === "lookup" && (
            <ScanLookup
              workspaceId={workspaceId}
              binId={search.binId}
              itemId={search.itemId}
              lotNumber={search.q}
              onOpen={(target) => go({ view: "lookup", ...target })}
              onMove={allowed.move ? openMove : undefined}
              onAdjust={mayAdjust ? setAdjust : undefined}
            />
          )}
          {job === "move" && (
            <ScanMove key={visit} workspaceId={workspaceId} start={start} />
          )}
          {job === "count" && <ScanCount workspaceId={workspaceId} />}
          {job === "pick" && <ScanPick workspaceId={workspaceId} />}
        </div>
      )}
      {mayAdjust && (
        <AdjustStockDialog
          workspaceId={workspaceId}
          open={adjust !== null}
          onOpenChange={(open) => {
            if (!open) setAdjust(null);
          }}
          defaults={adjust ?? undefined}
        />
      )}
    </WorkspaceLayout>
  );
}

/** What a location holds, or where an item is. The address keeps which. */
function ScanLookup({
  workspaceId,
  binId,
  itemId,
  lotNumber,
  onOpen,
  onMove,
  onAdjust,
}: {
  workspaceId: string;
  binId?: string;
  itemId?: string;
  /** Only this batch or serial number of the item. */
  lotNumber?: string;
  onOpen: (target: { binId: string } | { itemId: string; q?: string }) => void;
  /** Left out when the person may not move stock. */
  onMove?: (start: MoveStart) => void;
  /** Left out when the person may not adjust stock, and on a device. */
  onAdjust?: (defaults: StockDefaults) => void;
}) {
  const { t } = useTranslation();
  const [notice, setNotice] = useState<Notice | null>(null);
  return (
    <div className="flex flex-col gap-5">
      <FloorScanField
        workspaceId={workspaceId}
        label={t("inventory:scan.lookup.label")}
        onBin={(bin) => onOpen({ binId: bin.id })}
        onItem={(item) => onOpen({ itemId: item.id })}
        onLot={(lot) => onOpen({ itemId: lot.item.id, q: lot.number })}
        onNotice={setNotice}
      />
      <NoticeBar notice={notice} />
      {itemId ? (
        <ItemResult
          workspaceId={workspaceId}
          itemId={itemId}
          lotNumber={lotNumber}
          onBin={(id) => onOpen({ binId: id })}
          onMove={onMove}
          onAdjust={onAdjust}
        />
      ) : binId ? (
        <BinResult
          workspaceId={workspaceId}
          binId={binId}
          onItem={(id) => onOpen({ itemId: id })}
          onMove={onMove}
          onAdjust={onAdjust}
        />
      ) : (
        <FloorEmpty>{t("inventory:scan.lookup.start")}</FloorEmpty>
      )}
    </div>
  );
}

function BinResult({
  workspaceId,
  binId,
  onItem,
  onMove,
  onAdjust,
}: {
  workspaceId: string;
  binId: string;
  onItem: (itemId: string) => void;
  onMove?: (start: MoveStart) => void;
  onAdjust?: (defaults: StockDefaults) => void;
}) {
  const { t } = useTranslation();
  const query = useFloorBin(workspaceId, binId);
  if (!query.data) return <FloorPending query={query} />;
  const { bin, stock, more } = query.data;
  const from: MovePlace = { site: bin.site, bin };
  return (
    <FloorSection
      title={bin.code}
      detail={[
        bin.name !== bin.code ? bin.name : null,
        bin.site.name,
        bin.active ? null : t("inventory:pickers.bin.off"),
        bin.nettable ? null : t("inventory:pickers.bin.notAvailable"),
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {stock.length === 0 ? (
        <FloorEmpty>{t("inventory:scan.lookup.binEmpty")}</FloorEmpty>
      ) : (
        <ItemRows stock={stock} onPick={(item) => onItem(item.id)} />
      )}
      <HiddenNote quantities={stock.map((row) => row.onHand)} />
      {more && <MoreNote />}
      {onMove && stock.length > 0 && (
        <Button className={PRIMARY_BUTTON} onClick={() => onMove({ from })}>
          <ArrowRightLeft aria-hidden />
          {t("inventory:scan.lookup.moveFrom")}
        </Button>
      )}
      {onAdjust && (
        <Button
          variant="outline"
          className={PRIMARY_BUTTON}
          onClick={() => onAdjust({ siteId: bin.site.id, binId: bin.id })}
        >
          <SlidersHorizontal aria-hidden />
          {t("inventory:scan.lookup.adjustHere")}
        </Button>
      )}
    </FloorSection>
  );
}

function ItemResult({
  workspaceId,
  itemId,
  lotNumber,
  onBin,
  onMove,
  onAdjust,
}: {
  workspaceId: string;
  itemId: string;
  lotNumber?: string;
  onBin: (binId: string) => void;
  onMove?: (start: MoveStart) => void;
  onAdjust?: (defaults: StockDefaults) => void;
}) {
  const { t } = useTranslation();
  const query = useFloorItem(workspaceId, itemId);
  if (!query.data) return <FloorPending query={query} />;
  const { more } = query.data;
  const places = lotNumber
    ? query.data.places.filter((place) => place.lot?.number === lotNumber)
    : query.data.places;
  const item: FloorItem = query.data.item;
  const lot = lotNumber ? places[0]?.lot : undefined;
  return (
    <FloorSection
      title={item.name}
      detail={[stockItemCode(item), lotNumber].filter(Boolean).join(" · ")}
    >
      {!item.stocked ? (
        <FloorEmpty>{t("inventory:scan.lookup.notStocked")}</FloorEmpty>
      ) : places.length === 0 ? (
        <FloorEmpty>{t("inventory:scan.lookup.itemEmpty")}</FloorEmpty>
      ) : (
        <PlaceRows
          places={places}
          unit={item.unit}
          onPick={(place) => {
            if (place.bin) onBin(place.bin.id);
            else
              onMove?.({
                item,
                lot: place.lot,
                from: { site: place.site, bin: null },
              });
          }}
        />
      )}
      <HiddenNote quantities={places.map((place) => place.onHand)} />
      {more && <MoreNote />}
      {onMove && places.length > 0 && (
        <Button
          className={PRIMARY_BUTTON}
          onClick={() => onMove({ item, lot })}
        >
          <ArrowRightLeft aria-hidden />
          {t("inventory:scan.lookup.moveItem")}
        </Button>
      )}
      {onAdjust && item.stocked && (
        <Button
          variant="outline"
          className={PRIMARY_BUTTON}
          onClick={() => {
            // One place: start there. Several: the person picks the place.
            const [only] = places.length === 1 ? places : [];
            onAdjust({
              itemId: item.id,
              siteId: only?.site.id ?? null,
              binId: only?.bin?.id ?? null,
              lotId: lot?.id ?? null,
            });
          }}
        >
          <SlidersHorizontal aria-hidden />
          {t("inventory:scan.lookup.adjustItem")}
        </Button>
      )}
    </FloorSection>
  );
}

function MoreNote() {
  const { t } = useTranslation();
  return (
    <p className="text-muted-foreground text-sm">
      {t("inventory:scan.lookup.more")}
    </p>
  );
}
