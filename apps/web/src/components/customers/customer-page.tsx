import { Link, useNavigate } from "@tanstack/react-router";
import {
  Building2,
  CircleAlert,
  CircleOff,
  CirclePause,
  CirclePlay,
  ClipboardList,
  FilePlus2,
  Files,
  FileText,
  Hash,
  History,
  LayoutList,
  Pencil,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { shippingLine } from "@/components/purchasing/shipping-terms";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { RecordNcrs } from "@/components/quality/record-ncrs";
import {
  RecordComments,
  RecordFields,
  RecordPageShell,
  RecordPrimaryAction,
  RecordTags,
} from "@/components/record-page";
import type { RecordPageAction } from "@/components/record-page/record-page-shell";
import { InvoicesOwedStrip } from "@/components/sales/invoices-owed";
import { SalesOrderCreateDialog } from "@/components/sales/order-create-dialog";
import { QuoteCreateDialog } from "@/components/sales/quote-create-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  CustomerDetail,
  CustomerStatus,
} from "@/fetchers/customers/customers";
import { useCustomerStatus } from "@/hooks/mutations/customers/use-customer-mutations";
import { useCustomer } from "@/hooks/queries/customers/use-customers";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { CustomerStopDialog, DeleteCustomerDialog } from "./customer-actions";
import {
  CustomerAddressesSection,
  CustomerContactsSection,
} from "./customer-contacts";
import { CustomerDocuments } from "./customer-documents";
import { CustomerFiles, SharedElsewhere } from "./customer-files";
import { CustomerFormDialog } from "./customer-form-dialog";
import {
  useCustomerFieldName,
  useCustomerHistoryAction,
  useCustomerWarning,
} from "./customer-labels";
import { CustomerPartNumbersSection } from "./customer-part-numbers";
import { type CustomerApp, customerTo } from "./customer-parts";
import {
  CUSTOMER_RECORD,
  CustomerStatusBadge,
  useCustomerError,
  useCustomerStatusLabels,
} from "./customer-ui";
import { PortalLink } from "./portal-link";

const VIEWS = ["overview", "documents", "parts", "files", "history"] as const;
type View = (typeof VIEWS)[number];
const isView = (value: unknown): value is View =>
  (VIEWS as readonly unknown[]).includes(value);

