import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  History,
  LayoutList,
  Paperclip,
  Pencil,
  Rows3,
  Truck,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { useStockPosting } from "@/components/inventory/use-stock-posting";
import {
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { RecordComments } from "@/components/record-page/record-comments";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { SupplierReturn } from "@/fetchers/purchasing/returns";
import {
  useSupplierReturn,
  useSupplierReturnActions,
} from "@/hooks/queries/purchasing/use-supplier-returns";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { displayValue, namedFields } from "@/lib/app-record/history";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { useOrderError } from "./order-ui";
import {
  ReturnDetailsDialog,
  ReturnLinesDialog,
  ReturnStatusBadge,
} from "./return-dialogs";
import { TEXT_LINK } from "./supplier-ui";

const RECORD = "supplier_return";
const VIEWS = ["lines", "files", "history"] as const;
type View = (typeof VIEWS)[number];

type Props = { workspaceId: string; returnId: string; search: ModuleSearch };

/** One return to a supplier: its goods, its links and its shipment. */
export function SupplierReturnPage(props: Props) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="purchasing">
      <ReturnGate {...props} />
    </AppGate>
  );
}

function ReturnGate({ workspaceId, returnId, search }: Props) {
  const { t } = useTranslation();
  const query = useSupplierReturn(workspaceId, returnId);
  const back = (
    <TopBarBack
      label={t("purchasing:returns.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing"
          params={{ workspaceId }}
          search={{ tab: "returns" }}
        />
      }
    />
  );
  if (query.data) {
    return (
      <ReturnView
        key={returnId}
        workspaceId={workspaceId}
        value={query.data}
        search={search}
        back={back}
      />
    );
  }
  const missing =
    query.error instanceof HttpError && query.error.status === 404;
  return (
    <WorkspaceLayout title={t("purchasing:title")} back={back}>
      {query.isPending ? (
        <RecordSkeleton />
      ) : missing ? (
        <EmptyState
          title={t("purchasing:returns.missingTitle")}
          description={t("purchasing:returns.missingDescription")}
        />
      ) : (
        <LoadError onRetry={() => void query.refetch()} />
      )}
    </WorkspaceLayout>
  );
}

function ReturnView({
  workspaceId,
  value,
  search,
  back,
}: {
  workspaceId: string;
  value: SupplierReturn;
  search: ModuleSearch;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const permissions = useWorkspacePermission();
  const inventoryOn = useWorkspaceApps(workspaceId).isEnabled("inventory");
  const explain = useOrderError();
  const actions = useSupplierReturnActions(workspaceId);
  const posting = useStockPosting(workspaceId);
  const [dialog, setDialog] = useState<"lines" | "details" | null>(null);
  const view: View = VIEWS.find((known) => known === search.view) ?? "lines";
  const draft = value.status === "draft";
  const mayUpdate = permissions.canUpdatePurchaseOrders();
  // With Inventory on, shipping takes stock out, which needs that right too.
  const mayShip =
    draft &&
    value.lines.length > 0 &&
    permissions.canReceivePurchaseOrders() &&
    (!inventoryOn || permissions.canMoveStock());
  const onError = (caught: unknown) => toast.error(explain(caught));

  const ship = () =>
    void posting.run(async (acknowledgedWarnings) => {
      const shipped = await actions.ship.mutateAsync({
        returnId: value.id,
        acknowledgedWarnings,
      });
      toast.success(
        t("purchasing:returns.shippedToast", { number: shipped.number }),
      );
    });

  const more: RecordPageAction[] = [
    ...(mayUpdate && draft
      ? [
          {
            id: "details",
            label: t("purchasing:returns.editDetails"),
            icon: Pencil,
            onSelect: () => setDialog("details"),
          },
        ]
      : []),
    ...(mayUpdate && draft && value.purchaseOrderId
      ? [
          {
            id: "lines",
            label: t("purchasing:returns.changeLines"),
            icon: Rows3,
            onSelect: () => setDialog("lines"),
          },
        ]
      : []),
    ...(mayUpdate && draft
      ? [
          {
            id: "cancel",
            label: t("purchasing:returns.cancel"),
            icon: Ban,
            destructive: true,
            onSelect: () => actions.cancel.mutate(value.id, { onError }),
          },
        ]
      : []),
  ];

  return (
    <>
      <RecordPageShell
        title={value.supplierName}
        number={value.number}
        place={t("purchasing:title")}
        back={back}
        status={<ReturnStatusBadge status={value.status} />}
        meta={
          <span>
            {t("purchasing:returns.createdOn", {
              date: formatDateMedium(value.createdAt, i18n.language),
            })}
          </span>
        }
        primaryAction={
          mayShip ? (
            <RecordPrimaryAction
              icon={Truck}
              label={t("purchasing:returns.ship")}
              loading={posting.pending || actions.ship.isPending}
              onClick={ship}
            />
          ) : mayUpdate && value.status === "cancelled" ? (
            <RecordPrimaryAction
              icon={Undo2}
              label={t("purchasing:returns.reopen")}
              variant="outline"
              loading={actions.reopen.isPending}
              onClick={() => actions.reopen.mutate(value.id, { onError })}
            />
          ) : undefined
        }
        moreActions={more}
        tabs={[
          {
            value: "lines",
            label: t("purchasing:returns.views.lines"),
            icon: LayoutList,
          },
          {
            value: "files",
            label: t("purchasing:returns.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("purchasing:returns.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/purchasing/returns/$returnId",
            params: { workspaceId, returnId: value.id },
            search: next === "lines" ? {} : { view: next },
            replace: true,
          })
        }
        properties={
          <ReturnProperties workspaceId={workspaceId} value={value} />
        }
      >
        {view === "lines" && <ReturnLines value={value} />}
        {view === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={RECORD}
            recordId={value.id}
            canEdit={mayUpdate}
          />
        )}
        {view === "history" && (
          <div className="flex flex-col gap-8">
            <RecordComments
              workspaceId={workspaceId}
              recordType={RECORD}
              recordId={value.id}
            />
            <ReturnHistory workspaceId={workspaceId} returnId={value.id} />
          </div>
        )}
      </RecordPageShell>
      {value.purchaseOrderId && (
        <ReturnLinesDialog
          workspaceId={workspaceId}
          orderId={value.purchaseOrderId}
          existing={value}
          open={dialog === "lines"}
          onOpenChange={(open) => setDialog(open ? "lines" : null)}
        />
      )}
      <ReturnDetailsDialog
        workspaceId={workspaceId}
        value={value}
        open={dialog === "details"}
        onOpenChange={(open) => setDialog(open ? "details" : null)}
      />
      {posting.dialog}
    </>
  );
}

function ReturnLines({ value }: { value: SupplierReturn }) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  if (value.lines.length === 0) {
    return <SectionEmpty>{t("purchasing:returns.noLines")}</SectionEmpty>;
  }
  return (
    <SectionList>
      {value.lines.map((line) => (
        <li
          key={line.id}
          className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm"
        >
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">
              {line.itemNumber}{" "}
              <span className="font-normal text-muted-foreground">
                {line.itemName}
              </span>
            </span>
            <span className="break-words text-muted-foreground text-xs">
              {[line.reason, line.receiptNumber, line.binCode]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="shrink-0 font-medium tabular-nums">
            {format(line.quantity, line.unitCode ?? undefined)}
          </span>
        </li>
      ))}
    </SectionList>
  );
}

function ReturnProperties({
  workspaceId,
  value,
}: {
  workspaceId: string;
  value: SupplierReturn;
}) {
  const { t, i18n } = useTranslation();
  const { canReadStock } = useWorkspacePermission();
  const inventoryOn = useWorkspaceApps(workspaceId).isEnabled("inventory");
  const none = <span className="text-muted-foreground">—</span>;
  const issueLink = (issueId: string, label: string) => (
    <Link
      to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
      params={{ workspaceId, issueId }}
      className={TEXT_LINK}
    >
      {label}
    </Link>
  );
  return (
    <PropertyPanel title={t("purchasing:returns.properties")}>
      <PropertyRow label={t("purchasing:returns.supplier")}>
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing/suppliers/$supplierId"
          params={{ workspaceId, supplierId: value.supplierId }}
          className={TEXT_LINK}
        >
          {value.supplierName}
        </Link>
      </PropertyRow>
      <PropertyRow label={t("purchasing:returns.order")}>
        {value.purchaseOrderId ? (
          <Link
            to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
            params={{ workspaceId, orderId: value.purchaseOrderId }}
            className={TEXT_LINK}
          >
            {value.purchaseOrderNumber}
          </Link>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("purchasing:returns.site")}>
        {value.siteName}
      </PropertyRow>
      <PropertyRow label={t("purchasing:returns.reason")}>
        {value.reason ?? none}
      </PropertyRow>
      <PropertyRow label={t("purchasing:returns.rma")}>
        {value.supplierRma ?? none}
      </PropertyRow>
      {value.ncr && (
        <PropertyRow label={t("purchasing:returns.ncr")}>
          {issueLink(value.ncr.id, value.ncr.number)}
        </PropertyRow>
      )}
      {value.scar && (
        <PropertyRow label={t("purchasing:returns.scar")}>
          {issueLink(value.scar.issueId, value.scar.number)}
        </PropertyRow>
      )}
      <PropertyRow label={t("purchasing:returns.shipment")}>
        {value.document ? (
          inventoryOn && canReadStock() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
              params={{ workspaceId, documentId: value.document.id }}
              className={TEXT_LINK}
            >
              {value.document.number}
            </Link>
          ) : (
            value.document.number
          )
        ) : (
          none
        )}
      </PropertyRow>
      {value.shippedAt && (
        <PropertyRow label={t("purchasing:returns.shippedAt")}>
          {formatDateTime(value.shippedAt, i18n.language)}
        </PropertyRow>
      )}
      {(value.carrier || value.trackingNumber) && (
        <PropertyRow label={t("purchasing:returns.carrier")}>
          {[value.carrier, value.trackingNumber].filter(Boolean).join(" · ")}
        </PropertyRow>
      )}
      {value.notes && (
        <PropertyRow label={t("purchasing:returns.notes")}>
          <span className="whitespace-pre-line">{value.notes}</span>
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}

/** Who started, changed, shipped and cancelled the return, and when. */
function ReturnHistory({
  workspaceId,
  returnId,
}: {
  workspaceId: string;
  returnId: string;
}) {
  const { t } = useTranslation();
  const fields: Record<string, string> = {
    fields: t("purchasing:returns.historyFields"),
    lines: t("purchasing:returns.views.lines"),
    reason: t("purchasing:returns.reason"),
    supplierRma: t("purchasing:returns.rma"),
    qualityIssueId: t("purchasing:returns.ncr"),
    supplierCarId: t("purchasing:returns.scar"),
    carrier: t("purchasing:returns.carrier"),
    trackingNumber: t("purchasing:returns.tracking"),
    notes: t("purchasing:returns.notes"),
  };
  const describe = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    switch (action) {
      case "lines_changed":
        return t("purchasing:returns.actions.linesChanged");
      case "shipped":
        return t("purchasing:returns.actions.shipped", {
          document: displayValue(changes.document),
        });
      case "unshipped":
        return t("purchasing:returns.actions.unshipped");
      case "cancelled":
        return t("purchasing:returns.actions.cancelled");
      case "reopened":
        return t("purchasing:returns.actions.reopened");
      default:
        return null;
    }
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={RECORD}
      recordId={returnId}
      describeAction={describe}
      describeField={(field) => fields[field] ?? null}
      describeValue={namedFields(fields)}
    />
  );
}
