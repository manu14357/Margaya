import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  CircleCheck,
  Combine,
  GitFork,
  Hand,
  History,
  LayoutList,
  Megaphone,
  Paperclip,
  Pencil,
  Printer,
  SearchX,
  Shuffle,
  Split,
  Undo2,
  XCircle,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { PagedList } from "@/components/inventory/list-parts";
import { MovementRow } from "@/components/inventory/movement-list";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import { RecordComments } from "@/components/record-page/record-comments";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { LotDetail, LotHold } from "@/fetchers/lots/lots";
import { useLotMutations } from "@/hooks/mutations/lots/use-lot-mutations";
import { useMovements } from "@/hooks/queries/inventory/use-stock";
import { useLot } from "@/hooks/queries/lots/use-lots";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { ConvertUnitDialog } from "./convert-unit-dialog";
import {
  LotEditDialog,
  LotReasonDialog,
  MergeLotsDialog,
  type ReasonStep,
  ReleaseHoldDialog,
  SplitLotDialog,
} from "./lot-dialogs";
import { useLotHistory } from "./lot-history";
import { LotLabelsDialog } from "./lot-labels";
import { LotScraps } from "./lot-scraps";
import { LotHolds, LotNotes, LotProperties, LotStock } from "./lot-sections";
import { LotStatusBadge } from "./lot-status";
import {
  allows,
  ExpiryMark,
  LOT_RECORD,
  lotsLink,
  useLotKindLabels,
} from "./lot-ui";
import { OpenRecallDialog } from "./open-recall-dialog";
import { LotTraceView } from "./trace";

const VIEWS = ["lot", "trace", "movements", "files", "history"] as const;
type View = (typeof VIEWS)[number];

type LotPageProps = {
  workspaceId: string;
  lotId: string;
  search: ModuleSearch;
};

