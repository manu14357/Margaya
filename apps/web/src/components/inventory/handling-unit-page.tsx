import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  Boxes,
  History,
  Lock,
  LockOpen,
  LogOut,
  Package,
  PackagePlus,
  Plus,
  Trash2,
  Truck,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  ConfirmDelete,
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { HandlingUnit } from "@/fetchers/inventory/handling-units";
import {
  useHandlingUnit,
  useHandlingUnitActions,
} from "@/hooks/queries/inventory/use-handling-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { displayValue, namedFields } from "@/lib/app-record/history";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";
import {
  CreateUnitDialog,
  MoveUnitDialog,
  NestDialog,
  PackDialog,
  UnitRow,
  UnitStatusBadge,
  useUnitKindLabels,
} from "./handling-unit-dialogs";
import { useFormatQuantity } from "./quantity";

const VIEWS = ["contents", "units", "history"] as const;
type View = (typeof VIEWS)[number];
type Dialog = "pack" | "inside" | "move" | "nest" | "delete";

const LINK =
  "rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Props = { workspaceId: string; unitId: string; search: ModuleSearch };

/** One box or pallet: what is in it, the units inside, and its history. */
export function HandlingUnitPage(props: Props) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="inventory">
      <UnitGate {...props} />
    </AppGate>
  );
}

