import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ArrowRightLeft,
  ClipboardList,
  History,
  PackageCheck,
  Paperclip,
  Pencil,
  RotateCcw,
  SearchX,
  Trash2,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { CustomerFiles } from "@/components/customers/customer-files";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { RecordComments } from "@/components/record-page/record-comments";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { UnitDetail } from "@/fetchers/service/units";
import { useUnitMutations } from "@/hooks/mutations/service/use-unit-mutations";
import { useUnit } from "@/hooks/queries/service/use-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { JobCreateDialog } from "./job-create-dialog";
import { ReturnFormDialog } from "./return-form-dialog";
import { MoveUnitDialog, RetireUnitDialog } from "./unit-dialogs";
import { UnitFormDialog } from "./unit-form-dialog";
import { useUnitHistory } from "./unit-history";
import { unitLabel } from "./unit-picker";
import { UnitPlans } from "./unit-plans";
import {
  UnitJobs,
  UnitLabel,
  UnitNotes,
  UnitProperties,
  UnitReturns,
  UnitShipments,
} from "./unit-sections";
import { UNIT_RECORD, UnitStatusBadge, unitAllows } from "./unit-ui";

const VIEWS = ["unit", "files", "history"] as const;
type View = (typeof VIEWS)[number];

type ServiceUnitPageProps = {
  workspaceId: string;
  unitId: string;
  search: ModuleSearch;
};

