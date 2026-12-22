import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  Box,
  Boxes,
  CheckCircle2,
  Coins,
  FileDiff,
  FileDown,
  FilePen,
  GitBranchPlus,
  Hash,
  History,
  LayoutList,
  ListTree,
  type LucideIcon,
  PackageX,
  Paperclip,
  Printer,
  ReceiptText,
  Trash2,
  Workflow,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  ItemConfiguratorView,
  useConfiguratorItemViews,
} from "@/components/configurator/item-engineering-tab";
import { ItemModelView } from "@/components/geometry/item-model-view";
import { useDescribePlanning } from "@/components/inventory/item-planning-dialog";
import { ItemStockView } from "@/components/inventory/item-stock-view";
import { ItemReservedPartsSection } from "@/components/maintenance/item-reserved-parts";
import {
  EmptyState,
  HeaderAction,
  OptionSelect,
  PropertyRow,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { ItemGtinsSection } from "@/components/printing/item-gtins-section";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import { ItemDemandSection } from "@/components/production/item-demand";
import { ItemInstructionsSection } from "@/components/production/item-instructions";
import { ItemOrdersSection } from "@/components/production/item-orders";
import { ItemSuppliersSection } from "@/components/purchasing/item-suppliers-section";
import { LinkedDocumentsSection } from "@/components/quality/documents/documents-in-force";
import { RecordRisks } from "@/components/quality/risks/record-risks";
import { RecordComments } from "@/components/record-page/record-comments";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { ItemSalesSection } from "@/components/sales/item-sales-section";
import { SalesDemandSection } from "@/components/sales/order-demand";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ItemDetail } from "@/fetchers/item/item";
import {
  useCreateRevision,
  useDeleteItem,
  useMoveBomsToRevision,
  useObsoleteItem,
  useReleaseItem,
} from "@/hooks/mutations/item/use-item-mutations";
import { useItem, useItemTasks } from "@/hooks/queries/item/use-items";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { readPreflight } from "@/lib/posting/preflight";
import { modelFilesOf } from "@/lib/record-files/preview";
import { toast } from "@/lib/toast";
import {
  getItemPagePart,
  type ItemPagePart,
  type ItemPagePartProps,
} from "./item-changes-slot";
import { ItemCostSection } from "./item-cost-section";
import { useItemLabels } from "./item-labels";
import { ItemLabelsDialog } from "./item-labels-dialog";
import { useDescribeItemProblem, useItemErrorText } from "./item-problems";
import {
  ItemDescription,
  ItemPropertiesPanel,
  ItemTitle,
} from "./item-properties-panel";
import { ItemQualitySection } from "./item-quality-section";
import { ItemQuoteRequestDialog } from "./item-quote-request-dialog";
import { ItemRenumberDialog } from "./item-renumber-dialog";
import {
  ItemFlag,
  ItemPageSkeleton,
  ItemsConfirmDelete,
  ItemsLoadError,
  RevisionStatusChip,
  useRevisionLabel,
} from "./item-ui";
import { lastItemListFilters } from "./items-list-filters";
import { ReleaseRevisionDialog } from "./release-revision-dialog";
import { SupersessionSection } from "./supersession-section";

export const ITEM_VIEWS = [
  "overview",
  "model",
  "stock",
  "method",
  "structure",
  "revisions",
  "changes",
  "files",
  "history",
  "cost",
  "configure",
  "engineering",
] as const;
export type ItemView = (typeof ITEM_VIEWS)[number];

export function isItemView(value: unknown): value is ItemView {
  return (
    typeof value === "string" &&
    (ITEM_VIEWS as readonly string[]).includes(value)
  );
}

const ITEM_RECORD = "item";

/** A part another slice registers, or a quiet placeholder until it does. */
function Part<P extends ItemPagePart>({
  part,
  props,
  fallback,
}: {
  part: P;
  props: ItemPagePartProps[P];
  fallback?: ReactNode;
}) {
  const Component = getItemPagePart(part);
  if (!Component) return <>{fallback ?? null}</>;
  return <Component {...props} />;
}

