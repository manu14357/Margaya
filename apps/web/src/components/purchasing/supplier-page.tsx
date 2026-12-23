import { Link, useNavigate } from "@tanstack/react-router";
import {
  Building2,
  ChartColumn,
  CircleAlert,
  CircleCheck,
  CircleOff,
  CirclePlay,
  CircleX,
  Clock,
  Download,
  FileText,
  History,
  LayoutList,
  type LucideIcon,
  Package,
  Pencil,
  Send,
  ShoppingCart,
  Trash2,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { SupplierReview } from "@/components/ai-commercial/supplier-review";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  EmptyState,
  LoadError,
  OptionSelect,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { RecordRisks } from "@/components/quality/risks/record-risks";
import {
  RecordComments,
  RecordFields,
  RecordFiles,
  RecordPageShell,
  RecordPrimaryAction,
  RecordTags,
} from "@/components/record-page";
import type { RecordPageAction } from "@/components/record-page/record-page-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  SupplierAction,
  SupplierDetail,
  SupplierStatus,
} from "@/fetchers/purchasing/suppliers";
import {
  useExportSupplierItems,
  useSupplierStatus,
  useUpdateSupplier,
} from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { useSupplier } from "@/hooks/queries/purchasing/use-suppliers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { OrderCreateDialog } from "./order-create-dialog";
import { shippingLine } from "./shipping-terms";
import { DeleteSupplierDialog, SupplierActionDialog } from "./supplier-actions";
import {
  SupplierPerformanceView,
  SupplierPurchases,
} from "./supplier-activity";
import {
  SupplierContactsSection,
  SupplierLocationsSection,
} from "./supplier-contacts";
import { SupplierFormDialog } from "./supplier-form-dialog";
import { SupplierItemsSection } from "./supplier-items-section";
import {
  useSupplierFieldName,
  useSupplierHistoryAction,
} from "./supplier-labels";
import { SupplierPortalSection } from "./supplier-portal-section";
import { SupplierProcessesSection } from "./supplier-processes-section";
import {
  SUPPLIER_RECORD,
  SupplierApprovalMark,
  SupplierStatusBadge,
  TEXT_LINK,
  usePurchasingError,
  useSupplierStatusLabels,
  useSupplierWarning,
} from "./supplier-ui";

const VIEWS = [
  "overview",
  "purchases",
  "performance",
  "items",
  "files",
  "history",
] as const;
type View = (typeof VIEWS)[number];
const isView = (value: unknown): value is View =>
  (VIEWS as readonly unknown[]).includes(value);

