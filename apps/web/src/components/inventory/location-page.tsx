import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  Boxes,
  History,
  MapPin,
  Pencil,
  Plus,
  Power,
  QrCode,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  EmptyState,
  errorText,
  ListRowLink,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Badge } from "@/components/ui/badge";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { LocationDetail } from "@/fetchers/inventory/stock";
import { useUpdateLocation } from "@/hooks/mutations/inventory/use-stock-mutations";
import {
  useLocation,
  useLocationContents,
  useLocations,
  useMovements,
} from "@/hooks/queries/inventory/use-stock";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { DeleteLocationDialog } from "./delete-location-dialog";
import { PagedList } from "./list-parts";
import { LocationFormDialog } from "./location-form-dialog";
import { LocationListRow } from "./locations-tab";
import { useLotText } from "./lot-number";
import { MovementRow } from "./movement-list";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";
import { AdjustStockDialog, MoveStockDialog } from "./stock-dialogs";
import { LocationLabelsDialog } from "./stock-labels";

const VIEWS = ["stock", "movements", "places", "history"] as const;
type View = (typeof VIEWS)[number];
type Dialogs = "edit" | "child" | "labels" | "delete" | "move" | "adjust";

const LINK =
  "rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type LocationPageProps = {
  workspaceId: string;
  binId: string;
  search: ModuleSearch;
};

/** One stock location: what it holds, what moved, and what is inside it. */
export function LocationPage(props: LocationPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="inventory">
      <LocationGate {...props} />
    </AppGate>
  );
}