/** One customer: who they are and everything done for them. */
export function CustomerPage({
  workspaceId,
  customerId,
  app,
  search,
}: {
  workspaceId: string;
  customerId: string;
  /** The module it was opened from. */
  app: CustomerApp;
  search: ModuleSearch;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey={app}>
      <CustomerContent
        // A half-typed form never carries over to another customer.
        key={customerId}
        workspaceId={workspaceId}
        customerId={customerId}
        app={app}
        view={isView(search.view) ? search.view : "overview"}
      />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while the module is off. */
function CustomerContent({
  workspaceId,
  customerId,
  app,
  view,
}: {
  workspaceId: string;
  customerId: string;
  app: CustomerApp;
  view: View;
}) {
  const { t } = useTranslation();
  const customer = useCustomer(workspaceId, customerId);
  const back = (
    <TopBarBack
      label={t("customers:page.back")}
      link={
        <Link
          to={
            app === "sales"
              ? "/dashboard/workspace/$workspaceId/sales"
              : "/dashboard/workspace/$workspaceId/service"
          }
          params={{ workspaceId }}
          search={{ tab: "customers" }}
        />
      }
    />
  );
  if (customer.data) {
    return (
      <CustomerView
        workspaceId={workspaceId}
        customer={customer.data}
        app={app}
        view={view}
        back={back}
      />
    );
  }
  const status =
    customer.error instanceof HttpError ? customer.error.status : null;
  return (
    <>
      <PageTitle title={t("sales:tabs.customers")} />
      <WorkspaceLayout title={t("sales:tabs.customers")} back={back}>
        {customer.isPending ? (
          <RecordSkeleton />
        ) : status === 404 ? (
          <EmptyState
            icon={<Building2 aria-hidden />}
            title={t("customers:page.missingTitle")}
            description={t("customers:page.missingDescription")}
          />
        ) : status === 403 ? (
          <EmptyState
            icon={<Building2 aria-hidden />}
            title={t("customers:page.noAccessTitle")}
            description={t("customers:page.noAccessDescription")}
          />
        ) : (
          <LoadError onRetry={() => void customer.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

function CustomerView({
  workspaceId,
  customer,
  app,
  view,
  back,
}: {
  workspaceId: string;
  customer: CustomerDetail;
  app: CustomerApp;
  view: View;
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const explain = useCustomerError();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const {
    canUpdateCustomers,
    canDeleteCustomers,
    canCreateSalesQuotes,
    canCreateSalesOrders,
  } = useWorkspacePermission();
  const canEdit = canUpdateCustomers();
  const move = useCustomerStatus(workspaceId, customer.id);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [stopping, setStopping] = useState<"on_hold" | "inactive" | null>(null);
  const historyAction = useCustomerHistoryAction();
  const fieldName = useCustomerFieldName();
  const warning = useCustomerWarning();
  const statusLabels = useCustomerStatusLabels();
  const { status } = customer;
  const stopped = status === "on_hold" || status === "inactive";
  const canQuote =
    isEnabled("sales") && canCreateSalesQuotes() && status !== "inactive";
  const canOrder =
    isEnabled("sales") && canCreateSalesOrders() && status !== "inactive";

  const openView = (next: string) =>
    void navigate({
      to: customerTo(app),
      params: { workspaceId, customerId: customer.id },
      search: next === "overview" ? {} : { view: next },
      replace: true,
    });
  const activate = () =>
    move.mutate(
      { status: "active" },
      {
        onSuccess: () =>
          toast.success(
            t("customers:actions.activated", { name: customer.name }),
          ),
        onError: (caught) => toast.error(explain(caught)),
      },
    );

  const edit = {
    id: "edit",
    label: t("customers:actions.edit"),
    icon: Pencil,
    onSelect: () => setEditing(true),
  };
  const resume = {
    id: "activate",
    label:
      status === "on_hold"
        ? t("customers:actions.resume")
        : status === "inactive"
          ? t("customers:actions.turnOn")
          : t("customers:actions.activate"),
    icon: CirclePlay,
    onSelect: activate,
  };
  const primary = !canEdit ? null : stopped ? resume : edit;
  const moreActions: RecordPageAction[] = [
    ...(canQuote
      ? [
          {
            id: "quote",
            label: t("customers:actions.newQuote"),
            icon: FilePlus2,
            onSelect: () => setQuoting(true),
          },
        ]
      : []),
    ...(canOrder
      ? [
          {
            id: "order",
            label: t("sales:orders.new"),
            icon: ClipboardList,
            onSelect: () => setOrdering(true),
          },
        ]
      : []),
    ...(canEdit
      ? [
          ...(stopped ? [edit] : []),
          ...(status === "prospect" ? [resume] : []),
          ...(stopped
            ? []
            : [
                {
                  id: "hold",
                  label: t("customers:actions.hold"),
                  icon: CirclePause,
                  onSelect: () => setStopping("on_hold"),
                },
              ]),
          ...(status === "inactive"
            ? []
            : [
                {
                  id: "off",
                  label: t("customers:actions.turnOff"),
                  icon: CircleOff,
                  onSelect: () => setStopping("inactive"),
                },
              ]),
        ]
      : []),
    ...(canDeleteCustomers()
      ? [
          {
            id: "delete",
            label: t("customers:actions.delete"),
            icon: Trash2,
            destructive: true,
            onSelect: () => setDeleting(true),
          },
        ]
      : []),
  ];

  return (
    <>
      <RecordPageShell
        title={customer.name}
        number={customer.number}
        place={t("sales:tabs.customers")}
        back={back}
        status={<CustomerStatusBadge status={status} />}
        meta={
          <span>
            {customer.createdBy
              ? t("customers:page.addedBy", {
                  name: customer.createdBy.name,
                  date: formatDateMedium(customer.createdAt),
                })
              : t("customers:page.added", {
                  date: formatDateMedium(customer.createdAt),
                })}
          </span>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={CUSTOMER_RECORD}
              recordId={customer.id}
              name={customer.name}
              path={`${app}/customers/${customer.id}`}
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
          stopped ? (
            <Alert variant="warning">
              {status === "on_hold" ? (
                <CircleAlert aria-hidden />
              ) : (
                <CircleOff aria-hidden />
              )}
              <AlertTitle>
                {status === "on_hold"
                  ? t("customers:banner.onHold")
                  : t("customers:banner.inactive")}
              </AlertTitle>
              <AlertDescription>
                {status === "on_hold"
                  ? t("customers:banner.onHoldHint")
                  : t("customers:banner.inactiveHint")}
              </AlertDescription>
            </Alert>
          ) : undefined
        }
        tabs={[
          {
            value: "overview",
            label: t("customers:page.overview"),
            icon: LayoutList,
          },
          {
            value: "documents",
            label: t("customers:documents.title"),
            icon: FileText,
          },
          {
            value: "parts",
            label: t("customers:parts.tab"),
            icon: Hash,
            badge:
              customer.partNumberCount > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {customer.partNumberCount}
                </span>
              ) : undefined,
          },
          { value: "files", label: t("customers:files.title"), icon: Files },
          {
            value: "history",
            label: t("customers:page.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={openView}
        properties={
          <CustomerProperties customer={customer} workspaceId={workspaceId} />
        }
      >
        {view === "overview" && (
          <div className="flex min-w-0 flex-col gap-8">
            <InvoicesOwedStrip
              workspaceId={workspaceId}
              customerId={customer.id}
            />
            <CustomerContactsSection
              workspaceId={workspaceId}
              customerId={customer.id}
              canEdit={canEdit}
              contacts={customer.contacts}
            />
            <CustomerAddressesSection
              workspaceId={workspaceId}
              customerId={customer.id}
              canEdit={canEdit}
              addresses={customer.addresses}
            />
            {customer.notes && (
              <RecordSection
                id={`customer-notes-${customer.id}`}
                title={t("customers:fields.notes")}
              >
                <p className="whitespace-pre-wrap break-words text-sm">
                  {customer.notes}
                </p>
              </RecordSection>
            )}
            <PortalLink workspaceId={workspaceId} customer={customer} />
            <RecordNcrs
              workspaceId={workspaceId}
              recordType="customer"
              recordId={customer.id}
            />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={CUSTOMER_RECORD}
              recordId={customer.id}
              canEdit={canEdit}
              defaultTaskTitle={customer.name}
            />
            <RecordFields
              workspaceId={workspaceId}
              recordType={CUSTOMER_RECORD}
              recordId={customer.id}
              canEdit={canEdit}
            />
            <RecordTags
              workspaceId={workspaceId}
              recordType={CUSTOMER_RECORD}
              recordId={customer.id}
              canEdit={canEdit}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={CUSTOMER_RECORD}
              recordId={customer.id}
            />
          </div>
        )}
        {view === "documents" && (
          <CustomerDocuments
            workspaceId={workspaceId}
            customerId={customer.id}
          />
        )}
        {view === "parts" && (
          <CustomerPartNumbersSection
            workspaceId={workspaceId}
            customerId={customer.id}
            count={customer.partNumberCount}
            canEdit={canEdit}
          />
        )}
        {view === "files" && (
          <div className="flex min-w-0 flex-col gap-8">
            <CustomerFiles
              workspaceId={workspaceId}
              customerId={customer.id}
              recordType={CUSTOMER_RECORD}
              recordId={customer.id}
              canEdit={canEdit}
            />
            <SharedElsewhere
              workspaceId={workspaceId}
              customerId={customer.id}
            />
          </div>
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={CUSTOMER_RECORD}
            recordId={customer.id}
            describeAction={historyAction}
            describeField={fieldName}
            describeWarning={warning}
            describeValue={(field, value) =>
              field === "status"
                ? (statusLabels[value as CustomerStatus] ?? null)
                : null
            }
          />
        )}
      </RecordPageShell>

      {canEdit && (
        <>
          <CustomerFormDialog
            workspaceId={workspaceId}
            customer={customer}
            open={editing}
            onOpenChange={setEditing}
          />
          <CustomerStopDialog
            workspaceId={workspaceId}
            customer={customer}
            status={stopping}
            onClose={() => setStopping(null)}
          />
        </>
      )}
      <DeleteCustomerDialog
        workspaceId={workspaceId}
        customer={customer}
        app={app}
        open={deleting}
        onOpenChange={setDeleting}
        onTurnOff={
          canEdit && status !== "inactive"
            ? () => setStopping("inactive")
            : undefined
        }
      />
      {canQuote && (
        <QuoteCreateDialog
          workspaceId={workspaceId}
          customerId={customer.id}
          open={quoting}
          onOpenChange={setQuoting}
        />
      )}
      {canOrder && (
        <SalesOrderCreateDialog
          workspaceId={workspaceId}
          customerId={customer.id}
          open={ordering}
          onOpenChange={setOrdering}
          onCreated={({ id }) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/sales/orders/$orderId",
              params: { workspaceId, orderId: id },
            })
          }
        />
      )}
    </>
  );
}

function CustomerProperties({
  workspaceId,
  customer,
}: {
  workspaceId: string;
  customer: CustomerDetail;
}) {
  const { t } = useTranslation();
  const { canReadSalesPrices } = useWorkspacePermission();
  // The price list pages are in Sales; with only Service on, just the name.
  const sales = useWorkspaceApps(workspaceId).isEnabled("sales");
  const none = (
    <span className="text-muted-foreground">{t("customers:page.none")}</span>
  );
  return (
    <PropertyPanel title={t("records:page.properties")}>
      <PropertyRow label={t("customers:fields.type")}>
        {customer.type ?? none}
      </PropertyRow>
      <PropertyRow label={t("customers:fields.owner")}>
        {customer.owner?.name ?? none}
      </PropertyRow>
      <PropertyRow label={t("customers:fields.email")}>
        {customer.email ? (
          <a
            href={`mailto:${customer.email}`}
            className={`min-w-0 break-all ${TEXT_LINK}`}
          >
            {customer.email}
          </a>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("customers:fields.phone")}>
        {customer.phone ? (
          <a
            href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`}
            className={TEXT_LINK}
          >
            {customer.phone}
          </a>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("customers:fields.website")}>
        {customer.website ? (
          <a
            href={customer.website}
            target="_blank"
            rel="noopener noreferrer"
            className={`min-w-0 break-all ${TEXT_LINK}`}
          >
            {customer.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
          </a>
        ) : (
          none
        )}
      </PropertyRow>
      <PropertyRow label={t("customers:fields.currency")}>
        {customer.currency}
      </PropertyRow>
      <PropertyRow label={t("customers:fields.paymentTerms")}>
        {customer.paymentTerms ?? none}
      </PropertyRow>
      {shippingLine(customer) && (
        <PropertyRow label={t("purchasing:shipping.title")}>
          {shippingLine(customer)}
        </PropertyRow>
      )}
      {customer.paymentDays !== null && (
        <PropertyRow label={t("customers:fields.paymentDays")}>
          {t("customers:page.days", { count: customer.paymentDays })}
        </PropertyRow>
      )}
      {canReadSalesPrices() && (
        <PropertyRow label={t("customers:fields.priceList")}>
          {customer.priceList && !sales ? (
            customer.priceList.name
          ) : customer.priceList ? (
            <Link
              to="/dashboard/workspace/$workspaceId/sales/price-lists/$priceListId"
              params={{ workspaceId, priceListId: customer.priceList.id }}
              className={TEXT_LINK}
            >
              {customer.priceList.name}
            </Link>
          ) : (
            <span
              className="text-muted-foreground"
              title={t("customers:page.noOwnListHint")}
            >
              {t("customers:page.noOwnList")}
            </span>
          )}
        </PropertyRow>
      )}
      <PropertyRow label={t("customers:fields.taxId")}>
        {customer.taxId ?? none}
      </PropertyRow>
      {Number(customer.taxPercent) > 0 && (
        <PropertyRow label={t("customers:fields.taxPercent")}>
          {customer.taxPercent}
        </PropertyRow>
      )}
      {customer.externalRef && (
        <PropertyRow label={t("customers:fields.externalRef")}>
          {customer.externalRef}
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}