function UnitGate({ workspaceId, unitId, search }: Props) {
  const { t } = useTranslation();
  const unit = useHandlingUnit(workspaceId, unitId);
  const back = (
    <TopBarBack
      label={t("inventory:units.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/inventory"
          params={{ workspaceId }}
          search={{ tab: "units" }}
        />
      }
    />
  );
  if (unit.data) {
    return (
      <UnitView
        key={unitId}
        workspaceId={workspaceId}
        unit={unit.data}
        search={search}
        back={back}
      />
    );
  }
  const missing = unit.error instanceof HttpError && unit.error.status === 404;
  return (
    <WorkspaceLayout title={t("inventory:title")} back={back}>
      {unit.isPending ? (
        <RecordSkeleton />
      ) : missing ? (
        <EmptyState
          title={t("inventory:units.missingTitle")}
          description={t("inventory:units.missingDescription")}
        />
      ) : (
        <LoadError onRetry={() => void unit.refetch()} />
      )}
    </WorkspaceLayout>
  );
}

function UnitView({
  workspaceId,
  unit,
  search,
  back,
}: {
  workspaceId: string;
  unit: HandlingUnit;
  search: ModuleSearch;
  back: React.ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const kinds = useUnitKindLabels();
  const { canMoveStock } = useWorkspacePermission();
  const actions = useHandlingUnitActions(workspaceId);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const toggle = (name: Dialog) => (open: boolean) =>
    setDialog(open ? name : null);
  const view: View = VIEWS.find((known) => known === search.view) ?? "contents";
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "handling_unit",
    recordId: unit.id,
    fileName: unit.number,
    siteId: unit.siteId,
  });
  const onSearchChange = (patch: ModuleSearch) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/inventory/units/$unitId",
      params: { workspaceId, unitId: unit.id },
      search: patchModuleSearch(search, patch),
      replace: true,
    });
  const onError = (caught: unknown) =>
    toast.error(inventoryErrorText(caught, t("inventory:units.failed")));

  const mayEdit = canMoveStock() && unit.status !== "shipped";
  const isOpen = unit.status === "open";
  const onShipment = Boolean(unit.shipment);
  const setStatus = (status: "open" | "closed") =>
    actions.status.mutate(
      { unitId: unit.id, status },
      {
        onSuccess: () =>
          toast.success(
            status === "closed"
              ? t("inventory:units.closedToast", { number: unit.number })
              : t("inventory:units.reopenedToast", { number: unit.number }),
          ),
        onError,
      },
    );

  const more: RecordPageAction[] = [
    ...(mayEdit && isOpen
      ? [
          {
            id: "inside",
            label: t("inventory:units.addInside"),
            icon: Plus,
            onSelect: () => setDialog("inside"),
          },
        ]
      : []),
    ...(mayEdit && !unit.parentId
      ? [
          {
            id: "move",
            label: t("inventory:units.move.action"),
            icon: ArrowLeftRight,
            onSelect: () => setDialog("move"),
          },
        ]
      : []),
    ...(mayEdit && !onShipment && !unit.parentId
      ? [
          {
            id: "nest",
            label: t("inventory:units.nest.action"),
            icon: Package,
            onSelect: () => setDialog("nest"),
          },
        ]
      : []),
    ...(mayEdit && unit.parentId && !onShipment
      ? [
          {
            id: "unnest",
            label: t("inventory:units.takeOut"),
            icon: LogOut,
            onSelect: () =>
              actions.nest.mutate(
                { unitId: unit.id, parentId: null },
                { onError },
              ),
          },
        ]
      : []),
    ...(mayEdit && !isOpen && !onShipment
      ? [
          {
            id: "reopen",
            label: t("inventory:units.reopen"),
            icon: LockOpen,
            onSelect: () => setStatus("open"),
          },
        ]
      : []),
    ...(mayEdit && onShipment && !unit.parentId
      ? [
          {
            id: "off",
            label: t("inventory:units.takeOffShipment"),
            icon: Undo2,
            onSelect: () =>
              actions.shipment.mutate(
                { unitId: unit.id, documentId: null },
                { onError },
              ),
          },
        ]
      : []),
    ...(labelPrinting.action ? [labelPrinting.action] : []),
    ...(mayEdit && !onShipment
      ? [
          {
            id: "delete",
            label: t("inventory:units.delete"),
            icon: Trash2,
            destructive: true,
            onSelect: () => setDialog("delete"),
          },
        ]
      : []),
  ];

  const primary =
    mayEdit && isOpen ? (
      <RecordPrimaryAction
        icon={PackagePlus}
        label={t("inventory:units.pack.action")}
        onClick={() => setDialog("pack")}
      />
    ) : null;

  return (
    <>
      <RecordPageShell
        title={kinds[unit.kind]}
        number={unit.number}
        place={t("inventory:title")}
        back={back}
        status={<UnitStatusBadge status={unit.status} />}
        thumbnail={
          <Package aria-hidden className="size-6 text-muted-foreground" />
        }
        primaryAction={primary}
        moreActions={more}
        banner={
          mayEdit && isOpen && unit.lineCount + unit.childCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
              <span>{t("inventory:units.closeHint")}</span>
              <Button
                size="sm"
                variant="outline"
                loading={actions.status.isPending}
                onClick={() => setStatus("closed")}
              >
                <Lock aria-hidden />
                {t("inventory:units.close")}
              </Button>
            </div>
          ) : undefined
        }
        tabs={[
          {
            value: "contents",
            icon: Boxes,
            label: t("inventory:units.tabs.contents"),
            badge:
              unit.lineCount > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {unit.lineCount}
                </span>
              ) : undefined,
          },
          {
            value: "units",
            icon: Package,
            label: t("inventory:units.tabs.units"),
            badge:
              unit.childCount > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {unit.childCount}
                </span>
              ) : undefined,
          },
          {
            value: "history",
            icon: History,
            label: t("inventory:units.tabs.history"),
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          onSearchChange({ view: next === "contents" ? "" : next })
        }
        properties={<UnitProperties workspaceId={workspaceId} unit={unit} />}
      >
        {view === "contents" && (
          <UnitContents
            workspaceId={workspaceId}
            unit={unit}
            mayEdit={mayEdit && isOpen}
          />
        )}
        {view === "units" &&
          (unit.children.length === 0 ? (
            <SectionEmpty>{t("inventory:units.noUnitsInside")}</SectionEmpty>
          ) : (
            <SectionList>
              {unit.children.map((child) => (
                <UnitRow
                  key={child.id}
                  workspaceId={workspaceId}
                  unit={child}
                />
              ))}
            </SectionList>
          ))}
        {view === "history" && (
          <UnitHistory workspaceId={workspaceId} unitId={unit.id} />
        )}
      </RecordPageShell>
      <PackDialog
        workspaceId={workspaceId}
        unit={unit}
        open={dialog === "pack"}
        onOpenChange={toggle("pack")}
      />
      <CreateUnitDialog
        workspaceId={workspaceId}
        parent={unit}
        open={dialog === "inside"}
        onOpenChange={toggle("inside")}
        onCreated={() => onSearchChange({ view: "units" })}
      />
      <MoveUnitDialog
        workspaceId={workspaceId}
        unit={unit}
        open={dialog === "move"}
        onOpenChange={toggle("move")}
      />
      <NestDialog
        workspaceId={workspaceId}
        unit={unit}
        open={dialog === "nest"}
        onOpenChange={toggle("nest")}
      />
      <ConfirmDelete
        name={unit.number}
        description={t("inventory:units.deleteDescription")}
        open={dialog === "delete"}
        onOpenChange={toggle("delete")}
        pending={actions.remove.isPending}
        onConfirm={() =>
          actions.remove.mutate(unit.id, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/inventory",
                params: { workspaceId },
                search: { tab: "units" },
              }),
            onError,
          })
        }
      />
      {labelPrinting.dialog}
    </>
  );
}