function LocationGate({ workspaceId, binId, search }: LocationPageProps) {
  const { t } = useTranslation();
  const location = useLocation(workspaceId, binId);
  const back = (
    <TopBarBack
      label={t("inventory:locations.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/inventory"
          params={{ workspaceId }}
          search={{ tab: "locations" }}
        />
      }
    />
  );
  if (location.data) {
    return (
      <LocationView
        key={binId}
        workspaceId={workspaceId}
        location={location.data}
        search={search}
        back={back}
      />
    );
  }
  const missing =
    location.error instanceof HttpError && location.error.status === 404;
  return (
    <WorkspaceLayout title={t("inventory:title")} back={back}>
      {location.isPending ? (
        <RecordSkeleton />
      ) : missing ? (
        <EmptyState
          title={t("inventory:locations.missingTitle")}
          description={t("inventory:locations.missingDescription")}
        />
      ) : (
        <LoadError onRetry={() => void location.refetch()} />
      )}
    </WorkspaceLayout>
  );
}

function LocationView({
  workspaceId,
  location,
  search,
  back,
}: {
  workspaceId: string;
  location: LocationDetail;
  search: ModuleSearch;
  back: React.ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canManageWorkspace, canMoveStock, canAdjustStock } =
    useWorkspacePermission();
  const mayEdit = canManageWorkspace();
  const update = useUpdateLocation(workspaceId);
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const toggle = (name: Dialogs) => (open: boolean) =>
    setDialog(open ? name : null);
  const view: View = VIEWS.find((known) => known === search.view) ?? "stock";
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "bin",
    recordId: location.id,
    fileName: location.code,
    siteId: location.site.id,
    workCenterId: location.workCenter?.id ?? null,
  });
  const onSearchChange = (patch: ModuleSearch) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/inventory/locations/$binId",
      params: { workspaceId, binId: location.id },
      search: patchModuleSearch(search, patch),
      replace: true,
    });

  const setActive = (active: boolean) =>
    update.mutate(
      { binId: location.id, patch: { active } },
      {
        onSuccess: () =>
          toast.success(
            active
              ? t("inventory:locations.turnedOn", { code: location.code })
              : t("inventory:locations.turnedOff", { code: location.code }),
          ),
        onError: (caught) =>
          toast.error(errorText(caught, t("inventory:locations.form.failed"))),
      },
    );

  const more: RecordPageAction[] = [
    ...(canAdjustStock() && location.active
      ? [
          {
            id: "adjust",
            label: t("inventory:documents.adjust.title"),
            icon: SlidersHorizontal,
            onSelect: () => setDialog("adjust"),
          },
        ]
      : []),
    // One way to print: the workspace's own labels once it has any.
    labelPrinting.action ?? {
      id: "labels",
      label: t("inventory:locations.printLabel"),
      icon: QrCode,
      onSelect: () => setDialog("labels"),
    },
    ...(mayEdit
      ? [
          {
            id: "edit",
            label: t("inventory:locations.edit"),
            icon: Pencil,
            onSelect: () => setDialog("edit"),
          },
          {
            id: "child",
            label: t("inventory:locations.addInside"),
            icon: Plus,
            onSelect: () => setDialog("child"),
          },
          {
            id: "active",
            label: location.active
              ? t("inventory:locations.turnOff")
              : t("inventory:locations.turnOn"),
            icon: Power,
            onSelect: () => setActive(!location.active),
          },
          {
            id: "delete",
            label: t("inventory:locations.delete.action"),
            icon: Trash2,
            destructive: true,
            onSelect: () => setDialog("delete"),
          },
        ]
      : []),
  ];

  return (
    <>
      <RecordPageShell
        title={location.name}
        number={location.code}
        place={t("inventory:title")}
        back={back}
        status={
          <>
            {!location.active && (
              <Badge variant="outline">{t("inventory:locations.off")}</Badge>
            )}
            {!location.nettable && (
              <Badge variant="outline">
                {t("inventory:locations.notAvailable")}
              </Badge>
            )}
          </>
        }
        primaryAction={
          canMoveStock() && (
            <RecordPrimaryAction
              icon={ArrowLeftRight}
              label={t("inventory:documents.move.title")}
              onClick={() => setDialog("move")}
            />
          )
        }
        moreActions={more}
        tabs={[
          {
            value: "stock",
            icon: Boxes,
            label: t("inventory:locations.tabs.stock"),
          },
          {
            value: "movements",
            icon: ArrowLeftRight,
            label: t("inventory:locations.tabs.movements"),
          },
          {
            value: "places",
            icon: MapPin,
            label: t("inventory:locations.tabs.places"),
            badge:
              location.childCount > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {location.childCount}
                </span>
              ) : undefined,
          },
          {
            value: "history",
            icon: History,
            label: t("inventory:locations.tabs.history"),
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          onSearchChange({ view: next === "stock" ? "" : next })
        }
        properties={
          <LocationProperties workspaceId={workspaceId} location={location} />
        }
      >
        {view === "stock" && (
          <LocationStock workspaceId={workspaceId} location={location} />
        )}
        {view === "movements" && (
          <LocationMovements workspaceId={workspaceId} binId={location.id} />
        )}
        {view === "places" && (
          <LocationPlaces workspaceId={workspaceId} location={location} />
        )}
        {view === "history" && (
          <LocationHistory workspaceId={workspaceId} binId={location.id} />
        )}
      </RecordPageShell>
      <LocationFormDialog
        workspaceId={workspaceId}
        location={location}
        open={dialog === "edit"}
        onOpenChange={toggle("edit")}
      />
      <LocationFormDialog
        workspaceId={workspaceId}
        defaults={{ siteId: location.site.id, parentId: location.id }}
        open={dialog === "child"}
        onOpenChange={toggle("child")}
        onSaved={() => onSearchChange({ view: "places" })}
      />
      <LocationLabelsDialog
        workspaceId={workspaceId}
        locations={[location]}
        open={dialog === "labels"}
        onOpenChange={toggle("labels")}
      />
      <MoveStockDialog
        workspaceId={workspaceId}
        open={dialog === "move"}
        onOpenChange={toggle("move")}
        defaults={{ siteId: location.site.id, binId: location.id }}
      />
      <AdjustStockDialog
        workspaceId={workspaceId}
        open={dialog === "adjust"}
        onOpenChange={toggle("adjust")}
        defaults={{ siteId: location.site.id, binId: location.id }}
      />
      <DeleteLocationDialog
        workspaceId={workspaceId}
        location={location}
        open={dialog === "delete"}
        onOpenChange={toggle("delete")}
        onTurnOff={() => {
          setDialog(null);
          setActive(false);
        }}
      />
      {labelPrinting.dialog}
    </>
  );
}

