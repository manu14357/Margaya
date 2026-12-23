import { useNavigate } from "@tanstack/react-router";
import {
  Download,
  Hand,
  History,
  LockKeyhole,
  Megaphone,
  Paperclip,
  Pencil,
  RefreshCw,
  RotateCcw,
  SearchX,
  Truck,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { RecordComments } from "@/components/record-page/record-comments";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import {
  exportRecall,
  type Recall,
  type RecallLot,
} from "@/fetchers/lots/recalls";
import { useRecallMutations } from "@/hooks/mutations/lots/use-lot-mutations";
import { useRecall } from "@/hooks/queries/lots/use-lots";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { placeText } from "./lot-dialogs";
import { useRecallHistory } from "./lot-history";
import {
  allows,
  lotsLink,
  RECALL_RECORD,
  RecallStatusBadge,
  useLotError,
} from "./lot-ui";
import { RecallReach } from "./open-recall-dialog";
import { RecallCloseDialog, RecallEditDialog } from "./recall-dialogs";
import {
  TraceDocuments,
  TracedLotRow,
  TraceStopped,
  WorkOrderLink,
} from "./trace";

const VIEWS = ["recall", "received", "files", "history"] as const;
type View = (typeof VIEWS)[number];

type RecallPageProps = {
  workspaceId: string;
  recallId: string;
  search: ModuleSearch;
};

/** One recall: the lots it covers, what is left of them, who got them. */
export function RecallPage({ workspaceId, recallId, search }: RecallPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="lots">
      <PageTitle title={t("lots:title")} />
      <RecallLoader
        workspaceId={workspaceId}
        recallId={recallId}
        search={search}
      />
    </AppGate>
  );
}