/** One supplier: who they are, what they sell, and whether to buy there. */
export function SupplierPage({
  workspaceId,
  supplierId,
  search,
}: {
  workspaceId: string;
  supplierId: string;
  search: ModuleSearch;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="purchasing">
      <SupplierContent
        // A half-typed form never carries over to another supplier.
        key={supplierId}
        workspaceId={workspaceId}
        supplierId={supplierId}
        view={isView(search.view) ? search.view : "overview"}
      />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Purchasing is off. */
function SupplierContent({
  workspaceId,
  supplierId,
  view,
}: {
  workspaceId: string;
  supplierId: string;
  view: View;
}) {
  const { t } = useTranslation();
  const supplier = useSupplier(workspaceId, supplierId);
  const back = (
    <TopBarBack
      label={t("purchasing:suppliers.page.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing"
          params={{ workspaceId }}
          search={{ tab: "suppliers" }}
        />
      }
    />
  );
  if (supplier.data) {
    return (
      <SupplierView
        workspaceId={workspaceId}
        supplier={supplier.data}
        view={view}
        back={back}
      />
    );
  }
  const missing =
    supplier.error instanceof HttpError && supplier.error.status === 404;
  return (
    <>
      <PageTitle title={t("purchasing:tabs.suppliers")} />
      <WorkspaceLayout title={t("purchasing:tabs.suppliers")} back={back}>
        {supplier.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<Building2 aria-hidden />}
            title={t("purchasing:suppliers.page.missingTitle")}
            description={t("purchasing:suppliers.page.missingDescription")}
          />
        ) : (
          <LoadError onRetry={() => void supplier.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

function SupplierView({
  workspaceId,
  supplier,
  view,
  back,
}: {
  workspaceId: string;
  supplier: SupplierDetail;
  view: View;
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const explain = usePurchasingError();
  const {
    canUpdateSuppliers,
    canDeleteSuppliers,
    canReadPurchaseOrders,
    canReadRfqs,
    canReadSupplierBills,
    canCreatePurchaseOrders,
  } = useWorkspacePermission();
  const canOrder =
    canCreatePurchaseOrders() &&
    supplier.status !== "inactive" &&
    supplier.status !== "rejected";
  const seesPurchases =
    canReadPurchaseOrders() || canReadRfqs() || canReadSupplierBills();
  const canEdit = canUpdateSuppliers();
  const move = useSupplierStatus(workspaceId, supplier.id);
  const exportItems = useExportSupplierItems(workspaceId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [asking, setAsking] = useState<"reject" | "deactivate" | null>(null);
  const historyAction = useSupplierHistoryAction();
  const fieldName = useSupplierFieldName();
  const warning = useSupplierWarning();
  const statusLabels = useSupplierStatusLabels();

  const { approval, allowedActions } = supplier;
  const may = (action: SupplierAction) => allowedActions.includes(action);
  const openView = (next: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/purchasing/suppliers/$supplierId",
      params: { workspaceId, supplierId: supplier.id },
      search: next === "overview" ? {} : { view: next },
      replace: true,
    });

  const done: Partial<Record<SupplierAction, string>> = {
    submit: t("purchasing:suppliers.actions.submitted"),
    withdraw: t("purchasing:suppliers.actions.withdrawn"),
    approve: t("purchasing:suppliers.actions.approved"),
    reactivate: t("purchasing:suppliers.actions.reactivated"),
  };
  const run = (action: SupplierAction) =>
    move.mutate(
      { action },
      {
        onSuccess: () => toast.success(done[action] ?? ""),
        onError: (caught) => toast.error(explain(caught)),
      },
    );

  const moves: {
    id: SupplierAction;
    label: string;
    icon: LucideIcon;
    onSelect: () => void;
    destructive?: boolean;
  }[] = [
    {
      id: "approve" as const,
      label: t("purchasing:suppliers.actions.approve"),
      icon: CircleCheck,
      onSelect: () => run("approve"),
    },
    {
      id: "submit" as const,
      label: t("purchasing:suppliers.actions.submit"),
      icon: Send,
      onSelect: () => run("submit"),
    },
    {
      id: "withdraw" as const,
      label: t("purchasing:suppliers.actions.withdraw"),
      icon: Undo2,
      onSelect: () => run("withdraw"),
    },
    {
      id: "reactivate" as const,
      label: t("purchasing:suppliers.actions.reactivate"),
      icon: CirclePlay,
      onSelect: () => run("reactivate"),
    },
    {
      id: "reject" as const,
      label: t("purchasing:suppliers.actions.reject"),
      icon: CircleX,
      onSelect: () => setAsking("reject"),
    },
    {
      id: "deactivate" as const,
      label: t("purchasing:suppliers.actions.deactivate"),
      icon: CircleOff,
      onSelect: () => setAsking("deactivate"),
    },
  ].filter((action) => may(action.id));

  // Approval leads only where it matters; elsewhere editing does.
  const approvalMatters =
    approval.required ||
    approval.policyName !== null ||
    supplier.status === "pending" ||
    supplier.status === "rejected";
  const lead = moves.find(
    (action) =>
      action.id === "reactivate" ||
      (approvalMatters && (action.id === "approve" || action.id === "submit")),
  );
  const edit = {
    id: "edit",
    label: t("purchasing:suppliers.actions.edit"),
    icon: Pencil,
    onSelect: () => setEditing(true),
  };
  const moreActions: RecordPageAction[] = [
    ...(canOrder
      ? [
          {
            id: "order",
            label: t("purchasing:orders.new"),
            icon: ShoppingCart,
            onSelect: () => setOrdering(true),
          },
        ]
      : []),
    ...(canEdit && lead ? [edit] : []),
    ...moves.filter((action) => action !== lead),
    ...(supplier.itemCount > 0
      ? [
          {
            id: "export",
            label: t("purchasing:suppliers.actions.exportItems"),
            icon: Download,
            onSelect: () =>
              exportItems.mutate(
                {
                  supplierId: supplier.id,
                  fileName: `${supplier.number}-items.csv`,
                },
                {
                  onError: () => toast.error(t("records:export.error")),
                },
              ),
          },
        ]
      : []),
    ...(canDeleteSuppliers()
      ? [
          {
            id: "delete",
            label: t("purchasing:suppliers.actions.delete"),
            icon: Trash2,
            destructive: true,
            onSelect: () => setDeleting(true),
          },
        ]
      : []),
  ];
  const primary = lead ?? (canEdit ? edit : null);

  return (
    <>
      <RecordPageShell
        title={supplier.name}
        number={supplier.number}
        place={t("purchasing:tabs.suppliers")}
        back={back}
        status={
          <>
            <SupplierStatusBadge status={supplier.status} />
            <SupplierApprovalMark
              approved={approval.approved}
              required={approval.required}
              status={supplier.status}
            />
          </>
        }
        meta={
          <span>
            {supplier.createdBy
              ? t("purchasing:suppliers.page.addedBy", {
                  name: supplier.createdBy.name,
                  date: formatDateMedium(supplier.createdAt),
                })
              : t("purchasing:suppliers.page.added", {
                  date: formatDateMedium(supplier.createdAt),
                })}
          </span>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={SUPPLIER_RECORD}
              recordId={supplier.id}
              name={supplier.name}
              path={`purchasing/suppliers/${supplier.id}`}
            />
            {primary && (
              <RecordPrimaryAction
                icon={primary.icon}
                label={primary.label}
                onClick={primary.onSelect}
                loading={move.isPending}
              />
            )}
          </>
        }
        moreActions={moreActions}
        banner={
          <SupplierBanner workspaceId={workspaceId} supplier={supplier} />
        }
        tabs={[
          {
            value: "overview",
            label: t("purchasing:suppliers.page.overview"),
            icon: LayoutList,
          },
          ...(seesPurchases
            ? [
                {
                  value: "purchases",
                  label: t("purchasing:suppliers.page.purchases"),
                  icon: ShoppingCart,
                },
              ]
            : []),
          {
            value: "performance",
            label: t("purchasing:suppliers.page.performance"),
            icon: ChartColumn,
          },
          {
            value: "items",
            label: t("purchasing:suppliers.page.items"),
            icon: Package,
            badge:
              supplier.itemCount > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {supplier.itemCount}
                </span>
              ) : undefined,
          },
          {
            value: "files",
            label: t("purchasing:suppliers.page.files"),
            icon: FileText,
          },
          {
            value: "history",
            label: t("purchasing:suppliers.page.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={openView}
        properties={
          <SupplierProperties
            workspaceId={workspaceId}
            supplier={supplier}
            canEdit={canEdit}
          />
        }
      >
        {view === "overview" && (
          <div className="flex min-w-0 flex-col gap-8">
            <SupplierContactsSection
              workspaceId={workspaceId}
              supplierId={supplier.id}
              canEdit={canEdit}
              contacts={supplier.contacts}
            />
            <SupplierPortalSection
              workspaceId={workspaceId}
              supplierId={supplier.id}
              contacts={supplier.contacts}
            />
            <SupplierLocationsSection
              workspaceId={workspaceId}
              supplierId={supplier.id}
              canEdit={canEdit}
              locations={supplier.locations}
            />
            {supplier.notes && (
              <RecordSection
                id={`supplier-notes-${supplier.id}`}
                title={t("purchasing:suppliers.fields.notes")}
              >
                <p className="whitespace-pre-wrap break-words text-sm">
                  {supplier.notes}
                </p>
              </RecordSection>
            )}
            <SupplierReview
              workspaceId={workspaceId}
              supplierId={supplier.id}
            />
            <RecordRisks
              workspaceId={workspaceId}
              record={{ type: "supplier", id: supplier.id }}
            />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={SUPPLIER_RECORD}
              recordId={supplier.id}
              canEdit={canEdit}
              defaultTaskTitle={`${supplier.number} ${supplier.name}`}
            />
            <RecordFields
              workspaceId={workspaceId}
              recordType={SUPPLIER_RECORD}
              recordId={supplier.id}
              canEdit={canEdit}
            />
            <RecordTags
              workspaceId={workspaceId}
              recordType={SUPPLIER_RECORD}
              recordId={supplier.id}
              canEdit={canEdit}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={SUPPLIER_RECORD}
              recordId={supplier.id}
            />
          </div>
        )}
        {view === "purchases" && seesPurchases && (
          <SupplierPurchases
            workspaceId={workspaceId}
            supplierId={supplier.id}
          />
        )}
        {view === "performance" && (
          <SupplierPerformanceView
            workspaceId={workspaceId}
            supplierId={supplier.id}
          />
        )}
        {view === "items" && (
          <div className="flex min-w-0 flex-col gap-8">
            <SupplierItemsSection
              workspaceId={workspaceId}
              supplier={supplier}
              canEdit={canEdit}
            />
            <SupplierProcessesSection
              workspaceId={workspaceId}
              supplierId={supplier.id}
              canEdit={canEdit}
            />
          </div>
        )}
        {view === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={SUPPLIER_RECORD}
            recordId={supplier.id}
            canEdit={canEdit}
          />
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={SUPPLIER_RECORD}
            recordId={supplier.id}
            describeAction={historyAction}
            describeField={fieldName}
            describeWarning={warning}
            describeValue={(field, value) =>
              field === "status"
                ? (statusLabels[value as SupplierStatus] ?? null)
                : null
            }
          />
        )}
      </RecordPageShell>

      {canEdit && (
        <SupplierFormDialog
          workspaceId={workspaceId}
          supplier={supplier}
          open={editing}
          onOpenChange={setEditing}
        />
      )}
      {canOrder && (
        <OrderCreateDialog
          workspaceId={workspaceId}
          supplierId={supplier.id}
          open={ordering}
          onOpenChange={setOrdering}
          onCreated={(order) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
              params: { workspaceId, orderId: order.id },
            })
          }
        />
      )}
      <SupplierActionDialog
        workspaceId={workspaceId}
        supplier={supplier}
        action={asking}
        onClose={() => setAsking(null)}
      />
      <DeleteSupplierDialog
        workspaceId={workspaceId}
        supplier={supplier}
        open={deleting}
        onOpenChange={setDeleting}
        onDeactivate={
          may("deactivate") ? () => setAsking("deactivate") : undefined
        }
      />
    </>
  );
}

/** Why the supplier can't be used now, and what to do about it. */
function SupplierBanner({
  workspaceId,
  supplier,
}: {
  workspaceId: string;
  supplier: SupplierDetail;
}) {
  const { t } = useTranslation();
  const { approval, status } = supplier;
  if (status === "pending") {
    return (
      <Alert variant="info">
        <Clock aria-hidden />
        <AlertTitle>{t("purchasing:suppliers.banner.pending")}</AlertTitle>
        <AlertDescription>
          <p>
            {approval.policyName
              ? t("purchasing:suppliers.banner.pendingPolicy", {
                  policy: approval.policyName,
                })
              : t("purchasing:suppliers.banner.pendingHint")}
          </p>
          {approval.task && (
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
              params={{
                workspaceId,
                projectId: approval.task.projectId,
                taskId: approval.task.id,
              }}
              className={`font-medium text-foreground ${TEXT_LINK}`}
            >
              {t("purchasing:suppliers.banner.openTask", {
                task: approval.task.key,
              })}
            </Link>
          )}
        </AlertDescription>
      </Alert>
    );
  }
  if (status === "inactive" || status === "rejected") {
    return (
      <Alert variant="warning">
        <CircleOff aria-hidden />
        <AlertTitle>
          {status === "inactive"
            ? t("purchasing:suppliers.banner.inactive")
            : t("purchasing:suppliers.banner.rejected")}
        </AlertTitle>
        <AlertDescription>
          {t("purchasing:suppliers.banner.noOrders")}
        </AlertDescription>
      </Alert>
    );
  }
  if (approval.required && !approval.approved) {
    return (
      <Alert variant="warning">
        <CircleAlert aria-hidden />
        <AlertTitle>{t("purchasing:suppliers.banner.notApproved")}</AlertTitle>
        <AlertDescription>
          {t("purchasing:suppliers.banner.required")}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

function SupplierProperties({
  workspaceId,
  supplier,
  canEdit,
}: {
  workspaceId: string;
  supplier: SupplierDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const update = useUpdateSupplier(workspaceId, supplier.id);
  const explain = usePurchasingError();
  const { canReadPurchaseOrders } = useWorkspacePermission();
  const { approval } = supplier;
  const stages =
    supplier.stage && !supplier.stages.includes(supplier.stage)
      ? [...supplier.stages, supplier.stage]
      : supplier.stages;
  const none = <Muted>{t("purchasing:suppliers.page.none")}</Muted>;

  return (
    <PropertyPanel title={t("records:page.properties")}>
      <PropertyRow label={t("purchasing:suppliers.fields.stage")}>
        {canEdit && stages.length > 0 ? (
          <OptionSelect
            size="sm"
            className="w-full"
            label={t("purchasing:suppliers.fields.stage")}
            value={supplier.stage}
            noneLabel={t("purchasing:suppliers.form.noStage")}
            disabled={update.isPending}
            options={stages.map((stage) => ({ value: stage, label: stage }))}
            onChange={(stage) =>
              update.mutate(
                { stage },
                { onError: (caught) => toast.error(explain(caught)) },
              )
            }
          />
        ) : (
          (supplier.stage ?? none)
        )}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.approval.title")}>
        {approval.approved && approval.approvedAt ? (
          approval.approvedBy ? (
            t("purchasing:suppliers.approval.by", {
              name: approval.approvedBy.name,
              date: formatDateMedium(approval.approvedAt),
            })
          ) : (
            t("purchasing:suppliers.approval.on", {
              date: formatDateMedium(approval.approvedAt),
            })
          )
        ) : (
          <Muted>{t("purchasing:suppliers.approval.notApproved")}</Muted>
        )}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.email")}>
        {supplier.email ? (
          <a
            href={`mailto:${supplier.email}`}
            className={`min-w-0 break-all ${TEXT_LINK}`}
          >
            {supplier.email}
          </a>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.phone")}>
        {supplier.phone ? (
          <a
            href={`tel:${supplier.phone.replace(/[^\d+]/g, "")}`}
            className={TEXT_LINK}
          >
            {supplier.phone}
          </a>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.website")}>
        {supplier.website ? (
          <a
            href={supplier.website}
            target="_blank"
            rel="noopener noreferrer"
            className={`min-w-0 break-all ${TEXT_LINK}`}
          >
            {supplier.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
          </a>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.currency")}>
        {supplier.currency}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.paymentTerms")}>
        {supplier.paymentTerms ?? none}
      </PropertyRow>
      <PropertyRow label={t("purchasing:shipping.title")}>
        {shippingLine(supplier) ?? none}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.leadTimeDays")}>
        {supplier.leadTimeDays === null
          ? none
          : t("purchasing:suppliers.page.days", {
              count: supplier.leadTimeDays,
            })}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.accountNumber")}>
        {supplier.accountNumber ?? none}
      </PropertyRow>
      <PropertyRow label={t("purchasing:suppliers.fields.taxId")}>
        {supplier.taxId ?? none}
      </PropertyRow>
      {supplier.externalRef && (
        <PropertyRow label={t("purchasing:suppliers.fields.externalRef")}>
          {supplier.externalRef}
        </PropertyRow>
      )}
      {supplier.orderCount !== null && canReadPurchaseOrders() && (
        <PropertyRow label={t("purchasing:tabs.orders")}>
          {supplier.orderCount > 0 ? (
            <Link
              to="/dashboard/workspace/$workspaceId/purchasing"
              params={{ workspaceId }}
              search={{ tab: "orders", supplierId: supplier.id }}
              className={TEXT_LINK}
            >
              {t("purchasing:suppliers.page.orders", {
                count: supplier.orderCount,
              })}
            </Link>
          ) : (
            none
          )}
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}