function LocationProperties({
  workspaceId,
  location,
}: {
  workspaceId: string;
  location: LocationDetail;
}) {
  const { t, i18n } = useTranslation();
  const none = <span className="text-muted-foreground">—</span>;
  return (
    <PropertyPanel title={t("inventory:locations.properties")}>
      <PropertyRow label={t("inventory:locations.form.site")}>
        {location.site.name}
      </PropertyRow>
      <PropertyRow label={t("inventory:locations.form.parent")}>
        {location.parents.length > 0 ? (
          <span className="flex flex-wrap items-center gap-x-1">
            {location.parents.map((parent, index) => (
              <span key={parent.id}>
                {index > 0 && (
                  <span aria-hidden className="me-1 text-muted-foreground">
                    /
                  </span>
                )}
                <Link
                  to="/dashboard/workspace/$workspaceId/inventory/locations/$binId"
                  params={{ workspaceId, binId: parent.id }}
                  title={parent.name}
                  className={LINK}
                >
                  {parent.code}
                </Link>
              </span>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {t("inventory:locations.form.parentNone")}
          </span>
        )}
      </PropertyRow>
      <PropertyRow label={t("inventory:locations.availableLabel")}>
        {location.nettableLocked
          ? t("inventory:locations.countsNotAround")
          : location.nettable
            ? t("inventory:locations.counts")
            : t("inventory:locations.countsNot")}
      </PropertyRow>
      <PropertyRow label={t("inventory:locations.form.storageTypes")}>
        {location.storageTypes.length > 0
          ? location.storageTypes.map((type) => (
              <Badge key={type} variant="outline">
                {type}
              </Badge>
            ))
          : none}
      </PropertyRow>
      <PropertyRow label={t("inventory:locations.form.workCenter")}>
        {location.workCenter?.name ?? none}
      </PropertyRow>
      <PropertyRow label={t("inventory:locations.lastCounted")}>
        {location.lastCountedAt ? (
          formatDateTime(location.lastCountedAt, i18n.language)
        ) : (
          <span className="text-muted-foreground">
            {t("inventory:locations.neverCounted")}
          </span>
        )}
      </PropertyRow>
      {location.notes && (
        <PropertyRow label={t("inventory:locations.form.notes")}>
          <span className="whitespace-pre-wrap">{location.notes}</span>
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}

function LocationStock({
  workspaceId,
  location,
}: {
  workspaceId: string;
  location: LocationDetail;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const lotText = useLotText();
  const contents = useLocationContents(workspaceId, location.id);
  return (
    <PagedList
      query={contents}
      rows={(page) => page.stock}
      label={t("inventory:locations.tabs.stock")}
      row={({ item, bin, lot, onHand }) => (
        <li key={`${item.id}-${bin.id}-${lot?.id ?? ""}`}>
          <ListRowLink
            link={
              <Link
                to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                params={{ workspaceId, itemId: item.id }}
                search={{ view: "stock" }}
              />
            }
            number={stockItemCode(item)}
            title={item.name}
            meta={
              <>
                {lot && (
                  <span className="min-w-0 break-words text-muted-foreground text-xs">
                    {lotText(lot)}
                  </span>
                )}
                {bin.id !== location.id && (
                  <span className="text-muted-foreground text-xs">
                    {bin.code}
                  </span>
                )}
                <span className="font-medium text-[13px] tabular-nums">
                  {format(onHand, item.unitCode)}
                </span>
              </>
            }
          />
        </li>
      )}
      empty={
        <EmptyState
          className="py-10"
          title={t("inventory:locations.stockEmptyTitle")}
          description={t("inventory:locations.stockEmptyDescription")}
        />
      }
    />
  );
}

function LocationMovements({
  workspaceId,
  binId,
}: {
  workspaceId: string;
  binId: string;
}) {
  const { t } = useTranslation();
  const movements = useMovements(workspaceId, { binId });
  return (
    <PagedList
      query={movements}
      rows={(page) => page.movements}
      label={t("inventory:locations.tabs.movements")}
      row={(movement) => (
        <MovementRow
          key={movement.id}
          workspaceId={workspaceId}
          movement={movement}
        />
      )}
      empty={
        <EmptyState
          className="py-10"
          title={t("inventory:movements.emptyTitle")}
          description={t("inventory:locations.movementsEmpty")}
        />
      }
    />
  );
}

function LocationPlaces({
  workspaceId,
  location,
}: {
  workspaceId: string;
  location: LocationDetail;
}) {
  const { t } = useTranslation();
  const places = useLocations(workspaceId, {
    parentId: location.id,
    view: "all",
  });
  return (
    <PagedList
      query={places}
      rows={(page) => page.locations}
      label={t("inventory:locations.tabs.places")}
      row={(place) => (
        <LocationListRow
          key={place.id}
          workspaceId={workspaceId}
          location={place}
        />
      )}
      empty={
        <EmptyState
          className="py-10"
          title={t("inventory:locations.placesEmptyTitle")}
          description={t("inventory:locations.placesEmptyDescription")}
        />
      }
    />
  );
}

function LocationHistory({
  workspaceId,
  binId,
}: {
  workspaceId: string;
  binId: string;
}) {
  const { t } = useTranslation();
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType="inventory_location"
      recordId={binId}
      describeField={(field) => {
        switch (field) {
          case "code":
            return t("inventory:locations.form.code");
          case "name":
            return t("inventory:locations.form.name");
          case "site":
            return t("inventory:locations.form.site");
          case "parent":
            return t("inventory:locations.form.parent");
          case "nettable":
            return t("inventory:locations.availableLabel");
          case "storageTypes":
            return t("inventory:locations.form.storageTypes");
          case "workCenter":
            return t("inventory:locations.form.workCenter");
          case "notes":
            return t("inventory:locations.form.notes");
          case "active":
            return t("inventory:locations.history.active");
          default:
            return null;
        }
      }}
      describeValue={(field, value) =>
        field === "active" || field === "nettable"
          ? value === "true"
            ? t("records:fields.yes")
            : t("records:fields.no")
          : null
      }
    />
  );
}