function RecallLoader({ workspaceId, recallId, search }: RecallPageProps) {
  const { t } = useTranslation();
  const recall = useRecall(workspaceId, recallId);
  const missing =
    recall.error instanceof HttpError &&
    (recall.error.status === 404 || recall.error.status === 403);
  const back = (
    <TopBarBack
      label={t("lots:recalls.page.back")}
      link={lotsLink(workspaceId, "recalls")}
    />
  );
  if (recall.data && !missing) {
    return (
      <RecallView
        key={recall.data.id}
        workspaceId={workspaceId}
        recall={recall.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("lots:title")} back={back} />
      <Layout.Content>
        {recall.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("lots:recalls.page.notFoundTitle")}
            description={t("lots:recalls.page.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void recall.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function RecallView({
  workspaceId,
  recall,
  back,
  search,
}: {
  workspaceId: string;
  recall: Recall;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const explain = useLotError();
  const history = useRecallHistory();
  const { canReadStock, canRecallLots } = useWorkspacePermission();
  const mutations = useRecallMutations(workspaceId, recall.id);
  const [step, setStep] = useState<"edit" | "close" | null>(null);
  const [downloading, setDownloading] = useState(false);
  const stock = canReadStock();
  const shown = VIEWS.filter((value) => value !== "received" || stock);
  const view: View = shown.find((value) => value === search.view) ?? "recall";
  const failed = (caught: unknown) => toast.error(explain(caught));

  const download = async () => {
    setDownloading(true);
    try {
      const { blob, truncated } = await exportRecall({
        workspaceId,
        recallId: recall.id,
      });
      saveFile(blob, `${recall.number}.csv`);
      if (truncated) toast.warning(t("records:export.truncated"));
    } catch {
      toast.error(t("records:export.error"));
    } finally {
      setDownloading(false);
    }
  };
  const lookAgain = () =>
    mutations.lookAgain.mutate(undefined, {
      onSuccess: ({ lots }) =>
        toast.success(
          lots > 0
            ? t("lots:recalls.toast.added", { count: lots })
            : t("lots:recalls.toast.nothingNew"),
        ),
      onError: failed,
    });
  const holdAll = () =>
    mutations.hold.mutate(undefined, {
      onSuccess: ({ lots }) =>
        toast.success(t("lots:recalls.toast.held", { count: lots })),
      onError: failed,
    });
  const reopen = () =>
    mutations.reopen.mutate(undefined, {
      onSuccess: () =>
        toast.success(
          t("lots:recalls.toast.reopened", { number: recall.number }),
        ),
      onError: failed,
    });

  const open = recall.status === "open";
  const canWork = allows(recall, "look_again");
  const actions: (RecordPageAction | false)[] = [
    allows(recall, "edit") && {
      id: "edit",
      label: t("lots:recalls.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    canWork && {
      id: "look-again",
      label: t("lots:recalls.actions.lookAgain"),
      icon: RefreshCw,
      disabled: mutations.lookAgain.isPending,
      onSelect: lookAgain,
    },
    canWork &&
      recall.held < recall.totals.lots && {
        id: "hold",
        label: t("lots:recalls.actions.holdAll"),
        icon: Hand,
        disabled: mutations.hold.isPending,
        onSelect: holdAll,
      },
    {
      id: "csv",
      label: t("lots:recalls.actions.csv"),
      icon: Download,
      disabled: downloading,
      onSelect: () => void download(),
    },
  ];

  return (
    <>
      <RecordPageShell
        title={recall.title}
        number={recall.number}
        place={t("lots:title")}
        back={back}
        status={<RecallStatusBadge status={recall.status} />}
        meta={
          <span>
            {t("lots:recalls.page.openedBy", {
              name: recall.createdBy ?? t("lots:recalls.page.someone"),
              date: formatDateMedium(recall.createdAt, i18n.language),
            })}
          </span>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={RECALL_RECORD}
              recordId={recall.id}
              name={`${recall.number} ${recall.title}`}
              path={`lots/recalls/${recall.id}`}
            />
            {allows(recall, "close") && (
              <RecordPrimaryAction
                icon={LockKeyhole}
                label={t("lots:recalls.actions.close")}
                onClick={() => setStep("close")}
              />
            )}
            {allows(recall, "reopen") && (
              <RecordPrimaryAction
                icon={RotateCcw}
                label={t("lots:recalls.actions.reopen")}
                variant="outline"
                disabled={mutations.reopen.isPending}
                onClick={reopen}
              />
            )}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={
          open && recall.newLots > 0 ? (
            <Alert variant="warning">
              <Megaphone aria-hidden />
              <AlertDescription>
                {t("lots:recalls.page.newLots", { count: recall.newLots })}
              </AlertDescription>
              {canWork && (
                <AlertAction>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={mutations.lookAgain.isPending}
                    onClick={lookAgain}
                  >
                    {t("lots:recalls.actions.addNew")}
                  </Button>
                </AlertAction>
              )}
            </Alert>
          ) : undefined
        }
        tabs={[
          {
            value: "recall",
            label: t("lots:recalls.views.recall"),
            icon: Megaphone,
          },
          ...(stock
            ? [
                {
                  value: "received",
                  label: t("lots:recalls.views.received"),
                  icon: Truck,
                },
              ]
            : []),
          {
            value: "files",
            label: t("lots:page.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("lots:page.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/lots/recalls/$recallId",
            params: { workspaceId, recallId: recall.id },
            search: next === "recall" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<RecallProperties recall={recall} />}
      >
        {view === "recall" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordSection
              id="recall-reason"
              title={t("lots:recalls.fields.reason")}
            >
              <p className="whitespace-pre-line break-words text-sm">
                {recall.reason}
              </p>
            </RecordSection>
            <RecallLots workspaceId={workspaceId} recall={recall} />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={RECALL_RECORD}
              recordId={recall.id}
              canEdit={canRecallLots()}
              defaultTaskTitle={`${recall.number} ${recall.title}`}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={RECALL_RECORD}
              recordId={recall.id}
            />
          </div>
        )}
        {view === "received" && (
          <RecallReceivers workspaceId={workspaceId} recall={recall} />
        )}
        {view === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={RECALL_RECORD}
            recordId={recall.id}
            canEdit={canRecallLots()}
          />
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={RECALL_RECORD}
            recordId={recall.id}
            {...history}
          />
        )}
      </RecordPageShell>
      <RecallEditDialog
        recall={recall}
        update={mutations.update}
        open={step === "edit"}
        onOpenChange={(next) => setStep(next ? "edit" : null)}
      />
      <RecallCloseDialog
        recall={recall}
        close={mutations.close}
        open={step === "close"}
        onOpenChange={(next) => setStep(next ? "close" : null)}
      />
    </>
  );
}

function RecallProperties({ recall }: { recall: Recall }) {
  const { t, i18n } = useTranslation();
  const { lots, inStock, shipped } = recall.totals;
  return (
    <PropertyPanel title={t("lots:page.details")}>
      <PropertyRow label={t("lots:recalls.fields.lots")}>{lots}</PropertyRow>
      <PropertyRow label={t("lots:recalls.fields.held")}>
        {recall.held}
      </PropertyRow>
      {inStock !== null && (
        <PropertyRow label={t("lots:recalls.fields.inStock")}>
          {inStock}
        </PropertyRow>
      )}
      {shipped !== null && (
        <PropertyRow label={t("lots:recalls.fields.shipped")}>
          {shipped}
        </PropertyRow>
      )}
      {recall.closedAt && (
        <PropertyRow label={t("lots:recalls.fields.closed")}>
          <span className="min-w-0">
            {formatDateMedium(recall.closedAt, i18n.language)}
            {recall.closedBy && (
              <span className="block break-words text-muted-foreground text-xs">
                {recall.closedBy}
              </span>
            )}
          </span>
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}

/** The suspect lots, what was made from them, and where the rest is. */
function RecallLots({
  workspaceId,
  recall,
}: {
  workspaceId: string;
  recall: Recall;
}) {
  const { t } = useTranslation();
  const suspects = recall.lots.filter((lot) => lot.root);
  const made = recall.lots.filter((lot) => !lot.root);
  const places = new Map<string, string[]>();
  for (const row of recall.stock ?? []) {
    places.set(row.lotId, [...(places.get(row.lotId) ?? []), placeText(row)]);
  }
  const list = (lots: readonly RecallLot[]) => (
    <SectionList>
      {lots.map((lot) => (
        <TracedLotRow
          key={lot.id}
          workspaceId={workspaceId}
          lot={lot}
          via={places.get(lot.id)}
        />
      ))}
    </SectionList>
  );
  return (
    <>
      <RecordSection
        id="recall-suspects"
        title={t("lots:recalls.page.suspects")}
      >
        <TraceStopped stopped={recall.stopped} />
        {list(suspects)}
      </RecordSection>
      <RecordSection id="recall-made" title={t("lots:recalls.page.made")}>
        {made.length > 0 ? (
          list(made)
        ) : (
          <SectionEmpty>{t("lots:recalls.page.madeNone")}</SectionEmpty>
        )}
      </RecordSection>
      {recall.orders.length > 0 && (
        <RecordSection id="recall-orders" title={t("lots:recalls.page.orders")}>
          <SectionList>
            {recall.orders.map((order) => (
              <li key={order.id} className="px-3 py-2.5 text-sm">
                <WorkOrderLink workspaceId={workspaceId} order={order} />
                {order.item && (
                  <span className="text-muted-foreground">
                    {" "}
                    {order.item.name}
                    {!order.item.tracked &&
                      ` · ${t("lots:recalls.page.notTracked")}`}
                  </span>
                )}
              </li>
            ))}
          </SectionList>
        </RecordSection>
      )}
    </>
  );
}

/** Who got lots of the recall, then every shipment. */
function RecallReceivers({
  workspaceId,
  recall,
}: {
  workspaceId: string;
  recall: Recall;
}) {
  const { t } = useTranslation();
  const documents = recall.documents ?? [];
  const partners = recall.partners ?? [];
  if (documents.length === 0) {
    return <SectionEmpty>{t("lots:recalls.page.nobody")}</SectionEmpty>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <RecallReach totals={recall.totals} partners={null} />
      {partners.length > 0 && (
        <RecordSection
          id="recall-partners"
          title={t("lots:recalls.page.partners")}
        >
          <SectionList>
            {partners.map((partner) => (
              <li
                key={partner.name}
                className="flex min-w-0 items-center justify-between gap-3 px-3 py-2.5 text-sm"
              >
                <span className="min-w-0 break-words font-medium">
                  {partner.name}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {t("lots:recalls.reach.lots", { count: partner.lots })}
                </span>
              </li>
            ))}
          </SectionList>
        </RecordSection>
      )}
      <TraceDocuments
        workspaceId={workspaceId}
        title={t("lots:trace.shipments")}
        documents={documents}
        cut={recall.cut}
        lots={recall.lots}
      />
    </div>
  );
}