function UnitContents({
  workspaceId,
  unit,
  mayEdit,
}: {
  workspaceId: string;
  unit: HandlingUnit;
  mayEdit: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { unpack } = useHandlingUnitActions(workspaceId);
  if (unit.contents.length === 0) {
    return <SectionEmpty>{t("inventory:units.emptyContents")}</SectionEmpty>;
  }
  return (
    <SectionList>
      {unit.contents.map((line) => (
        <li
          key={line.id}
          className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <Link
              to="/dashboard/workspace/$workspaceId/items/item/$itemId"
              params={{ workspaceId, itemId: line.itemId }}
              className={`${LINK} truncate font-medium`}
            >
              {line.itemNumber}{" "}
              <span className="font-normal text-muted-foreground">
                {line.itemName}
              </span>
            </Link>
            {line.lotNumber && (
              <span className="truncate font-mono text-muted-foreground text-xs">
                {line.lotNumber}
              </span>
            )}
          </span>
          <span className="shrink-0 font-medium tabular-nums">
            {format(line.quantity, line.unitCode ?? undefined)}
          </span>
          {mayEdit && (
            <Button
              variant="ghost"
              size="sm"
              loading={
                unpack.isPending && unpack.variables?.contentId === line.id
              }
              onClick={() =>
                unpack.mutate(
                  { unitId: unit.id, contentId: line.id, quantity: null },
                  {
                    onError: (caught) =>
                      toast.error(
                        inventoryErrorText(caught, t("inventory:units.failed")),
                      ),
                  },
                )
              }
            >
              {t("inventory:units.unpack")}
            </Button>
          )}
        </li>
      ))}
    </SectionList>
  );
}

function UnitProperties({
  workspaceId,
  unit,
}: {
  workspaceId: string;
  unit: HandlingUnit;
}) {
  const { t, i18n } = useTranslation();
  const none = <span className="text-muted-foreground">—</span>;
  return (
    <PropertyPanel title={t("inventory:units.properties")}>
      <PropertyRow label={t("inventory:units.number")}>
        <span className="font-mono">{unit.number}</span>
      </PropertyRow>
      <PropertyRow label={t("inventory:units.site")}>
        {unit.siteName}
      </PropertyRow>
      <PropertyRow label={t("inventory:units.bin")}>
        {unit.binId && unit.binCode ? (
          <Link
            to="/dashboard/workspace/$workspaceId/inventory/locations/$binId"
            params={{ workspaceId, binId: unit.binId }}
            className={LINK}
          >
            {unit.binCode}
          </Link>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("inventory:units.outer")}>
        {unit.parentId && unit.parentNumber ? (
          <Link
            to="/dashboard/workspace/$workspaceId/inventory/units/$unitId"
            params={{ workspaceId, unitId: unit.parentId }}
            className={`${LINK} font-mono`}
          >
            {unit.parentNumber}
          </Link>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("inventory:units.shipment")}>
        {unit.shipment ? (
          <Link
            to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
            params={{ workspaceId, documentId: unit.shipment.id }}
            className={LINK}
          >
            <Truck aria-hidden className="me-1 inline size-3.5" />
            {unit.shipment.number}
          </Link>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("inventory:units.closedAt")}>
        {unit.closedAt ? formatDateTime(unit.closedAt, i18n.language) : none}
      </PropertyRow>
      {unit.note && (
        <PropertyRow label={t("inventory:units.note")}>{unit.note}</PropertyRow>
      )}
    </PropertyPanel>
  );
}

/** Who packed, closed, moved and shipped the unit, and when. */
function UnitHistory({
  workspaceId,
  unitId,
}: {
  workspaceId: string;
  unitId: string;
}) {
  const { t } = useTranslation();
  const fields: Record<string, string> = {
    fields: t("inventory:units.historyFields"),
    kind: t("inventory:units.kind"),
    note: t("inventory:units.note"),
  };
  const describe = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    switch (action) {
      case "packed":
        return t("inventory:units.actions.packed", {
          item: displayValue(changes.item),
        });
      case "unpacked":
        return t("inventory:units.actions.unpacked");
      case "closed":
        return t("inventory:units.actions.closed");
      case "reopened":
        return t("inventory:units.actions.reopened");
      case "nested":
        return t("inventory:units.actions.nested");
      case "unnested":
        return t("inventory:units.actions.unnested");
      case "moved":
        return t("inventory:units.actions.moved", {
          bin: displayValue(changes.to),
        });
      case "put_on_shipment":
        return t("inventory:units.actions.putOnShipment");
      case "taken_off_shipment":
        return t("inventory:units.actions.takenOffShipment");
      default:
        return null;
    }
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType="handling_unit"
      recordId={unitId}
      describeAction={describe}
      describeField={(field) => fields[field] ?? null}
      describeValue={namedFields(fields)}
    />
  );
}