/** One item revision: properties, method, revisions, changes, files. */
export default function ItemDetailPage({
  workspaceId,
  itemId,
  view,
}: {
  workspaceId: string;
  itemId: string;
  view?: ItemView;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="items">
      <PageTitle title={t("items:title")} />
      <ItemLoader workspaceId={workspaceId} itemId={itemId} view={view} />
    </AppGate>
  );
}

function ItemLoader({
  workspaceId,
  itemId,
  view,
}: {
  workspaceId: string;
  itemId: string;
  view?: ItemView;
}) {
  const { t } = useTranslation();
  const item = useItem(workspaceId, itemId);
  const notFound = item.error instanceof HttpError && item.error.status === 404;
  const back = (
    <TopBarBack
      label={t("items:item.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/items"
          params={{ workspaceId }}
          search={{ tab: "items", ...lastItemListFilters(workspaceId) }}
        />
      }
    />
  );

  if (item.data) {
    return (
      <ItemView
        workspaceId={workspaceId}
        item={item.data}
        back={back}
        view={view}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("items:title")} back={back} />
      <Layout.Content>
        {item.isPending ? (
          <ItemPageSkeleton />
        ) : notFound ? (
          <EmptyState
            icon={<PackageX aria-hidden />}
            title={t("items:item.notFoundTitle")}
            description={t("items:item.notFoundDescription")}
          />
        ) : (
          <ItemsLoadError onRetry={() => void item.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function ItemView({
  workspaceId,
  item,
  back,
  view,
}: {
  workspaceId: string;
  item: ItemDetail;
  back: ReactNode;
  view?: ItemView;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useItemLabels();
  const revLabel = useRevisionLabel();
  const describe = useDescribeItemProblem();
  const describePlanning = useDescribePlanning();
  const {
    canUpdateItems,
    canCreateItems,
    canDeleteItems,
    canReleaseItemMethods,
    canReadItemMethods,
    canReadChangeRequests,
    canReadCosts,
    canReadStock,
    canCreateChangeRequests,
    canCreateRfqs,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const canEdit = !isCheckingPermissions && canUpdateItems();
  const allowed = new Set(item.allowedActions);
  const mayRevise =
    !isCheckingPermissions && canCreateItems() && allowed.has("new_revision");
  const mayRelease =
    !isCheckingPermissions && canReleaseItemMethods() && allowed.has("release");
  const mayObsolete =
    !isCheckingPermissions &&
    canReleaseItemMethods() &&
    allowed.has("obsolete");
  const mayMoveBoms = !isCheckingPermissions && canReleaseItemMethods();
  const mayDelete =
    !isCheckingPermissions && canDeleteItems() && allowed.has("delete");
  const mayRaiseChange =
    !isCheckingPermissions &&
    canCreateChangeRequests() &&
    getItemPagePart("newChange") !== null;
  const mayAskQuote =
    !isCheckingPermissions && isEnabled("purchasing") && canCreateRfqs();
  const [raisingChange, setRaisingChange] = useState(false);
  const [askingQuote, setAskingQuote] = useState(false);
  const [renumbering, setRenumbering] = useState(false);

  const revise = useCreateRevision(workspaceId, item.id);
  const release = useReleaseItem(workspaceId, item.id);
  const [releaseAsk, setReleaseAsk] = useState(false);
  const obsolete = useObsoleteItem(workspaceId, item.id);
  const remove = useDeleteItem(workspaceId);
  const moveBoms = useMoveBomsToRevision(workspaceId, item.id);
  const preflight = usePreflight<unknown>();
  const errorText = useItemErrorText();
  const [deleting, setDeleting] = useState(false);
  const [printing, setPrinting] = useState(false);
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "item",
    recordId: item.id,
    fileName: item.number,
  });
  const pdfRef = { workspaceId, recordType: ITEM_RECORD, recordId: item.id };
  const sheetPdf = useRecordPdfDownload({ ...pdfRef, document: "sheet" });
  const bomPdf = useRecordPdfDownload({ ...pdfRef, document: "bom" });

  const code = item.revision
    ? `${item.number} · ${revLabel(item.revision)}`
    : item.number;

  // What customers and open maintenance orders still need of the item.
  const salesDemand = (
    <>
      <SalesDemandSection
        workspaceId={workspaceId}
        itemId={item.id}
        unitCode={item.unit.code}
      />
      <ItemReservedPartsSection
        workspaceId={workspaceId}
        itemId={item.id}
        unitCode={item.unit.code}
      />
    </>
  );

  const configuratorViews = useConfiguratorItemViews(item);
  const files = useRecordFiles(pdfRef);
  const hasModel = modelFilesOf(files.data?.files).length > 0;
  // The tabs this person may open; Cost only with cost:read.
  const views: { value: ItemView; label: string; icon: LucideIcon }[] = [
    { value: "overview", label: t("items:views.overview"), icon: LayoutList },
    // A link to the tab opens it before the files are in.
    ...(hasModel || (view === "model" && files.isPending)
      ? [{ value: "model" as const, label: t("items:views.model"), icon: Box }]
      : []),
    ...(isEnabled("inventory") && canReadStock() && item.tracking !== "none"
      ? [
          {
            value: "stock" as const,
            label: t("items:views.stock"),
            icon: Boxes,
          },
        ]
      : []),
    ...(canReadItemMethods()
      ? [
          {
            value: "method" as const,
            label: t("items:views.method"),
            icon: Workflow,
          },
          {
            value: "structure" as const,
            label: t("items:views.structure"),
            icon: ListTree,
          },
        ]
      : []),
    {
      value: "revisions",
      label: t("items:views.revisions"),
      icon: GitBranchPlus,
    },
    ...(canReadChangeRequests()
      ? [
          {
            value: "changes" as const,
            label: t("items:views.changes"),
            icon: FileDiff,
          },
        ]
      : []),
    { value: "files", label: t("items:views.files"), icon: Paperclip },
    { value: "history", label: t("items:views.history"), icon: History },
    ...configuratorViews,
    ...(canReadCosts() && getItemPagePart("cost")
      ? [{ value: "cost" as const, label: t("items:views.cost"), icon: Coins }]
      : []),
  ];
  const current =
    view && views.some((entry) => entry.value === view) ? view : "overview";
  const select = (next: ItemView) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/items/item/$itemId",
      params: { workspaceId, itemId: item.id },
      search: { view: next === "overview" ? undefined : next },
      replace: true,
    });
  const openItem = (itemId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/items/item/$itemId",
      params: { workspaceId, itemId },
    });

  const failed = (caught: unknown) => toast.error(errorText(caught));
  // A refusal or a success after confirming a warning arrives here too, so
  // both are told from the mutation, not from the first answer.
  const told = {
    onError: (caught: unknown) => {
      if (!readPreflight(caught)) failed(caught);
    },
  };
  const releaseNow = (useInBoms: boolean) => {
    setReleaseAsk(false);
    void preflight
      .run((acknowledgedWarnings) =>
        release.mutateAsync(
          { acknowledgedWarnings, useInBoms },
          {
            ...told,
            onSuccess: () =>
              toast.success(t("items:revisions.released", { code })),
          },
        ),
      )
      .catch(() => undefined);
  };
  // Only when BOMs use an older revision is there something to ask.
  const runRelease = () =>
    item.outdatedBomLines > 0 ? setReleaseAsk(true) : releaseNow(false);
  const runRevise = () =>
    revise.mutate(undefined, {
      onSuccess: ({ item: created }) => {
        toast.success(
          t("items:revisions.created", {
            revision: revLabel(created.revision),
          }),
        );
        openItem(created.id);
      },
      onError: failed,
    });
  const runObsolete = () =>
    void preflight
      .run((acknowledgedWarnings) =>
        obsolete.mutateAsync(acknowledgedWarnings, {
          ...told,
          onSuccess: () =>
            toast.success(t("items:revisions.obsoleted", { code })),
        }),
      )
      .catch(() => undefined);
  const runMoveBoms = () =>
    void preflight
      .run((acknowledgedWarnings) =>
        moveBoms.mutateAsync(acknowledgedWarnings, {
          ...told,
          onSuccess: ({ updatedLines }) =>
            toast.success(t("items:boms.moved", { count: updatedLines })),
        }),
      )
      .catch(() => undefined);

  const more: RecordPageAction[] = [
    // The primary button already offers one of these two.
    ...(mayRevise && mayRelease && item.revisionStatus === "draft"
      ? [
          {
            id: "revise",
            label: t("items:revisions.new"),
            icon: GitBranchPlus,
            onSelect: runRevise,
            disabled: revise.isPending,
          },
        ]
      : []),
    ...(mayRelease && item.revisionStatus !== "draft"
      ? [
          {
            id: "release",
            label: t("items:revisions.release"),
            icon: CheckCircle2,
            onSelect: runRelease,
            disabled: release.isPending,
          },
        ]
      : []),
    ...(mayObsolete
      ? [
          {
            id: "obsolete",
            label: t("items:revisions.obsolete"),
            icon: Archive,
            onSelect: runObsolete,
            disabled: obsolete.isPending,
          },
        ]
      : []),
    ...(mayRaiseChange
      ? [
          {
            id: "change-request",
            label: t("items:actions.createChange"),
            icon: FilePen,
            onSelect: () => setRaisingChange(true),
          },
        ]
      : []),
    ...(mayAskQuote
      ? [
          {
            id: "quote-request",
            label: t("items:actions.requestQuote"),
            icon: ReceiptText,
            onSelect: () => setAskingQuote(true),
          },
        ]
      : []),
    ...(canEdit
      ? [
          {
            id: "renumber",
            label: t("items:renumber.action"),
            icon: Hash,
            onSelect: () => setRenumbering(true),
          },
        ]
      : []),
    // One way to print: the workspace's own labels once it has any.
    labelPrinting.action ?? {
      id: "labels",
      label: t("items:labels.open"),
      icon: Printer,
      onSelect: () => setPrinting(true),
    },
    {
      id: "pdf-sheet",
      label: sheetPdf.label,
      icon: FileDown,
      onSelect: () => void sheetPdf.download(),
      disabled: sheetPdf.busy,
    },
    ...(canReadItemMethods()
      ? [
          {
            id: "pdf-bom",
            label: bomPdf.label,
            icon: FileDown,
            onSelect: () => void bomPdf.download(),
            disabled: bomPdf.busy,
          },
        ]
      : []),
    ...(mayDelete
      ? [
          {
            id: "delete",
            label: t("items:actions.delete"),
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
        title={item.name}
        heading={
          canEdit ? (
            <ItemTitle key={item.id} workspaceId={workspaceId} item={item} />
          ) : undefined
        }
        number={item.number}
        documentTitle={`${code} · ${item.name}`}
        place={t("items:title")}
        back={back}
        revision={
          <RevisionSwitcher
            item={item}
            onSelect={(revisionId) => {
              if (revisionId !== item.id) openItem(revisionId);
            }}
          />
        }
        status={
          <>
            <RevisionStatusChip status={item.revisionStatus} />
            {!item.isCurrentRevision && (
              <ItemFlag>{t("items:flags.notCurrent")}</ItemFlag>
            )}
            {!item.active && <ItemFlag>{t("items:flags.inactive")}</ItemFlag>}
            {item.superseded && (
              <ItemFlag>{t("items:flags.superseded")}</ItemFlag>
            )}
            {item.fromChange && (
              <ItemFlag>{t("items:flags.fromChange")}</ItemFlag>
            )}
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={ITEM_RECORD}
              recordId={item.id}
              name={`${item.number} ${item.name}`}
              path={`items/item/${item.id}`}
            />
            {/* What comes next for this revision; the rest is in the menu. */}
            {mayRelease && item.revisionStatus === "draft" ? (
              <RecordPrimaryAction
                icon={CheckCircle2}
                label={t("items:revisions.release")}
                onClick={runRelease}
                loading={release.isPending}
              />
            ) : (
              mayRevise && (
                <RecordPrimaryAction
                  icon={GitBranchPlus}
                  label={t("items:revisions.new")}
                  onClick={runRevise}
                  loading={revise.isPending}
                  variant="outline"
                />
              )
            )}
          </>
        }
        moreActions={more}
        banner={
          <>
            {/* Open change requests on this item; the Changes tab shows the
                same line above its list. Renders nothing while there are none. */}
            {current !== "changes" && (
              <div className="overflow-hidden rounded-lg border empty:hidden">
                <Part
                  part="changeBanner"
                  props={{ workspaceId, itemId: item.id }}
                />
              </div>
            )}
            {item.outdatedBomLines > 0 &&
              item.revisionStatus === "released" &&
              mayMoveBoms && (
                <Alert variant="info">
                  <AlertDescription>
                    {t("items:boms.outdated", { count: item.outdatedBomLines })}
                  </AlertDescription>
                  <AlertAction>
                    <Button
                      size="xs"
                      variant="outline"
                      loading={moveBoms.isPending}
                      onClick={runMoveBoms}
                    >
                      {t("items:boms.move")}
                    </Button>
                  </AlertAction>
                </Alert>
              )}
          </>
        }
        tabs={views}
        tab={current}
        onTabChange={(next) => {
          if (isItemView(next)) select(next);
        }}
        properties={
          <ItemPropertiesPanel
            // A half-typed value never carries over to another item.
            key={item.id}
            workspaceId={workspaceId}
            item={item}
            canEdit={canEdit}
          />
        }
      >
        {current === "overview" && (
          <div className="flex min-w-0 flex-col gap-8">
            <Part
              // Another item's upload or chosen model never carries over.
              key={`model-${item.id}`}
              part="model"
              props={{
                workspaceId,
                recordType: ITEM_RECORD,
                recordId: item.id,
                canEdit,
              }}
            />
            {canReadItemMethods() && (
              <Part
                part="methodSummary"
                props={{
                  workspaceId,
                  itemId: item.id,
                  supply: item.supply,
                  onOpenMethod: () => select("method"),
                }}
              />
            )}
            <Part
              part="planning"
              props={{ workspaceId, itemId: item.id, supply: item.supply }}
            />
            <ItemDescription
              key={item.id}
              workspaceId={workspaceId}
              item={item}
              canEdit={canEdit}
            />
            <Part
              part="files"
              props={{
                workspaceId,
                recordType: ITEM_RECORD,
                recordId: item.id,
                canEdit,
                compact: true,
              }}
            />
            <ItemSuppliersSection workspaceId={workspaceId} item={item} />
            <ItemSalesSection workspaceId={workspaceId} item={item} />
            <ItemOrdersSection workspaceId={workspaceId} item={item} />
            <ItemDemandSection
              workspaceId={workspaceId}
              itemId={item.id}
              unitCode={item.unit.code}
            />
            {/* On the Stock tab, where there is one. */}
            {!views.some((entry) => entry.value === "stock") && salesDemand}
            <ItemInstructionsSection
              workspaceId={workspaceId}
              itemId={item.id}
            />
            <LinkedDocumentsSection
              workspaceId={workspaceId}
              query={{ itemId: item.id }}
            />
            <ItemQualitySection workspaceId={workspaceId} itemId={item.id} />
            <RecordRisks
              workspaceId={workspaceId}
              record={{ type: "item", id: item.id }}
            />
            <ItemTasksSection workspaceId={workspaceId} item={item} />
            <ItemGtinsSection
              workspaceId={workspaceId}
              itemId={item.id}
              canEdit={canEdit}
            />
            <Part
              part="fields"
              props={{
                workspaceId,
                recordType: ITEM_RECORD,
                recordId: item.id,
                canEdit,
              }}
            />
            {Object.keys(item.properties).length > 0 && (
              <RecordSection
                id={`item-properties-${item.id}`}
                title={t("items:item.extraProperties")}
              >
                <dl className="rounded-md border bg-card px-3 py-1.5">
                  {Object.entries(item.properties).map(([key, value]) => (
                    <PropertyRow key={key} label={key}>
                      {value}
                    </PropertyRow>
                  ))}
                </dl>
              </RecordSection>
            )}
            <SupersessionSection
              workspaceId={workspaceId}
              item={item}
              canEdit={canEdit}
            />
            <Part
              part="tags"
              props={{
                workspaceId,
                recordType: ITEM_RECORD,
                recordId: item.id,
                canEdit,
              }}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={ITEM_RECORD}
              recordId={item.id}
            />
          </div>
        )}

        {current === "model" && (
          <ItemModelView
            key={item.id}
            workspaceId={workspaceId}
            item={item}
            canEdit={canEdit}
            onOpenMethod={() => select("method")}
          />
        )}

        {current === "stock" && (
          <div className="flex min-w-0 flex-col gap-8">
            <ItemStockView workspaceId={workspaceId} itemId={item.id} />
            {salesDemand}
          </div>
        )}

        {current === "method" && (
          <Part
            part="method"
            props={{ workspaceId, itemId: item.id }}
            fallback={
              <SectionEmpty>{t("items:item.partPending")}</SectionEmpty>
            }
          />
        )}

        {current === "structure" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordSection
              id={`item-how-made-${item.id}`}
              title={t("items:item.howMade")}
            >
              <Part
                part="bomTree"
                props={{ workspaceId, itemId: item.id, onOpenItem: openItem }}
              />
            </RecordSection>
            <RecordSection
              id={`item-where-used-${item.id}`}
              title={t("items:item.whereUsed")}
            >
              <Part
                part="whereUsed"
                props={{ workspaceId, itemId: item.id, onOpenItem: openItem }}
              />
            </RecordSection>
          </div>
        )}

        {current === "revisions" && (
          <RevisionsSection
            workspaceId={workspaceId}
            item={item}
            actions={{
              revise: mayRevise ? runRevise : undefined,
              release: mayRelease ? runRelease : undefined,
              obsolete: mayObsolete ? runObsolete : undefined,
            }}
            pending={
              revise.isPending || release.isPending || obsolete.isPending
            }
          />
        )}

        {current === "changes" && (
          <Part
            part="itemChanges"
            props={{ workspaceId, itemId: item.id }}
            fallback={
              <SectionEmpty>{t("items:changes.emptyDescription")}</SectionEmpty>
            }
          />
        )}

        {current === "files" && (
          <Part
            part="files"
            props={{
              workspaceId,
              recordType: ITEM_RECORD,
              recordId: item.id,
              canEdit,
            }}
            fallback={
              <SectionEmpty>{t("items:item.partPending")}</SectionEmpty>
            }
          />
        )}

        {current === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={ITEM_RECORD}
            recordId={item.id}
            describeAction={(action, changes) => {
              switch (action) {
                case "revision_created":
                  return t("items:history.revisionCreated");
                case "revision_added":
                  return t("items:history.revisionAdded");
                case "boms_updated":
                  return t("items:history.bomsUpdated");
                case "bom_component_revised":
                  return t("items:history.bomComponentRevised");
                case "method_created":
                  return t("items:history.methodCreated");
                case "method_activated":
                  return t("items:history.methodActivated");
                case "method_deleted":
                  return t("items:history.methodDeleted");
                case "stock_settings_changed":
                  return describePlanning(changes);
                case "lot_settings_changed":
                  return t("lots:item.historyChanged");
                case "supersession_set":
                  return t("items:history.supersessionSet");
                case "supersession_cleared":
                  return t("items:history.supersessionCleared");
                case "renumbered":
                  return t("items:history.renumbered", {
                    from: String(
                      (changes.number as { from?: unknown } | undefined)
                        ?.from ?? "",
                    ),
                    to: String(
                      (changes.number as { to?: unknown } | undefined)?.to ??
                        "",
                    ),
                  });
                case "cost_updated":
                  return t("itemCost:history.updated");
                case "cost_locked":
                  return t("itemCost:history.locked");
                case "cost_unlocked":
                  return t("itemCost:history.unlocked");
                case "cost_cleared":
                  return t("itemCost:history.cleared");
                default:
                  return null;
              }
            }}
            describeField={(field) => {
              switch (field) {
                case "status":
                case "revisionStatus":
                  return t("items:fields.status");
                case "name":
                  return t("items:fields.name");
                case "description":
                  return t("items:fields.description");
                case "unitId":
                case "unit":
                  return t("items:fields.unit");
                case "supply":
                  return t("items:fields.supply");
                case "tracking":
                  return t("items:fields.tracking");
                case "categoryId":
                case "category":
                  return t("items:fields.category");
                case "active":
                  return t("items:fields.active");
                case "externalRef":
                  return t("items:fields.externalRef");
                case "externalUrl":
                  return t("items:fields.externalUrl");
                case "weightKg":
                  return t("items:fields.weightKg");
                case "thumbnailFileId":
                  return t("items:fields.picture");
                default:
                  return null;
              }
            }}
            describeValue={(field, value) => {
              if (
                (field === "status" || field === "revisionStatus") &&
                value in labels.status
              ) {
                return labels.status[value as keyof typeof labels.status];
              }
              if (field === "supply" && value in labels.supply) {
                return labels.supply[value as keyof typeof labels.supply];
              }
              if (field === "tracking" && value in labels.tracking) {
                return labels.tracking[value as keyof typeof labels.tracking];
              }
              return null;
            }}
            describeWarning={(code) => {
              const text = describe({
                code,
                severity: "warn",
                message: code,
              });
              return text ?? null;
            }}
          />
        )}

        {current === "cost" && (
          <div className="flex flex-col gap-8">
            <ItemCostSection workspaceId={workspaceId} itemId={item.id} />
            <Part part="cost" props={{ workspaceId, itemId: item.id }} />
          </div>
        )}
        {(current === "configure" || current === "engineering") && (
          <ItemConfiguratorView
            view={current}
            workspaceId={workspaceId}
            item={item}
          />
        )}
      </RecordPageShell>

      <ItemLabelsDialog
        workspaceId={workspaceId}
        items={[item]}
        open={printing}
        onOpenChange={setPrinting}
      />
      {labelPrinting.dialog}
      {mayRaiseChange && (
        <Part
          part="newChange"
          props={{
            workspaceId,
            item: {
              id: item.id,
              label: `${code} ${item.name}`,
              supply: item.supply,
            },
            open: raisingChange,
            onOpenChange: setRaisingChange,
          }}
        />
      )}
      {canEdit && (
        <ItemRenumberDialog
          workspaceId={workspaceId}
          item={item}
          open={renumbering}
          onOpenChange={setRenumbering}
        />
      )}
      {mayAskQuote && (
        <ItemQuoteRequestDialog
          workspaceId={workspaceId}
          item={item}
          open={askingQuote}
          onOpenChange={setAskingQuote}
        />
      )}
      <ItemsConfirmDelete
        name={code}
        description={t("items:item.deleteDescription")}
        open={deleting}
        onOpenChange={setDeleting}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(item.id, {
            onSuccess: () => {
              toast.success(t("items:item.deleted", { code }));
              setDeleting(false);
              void navigate({
                to: "/dashboard/workspace/$workspaceId/items",
                params: { workspaceId },
                search: { tab: "items" },
              });
            },
            onError: (caught) => {
              setDeleting(false);
              failed(caught);
            },
          })
        }
      />
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
      <ReleaseRevisionDialog
        code={code}
        lines={item.outdatedBomLines}
        open={releaseAsk}
        onOpenChange={setReleaseAsk}
        onRelease={releaseNow}
        pending={release.isPending}
      />
    </>
  );
}

/** The tasks this item is linked to (as material, output or reference). */
function ItemTasksSection({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: ItemDetail;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const tasks = useItemTasks(workspaceId, item.id);
  const rows = tasks.data?.tasks ?? [];
  return (
    <RecordSection
      id={`item-tasks-${item.id}`}
      title={t("items:item.tasks", { count: item.taskCount })}
    >
      {tasks.isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : tasks.isError ? (
        <ItemsLoadError onRetry={() => void tasks.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("items:item.noTasks")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((row) => (
            <li key={row.task.id}>
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: row.project.id,
                  taskId: row.task.id,
                }}
                className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-sm hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="shrink-0 font-mono text-muted-foreground text-xs">
                  {row.task.key}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {row.task.title}
                </span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  {labels.role[row.role]}
                  {row.quantity ? ` · ${row.quantity}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

/** Every revision of the item, newest first, with the revision actions. */
function RevisionsSection({
  workspaceId,
  item,
  actions,
  pending,
}: {
  workspaceId: string;
  item: ItemDetail;
  actions: {
    revise?: () => void;
    release?: () => void;
    obsolete?: () => void;
  };
  pending: boolean;
}) {
  const { t, i18n } = useTranslation();
  const revLabel = useRevisionLabel();
  return (
    <RecordSection
      id={`item-revisions-${item.id}`}
      title={t("items:views.revisions")}
      actions={
        <>
          {actions.release && (
            <HeaderAction
              icon={CheckCircle2}
              label={t("items:revisions.release")}
              onClick={actions.release}
              loading={pending}
            />
          )}
          {actions.revise && (
            <HeaderAction
              icon={GitBranchPlus}
              label={t("items:revisions.new")}
              variant="outline"
              onClick={actions.revise}
            />
          )}
          {actions.obsolete && (
            <HeaderAction
              icon={Archive}
              label={t("items:revisions.obsolete")}
              variant="outline"
              onClick={actions.obsolete}
            />
          )}
        </>
      }
    >
      <p className="text-muted-foreground text-xs">
        {t("items:revisions.hint")}
      </p>
      <SectionList>
        {item.revisions.map((revision) => (
          <li key={revision.id}>
            <Link
              to="/dashboard/workspace/$workspaceId/items/item/$itemId"
              params={{ workspaceId, itemId: revision.id }}
              search={{ view: "revisions" }}
              aria-current={revision.id === item.id ? "page" : undefined}
              className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-accent/40"
            >
              <span className="w-24 shrink-0 font-medium">
                {revLabel(revision.revision)}
              </span>
              <RevisionStatusChip status={revision.revisionStatus} />
              {revision.isCurrentRevision && (
                <ItemFlag>{t("items:flags.current")}</ItemFlag>
              )}
              {revision.fromChange && (
                <ItemFlag>{t("items:flags.fromChange")}</ItemFlag>
              )}
              <span className="ms-auto text-muted-foreground text-xs tabular-nums">
                {revision.releasedAt
                  ? t("items:revisions.releasedOn", {
                      date: formatDateMedium(
                        revision.releasedAt,
                        i18n.language,
                      ),
                    })
                  : t("items:revisions.createdOn", {
                      date: formatDateMedium(revision.createdAt, i18n.language),
                    })}
              </span>
            </Link>
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}

/** The revision beside the number; a switcher once the item has several. */
function RevisionSwitcher({
  item,
  onSelect,
}: {
  item: ItemDetail;
  onSelect: (revisionId: string) => void;
}) {
  const { t } = useTranslation();
  const revLabel = useRevisionLabel();
  if (item.revisions.length < 2) {
    return (
      <span className="text-muted-foreground text-xs">
        {revLabel(item.revision)}
      </span>
    );
  }
  return (
    <OptionSelect
      size="sm"
      label={t("items:item.revisionPicker")}
      className="h-6 min-w-24"
      value={item.id}
      onChange={(next) => {
        if (next) onSelect(next);
      }}
      options={item.revisions.map((revision) => ({
        value: revision.id,
        label: revLabel(revision.revision),
      }))}
    />
  );
}