/** One batch or serial number: where it is, its holds, trace and history. */
export function LotPage({ workspaceId, lotId, search }: LotPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="lots">
      <PageTitle title={t("lots:title")} />
      <LotLoader workspaceId={workspaceId} lotId={lotId} search={search} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Lots is off. */
function LotLoader({ workspaceId, lotId, search }: LotPageProps) {
  const { t } = useTranslation();
  const lot = useLot(workspaceId, lotId);
  const missing =
    lot.error instanceof HttpError &&
    (lot.error.status === 404 || lot.error.status === 403);
  const back = (
    <TopBarBack
      label={t("lots:page.back")}
      link={lotsLink(workspaceId, "lots")}
    />
  );
  if (lot.data && !missing) {
    return (
      <LotView
        key={lot.data.id}
        workspaceId={workspaceId}
        lot={lot.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("lots:title")} back={back} />
      <Layout.Content>
        {lot.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("lots:page.notFoundTitle")}
            description={t("lots:page.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void lot.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

type Step =
  | "edit"
  | "split"
  | "merge"
  | "recall"
  | "labels"
  | "convert"
  | ReasonStep;
const isReasonStep = (step: Step | null): step is ReasonStep =>
  step === "hold" || step === "reject" || step === "accept";

function LotView({
  workspaceId,
  lot,
  back,
  search,
}: {
  workspaceId: string;
  lot: LotDetail;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canReadStock, canUpdateLots, canUpdateWorkOrders, canAdjustStock } =
    useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  // A serial unit in stock can become a unit of another item.
  const mayConvert =
    lot.kind === "serial" &&
    apps.isEnabled("production") &&
    apps.isEnabled("inventory") &&
    canUpdateWorkOrders() &&
    canAdjustStock() &&
    Number(lot.onHand ?? 0) > 0;
  const mutations = useLotMutations(workspaceId, lot.id);
  const history = useLotHistory();
  const kinds = useLotKindLabels();
  const [step, setStep] = useState<Step | null>(null);
  const [releasing, setReleasing] = useState<LotHold | null>(null);
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: lot.kind === "serial" ? "serial" : "lot",
    recordId: lot.id,
    fileName: lot.number,
  });

  const stock = canReadStock();
  const shown = VIEWS.filter((value) => value !== "movements" || stock);
  const view: View = shown.find((value) => value === search.view) ?? "lot";
  const openHolds = lot.holds.filter((hold) => !hold.releasedAt);
  const releasable = openHolds.filter((hold) => hold.source !== "inspection");
  const [onlyHold] = releasable;
  const dialog = (name: Step) => ({
    open: step === name,
    onOpenChange: (open: boolean) => setStep(open ? name : null),
  });

  const actions: (RecordPageAction | false)[] = [
    allows(lot, "edit") && {
      id: "edit",
      label: t("lots:page.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    // One way to print: the workspace's own labels once it has any.
    labelPrinting.action ?? {
      id: "label",
      label: t("lots:page.actions.label"),
      icon: Printer,
      onSelect: () => setStep("labels"),
    },
    allows(lot, "split") && {
      id: "split",
      label: t("lots:page.actions.split"),
      icon: Split,
      onSelect: () => setStep("split"),
    },
    allows(lot, "merge") && {
      id: "merge",
      label: t("lots:page.actions.merge"),
      icon: Combine,
      onSelect: () => setStep("merge"),
    },
    allows(lot, "hold") &&
      lot.status !== "available" && {
        id: "hold",
        label: t("lots:page.actions.holdToo"),
        icon: Hand,
        onSelect: () => setStep("hold"),
      },
    mayConvert && {
      id: "convert",
      label: t("lots:convert.action"),
      icon: Shuffle,
      onSelect: () => setStep("convert"),
    },
    allows(lot, "reject") && {
      id: "reject",
      label: t("lots:page.actions.reject"),
      icon: XCircle,
      destructive: true,
      onSelect: () => setStep("reject"),
    },
    allows(lot, "recall") && {
      id: "recall",
      label: t("lots:page.actions.recall"),
      icon: Megaphone,
      destructive: true,
      onSelect: () => setStep("recall"),
    },
  ];

  let primary: ReactNode = null;
  if (allows(lot, "accept")) {
    primary = (
      <RecordPrimaryAction
        icon={CircleCheck}
        label={t("lots:page.actions.accept")}
        variant="outline"
        onClick={() => setStep("accept")}
      />
    );
  } else if (
    allows(lot, "release") &&
    onlyHold &&
    releasable.length === 1 &&
    openHolds.length === 1
  ) {
    primary = (
      <RecordPrimaryAction
        icon={Undo2}
        label={t("lots:page.actions.release")}
        onClick={() => setReleasing(onlyHold)}
      />
    );
  } else if (allows(lot, "hold") && lot.status === "available") {
    primary = (
      <RecordPrimaryAction
        icon={Hand}
        label={t("lots:page.actions.hold")}
        variant="outline"
        onClick={() => setStep("hold")}
      />
    );
  }

  return (
    <>
      <RecordPageShell
        title={lot.item.name}
        number={lot.number}
        place={t("lots:title")}
        back={back}
        status={<LotStatusBadge status={lot.status} />}
        meta={
          <>
            <span>{kinds[lot.kind]}</span>
            <ExpiryMark lot={lot} />
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={LOT_RECORD}
              recordId={lot.id}
              name={`${lot.number} ${lot.item.name}`}
              path={`lots/lot/${lot.id}`}
            />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        tabs={[
          { value: "lot", label: t("lots:page.views.lot"), icon: LayoutList },
          { value: "trace", label: t("lots:page.views.trace"), icon: GitFork },
          ...(stock
            ? [
                {
                  value: "movements",
                  label: t("lots:page.views.movements"),
                  icon: ArrowLeftRight,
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
            to: "/dashboard/workspace/$workspaceId/lots/lot/$lotId",
            params: { workspaceId, lotId: lot.id },
            search: next === "lot" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<LotProperties workspaceId={workspaceId} lot={lot} />}
      >
        {view === "lot" && (
          <div className="flex min-w-0 flex-col gap-8">
            <LotHolds
              workspaceId={workspaceId}
              lot={lot}
              onRelease={allows(lot, "release") ? setReleasing : undefined}
            />
            <LotStock workspaceId={workspaceId} lot={lot} />
            <LotScraps workspaceId={workspaceId} lot={lot} />
            <LotNotes lot={lot} />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={LOT_RECORD}
              recordId={lot.id}
              canEdit={canUpdateLots()}
              defaultTaskTitle={`${lot.number} ${lot.item.name}`}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={LOT_RECORD}
              recordId={lot.id}
            />
          </div>
        )}
        {view === "trace" && (
          <LotTraceView workspaceId={workspaceId} lot={lot} />
        )}
        {view === "movements" && (
          <LotMovements workspaceId={workspaceId} lotId={lot.id} />
        )}
        {view === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={LOT_RECORD}
            recordId={lot.id}
            canEdit={canUpdateLots()}
          />
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={LOT_RECORD}
            recordId={lot.id}
            {...history}
          />
        )}
      </RecordPageShell>

      <LotEditDialog lot={lot} update={mutations.update} {...dialog("edit")} />
      {mayConvert && (
        <ConvertUnitDialog
          workspaceId={workspaceId}
          lot={lot}
          {...dialog("convert")}
        />
      )}
      <LotReasonDialog
        step={isReasonStep(step) ? step : null}
        lot={lot}
        mutations={mutations}
        onClose={() => setStep(null)}
      />
      <ReleaseHoldDialog
        hold={releasing}
        lot={lot}
        release={mutations.release}
        onClose={() => setReleasing(null)}
      />
      <SplitLotDialog
        lot={lot}
        split={mutations.split}
        {...dialog("split")}
        onSplit={(created) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/lots/lot/$lotId",
            params: { workspaceId, lotId: created.lotId },
          })
        }
      />
      <MergeLotsDialog
        workspaceId={workspaceId}
        lot={lot}
        merge={mutations.merge}
        {...dialog("merge")}
      />
      <OpenRecallDialog
        workspaceId={workspaceId}
        lot={lot}
        {...dialog("recall")}
      />
      <LotLabelsDialog
        workspaceId={workspaceId}
        lots={[lot]}
        {...dialog("labels")}
      />
      {labelPrinting.dialog}
    </>
  );
}

/** Every change of this lot's stock, newest first. */
function LotMovements({
  workspaceId,
  lotId,
}: {
  workspaceId: string;
  lotId: string;
}) {
  const { t } = useTranslation();
  const movements = useMovements(workspaceId, { lotId });
  return (
    <PagedList
      query={movements}
      rows={(page) => page.movements}
      label={t("lots:page.views.movements")}
      row={(movement) => (
        <MovementRow
          key={movement.id}
          workspaceId={workspaceId}
          movement={movement}
          hideItem
        />
      )}
      empty={<SectionEmpty>{t("lots:page.movementsEmpty")}</SectionEmpty>}
    />
  );
}