/** One product at a customer: its warranty and everything done with it. */
export function ServiceUnitPage(props: ServiceUnitPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey="service">
      <PageTitle title={t("service:tabs.units")} />
      <UnitLoader {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Service is off. */
function UnitLoader({ workspaceId, unitId, search }: ServiceUnitPageProps) {
  const { t } = useTranslation();
  const unit = useUnit(workspaceId, unitId);
  const missing =
    unit.error instanceof HttpError &&
    (unit.error.status === 404 || unit.error.status === 403);
  const back = (
    <TopBarBack
      label={t("service:units.page.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/service"
          params={{ workspaceId }}
          search={{ tab: "units" }}
        />
      }
    />
  );
  if (unit.data && !missing) {
    return (
      <UnitView
        key={unit.data.id}
        workspaceId={workspaceId}
        unit={unit.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("service:tabs.units")} back={back} />
      <Layout.Content>
        {unit.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:units.page.notFoundTitle")}
            description={t("service:units.page.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void unit.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

type Step = "edit" | "move" | "retire" | "return" | "job" | "delete";

function UnitView({
  workspaceId,
  unit,
  back,
  search,
}: {
  workspaceId: string;
  unit: UnitDetail;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    canUpdateServiceUnits,
    canCreateServiceReturns,
    canCreateServiceJobs,
  } = useWorkspacePermission();
  const mutations = useUnitMutations(workspaceId, unit.id);
  const history = useUnitHistory();
  const [step, setStep] = useState<Step | null>(null);
  const view: View = VIEWS.find((value) => value === search.view) ?? "unit";
  const dialog = (name: Step) => ({
    open: step === name,
    onOpenChange: (open: boolean) => setStep(open ? name : null),
  });
  const usable = unit.status !== "retired";
  const canReturn = usable && canCreateServiceReturns();
  const canService = usable && canCreateServiceJobs();
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("service:units.saveError")));
  const reinstate = () =>
    mutations.status.mutate(
      { status: "in_service" },
      {
        onSuccess: () => toast.success(t("service:units.toast.inService")),
        onError: failed,
      },
    );

  const actions: (RecordPageAction | false)[] = [
    unitAllows(unit, "update") && {
      id: "edit",
      label: t("service:units.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    canReturn && {
      id: "return",
      label: t("service:returns.actions.create"),
      icon: Undo2,
      onSelect: () => setStep("return"),
    },
    unitAllows(unit, "move") && {
      id: "move",
      label: t("service:units.actions.move"),
      icon: ArrowRightLeft,
      onSelect: () => setStep("move"),
    },
    unitAllows(unit, "reinstate") &&
      usable && {
        id: "reinstate",
        label: t("service:units.actions.reinstate"),
        icon: RotateCcw,
        onSelect: reinstate,
      },
    unitAllows(unit, "retire") && {
      id: "retire",
      label: t("service:units.actions.retire"),
      icon: Archive,
      destructive: true,
      onSelect: () => setStep("retire"),
    },
    unitAllows(unit, "delete") && {
      id: "delete",
      label: t("service:units.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  return (
    <>
      <RecordPageShell
        title={unit.name}
        number={unit.serialNumber}
        documentTitle={unitLabel(unit)}
        place={t("service:title")}
        back={back}
        status={<UnitStatusBadge status={unit.status} />}
        meta={<span>{unit.customer.name}</span>}
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={UNIT_RECORD}
              recordId={unit.id}
              name={unitLabel(unit)}
              path={`service/units/${unit.id}`}
            />
            {!usable && unitAllows(unit, "reinstate") ? (
              <RecordPrimaryAction
                icon={RotateCcw}
                label={t("service:units.actions.reinstate")}
                variant="outline"
                loading={mutations.status.isPending}
                onClick={reinstate}
              />
            ) : (
              canService && (
                <RecordPrimaryAction
                  icon={ClipboardList}
                  label={t("service:units.actions.newJob")}
                  onClick={() => setStep("job")}
                />
              )
            )}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        tabs={[
          {
            value: "unit",
            label: t("service:units.page.views.unit"),
            icon: PackageCheck,
          },
          {
            value: "files",
            label: t("service:units.page.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("service:units.page.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/service/units/$unitId",
            params: { workspaceId, unitId: unit.id },
            search: next === "unit" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<UnitProperties workspaceId={workspaceId} unit={unit} />}
      >
        {view === "unit" && (
          <div className="flex min-w-0 flex-col gap-8">
            <UnitJobs workspaceId={workspaceId} unit={unit} />
            <UnitPlans workspaceId={workspaceId} unit={unit} />
            <UnitReturns workspaceId={workspaceId} unit={unit} />
            <UnitShipments workspaceId={workspaceId} unit={unit} />
            <UnitLabel
              workspaceId={workspaceId}
              unit={unit}
              mutations={mutations}
            />
            <UnitNotes unit={unit} />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={UNIT_RECORD}
              recordId={unit.id}
              canEdit={canUpdateServiceUnits()}
              defaultTaskTitle={unitLabel(unit)}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={UNIT_RECORD}
              recordId={unit.id}
            />
          </div>
        )}
        {view === "files" && (
          <CustomerFiles
            workspaceId={workspaceId}
            customerId={unit.customer.id}
            recordType={UNIT_RECORD}
            recordId={unit.id}
            canEdit={canUpdateServiceUnits()}
          />
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={UNIT_RECORD}
            recordId={unit.id}
            {...history}
          />
        )}
      </RecordPageShell>

      <UnitFormDialog
        workspaceId={workspaceId}
        unit={unit}
        {...dialog("edit")}
      />
      <MoveUnitDialog
        workspaceId={workspaceId}
        unit={unit}
        move={mutations.move}
        {...dialog("move")}
      />
      <RetireUnitDialog
        unit={unit}
        status={mutations.status}
        {...dialog("retire")}
      />
      {canReturn && (
        <ReturnFormDialog
          workspaceId={workspaceId}
          unit={unit}
          {...dialog("return")}
        />
      )}
      {canService && (
        <JobCreateDialog
          workspaceId={workspaceId}
          defaults={{ customerId: unit.customer.id, unitId: unit.id }}
          {...dialog("job")}
        />
      )}
      <ConfirmDelete
        name={unit.name}
        description={t("service:units.page.deleteDescription")}
        pending={mutations.remove.isPending}
        onConfirm={() =>
          mutations.remove.mutate(undefined, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/service",
                params: { workspaceId },
                search: { tab: "units" },
              }),
            onError: failed,
          })
        }
        {...dialog("delete")}
      />
    </>
  );
}
