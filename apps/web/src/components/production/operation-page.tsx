import { compareDecimal } from "@margaya/apps";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  BookOpenCheck,
  Box,
  ClipboardCheck,
  Factory,
  History,
  Info,
  Package,
  Paperclip,
  StickyNote,
} from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import { type ViewTab, ViewTabs } from "@/components/common/view-tabs";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  EmptyState,
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { OperationSkillPanel } from "@/components/people/operation-skills";
import { PrintLabelButton } from "@/components/printing/print-label-button";
import { FloorDocuments } from "@/components/quality/documents/documents-in-force";
import { RecordComments } from "@/components/record-page/record-comments";
import { RecordFiles } from "@/components/record-page/record-files";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { FloorOperation } from "@/fetchers/production/floor";
import { useOperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import {
  useFloorOperation,
  useOperationModels,
} from "@/hooks/queries/production/use-floor";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { isOpen } from "@/lib/production-floor";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { DueText, PriorityChip, useFloorPosting } from "./floor-ui";
import { OperationInstruction } from "./instruction-player";
import { OperationControls } from "./operation-controls";
import { OperationDetails, OperationReports } from "./operation-details";
import { OperationExtrasPanel } from "./operation-extras";
import { OperationModel } from "./operation-model";
import {
  OPERATION_RECORD,
  OperationSteps,
  openStepCount,
} from "./operation-steps";
import { ScanIssue } from "./scan-issue";
import { OperationStatusBadge, QuantityProgress } from "./status";

export type OperationSearch = ModuleSearch & {
  /** The lot id of the serial number in hand. */
  unit?: string;
};

type OperationPageProps = {
  workspaceId: string;
  operationId: string;
  search: OperationSearch;
};

/** One operation at the machine: what to make, the timers, the pieces. */
export function OperationPage(props: OperationPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="production">
      <OperationFrame {...props} />
    </AppGate>
  );
}

function OperationFrame({
  workspaceId,
  operationId,
  search,
}: OperationPageProps) {
  const { t } = useTranslation();
  const query = useFloorOperation(workspaceId, operationId);
  const gone = query.error instanceof HttpError && query.error.status === 404;
  const title = query.data?.name ?? t("production:pages.floor");
  return (
    <WorkspaceLayout
      title={title}
      back={
        <TopBarBack
          label={t("production:pages.floor")}
          link={
            <Link
              to="/dashboard/workspace/$workspaceId/production/floor"
              params={{ workspaceId }}
            />
          }
        />
      }
    >
      <PageTitle title={title} />
      {query.data && !gone ? (
        <OperationScreen
          // Another operation starts with its own panels closed.
          key={operationId}
          workspaceId={workspaceId}
          operation={query.data}
          search={search}
        />
      ) : query.isError ? (
        gone ? (
          <EmptyState
            icon={<Factory aria-hidden />}
            title={t("production:floor.gone.title")}
            description={t("production:floor.gone.description")}
          />
        ) : (
          <LoadError onRetry={() => void query.refetch()} />
        )
      ) : (
        <RecordSkeleton />
      )}
    </WorkspaceLayout>
  );
}

export function OperationScreen({
  workspaceId,
  operation,
  search,
}: {
  workspaceId: string;
  operation: FloorOperation;
  search: OperationSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormatQuantity();
  const onDevice = useSharedDeviceMode();
  const actions = useOperationActions(workspaceId, operation);
  const posting = useFloorPosting(operation.item.unit);
  const { order, item } = operation;
  const onFloor = order.status === "released" || order.status === "in_progress";
  const working = operation.canReport && onFloor && isOpen(operation.status);

  const units = operation.units.filter(({ status }) => status !== "scrapped");
  const lotId = units.find((unit) => unit.lotId === search.unit)?.lotId ?? null;
  const show = (next: OperationSearch) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/production/floor/operations/$operationId",
      params: { workspaceId, operationId: operation.id },
      search: next,
      replace: true,
    });
  const openTab = (view: string) =>
    show({ view, ...(lotId && { unit: lotId }) });
  const hasSteps =
    operation.steps.length > 0 ||
    operation.inspection !== null ||
    Boolean(operation.inspectionLot);
  const hasInstruction =
    Boolean(operation.instruction) ||
    operation.workInstruction !== null ||
    operation.tools.length > 0 ||
    operation.parameters.length > 0 ||
    operation.documents.length > 0;
  const stepsOpen = openStepCount(operation.steps);
  // The part in 3D, when its item has a model the caller may open.
  const models = useOperationModels(workspaceId, operation.id);
  const modelFiles = models.data?.files ?? [];
  const tab = (
    value: string,
    label: string,
    icon: ViewTab["icon"],
    badge?: number,
  ): ViewTab => ({
    value,
    label,
    icon,
    badge: badge ? (
      <Badge variant="secondary" size="sm">
        {badge}
      </Badge>
    ) : undefined,
    onSelect: () => openTab(value),
  });
  const tabs: ViewTab[] = [
    ...(hasSteps
      ? [
          tab(
            "steps",
            t("production:floor.tabs.steps"),
            ClipboardCheck,
            stepsOpen,
          ),
        ]
      : []),
    ...(hasInstruction
      ? [
          tab(
            "instruction",
            t("production:floor.tabs.instruction"),
            BookOpenCheck,
          ),
        ]
      : []),
    tab("material", t("production:floor.tabs.material"), Package),
    // After Material: the viewer is heavy, so it never opens by default.
    ...(modelFiles.length > 0
      ? [tab("model", t("production:floor.tabs.model"), Box)]
      : []),
    tab("reports", t("production:floor.tabs.reports"), History),
    tab("files", t("production:floor.tabs.files"), Paperclip),
    tab("notes", t("production:floor.tabs.notes"), StickyNote),
    tab("details", t("production:floor.tabs.details"), Info),
  ];
  const current =
    tabs.find(({ value }) => value === search.view)?.value ?? tabs[0].value;
  const choice = units.length > 1 && (
    <UnitChoice
      units={units}
      value={lotId}
      onChange={(unit) => show({ view: current, ...(unit && { unit }) })}
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-4 pb-12">
      <header className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <OperationStatusBadge
            status={operation.status}
            className="text-sm sm:text-sm"
          />
          <PriorityChip priority={order.priority} />
          {operation.rework && (
            <Badge variant="info">
              {t("production:floor.reworkOperation")}
            </Badge>
          )}
          <MetaLine
            className="text-sm"
            parts={[
              order.number,
              operation.workCenter?.name ?? operation.workCenterText,
              order.dueDate && <DueText key="due" order={order} />,
            ]}
          />
          {!onDevice && (
            <OperationLabels
              workspaceId={workspaceId}
              operation={operation}
              lotId={lotId}
            />
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h1 className="break-words font-semibold text-2xl leading-tight tracking-tight">
              {item.name}
            </h1>
            <p className="break-words text-base text-muted-foreground">
              {[item.number, item.revision].filter(Boolean).join(" ")}
            </p>
          </div>
          <p className="text-3xl tabular-nums md:text-4xl">
            <span className="font-semibold">
              {format(operation.goodQuantity)}
            </span>
            <span className="text-muted-foreground">
              {" / "}
              {format(operation.targetQuantity, item.unit)}
            </span>
          </p>
        </div>
        <QuantityProgress
          good={operation.goodQuantity}
          scrapped={operation.scrappedQuantity}
          target={operation.targetQuantity}
          unit={item.unit}
          // The large numbers above say it; scrap is only said here.
          className={
            compareDecimal(operation.scrappedQuantity, "0") > 0
              ? "[&>p]:text-sm [&>p>span:first-child]:sr-only"
              : "[&>p]:sr-only"
          }
        />
      </header>
      <OperationControls
        workspaceId={workspaceId}
        operation={operation}
        actions={actions}
        posting={posting}
        lotId={lotId}
        mayReopen={operation.canOverride && !onDevice}
      />
      <OperationSkillPanel
        workspaceId={workspaceId}
        operationId={operation.id}
      />
      <OperationExtrasPanel
        workspaceId={workspaceId}
        operation={operation}
        working={working}
      />
      <div className="flex min-w-0 flex-col gap-4">
        <ViewTabs
          label={t("production:floor.tabs.label")}
          value={current}
          tabs={tabs}
          className="px-0 md:px-0"
        />
        {current === "steps" && (
          <OperationSteps
            workspaceId={workspaceId}
            operation={operation}
            actions={actions}
            posting={posting}
            enabled={working}
            lotId={lotId}
            choice={choice}
          />
        )}
        {current === "instruction" && (
          <InstructionTab
            workspaceId={workspaceId}
            operation={operation}
            // An order of one serial number leaves nothing to choose.
            lotId={
              operation.itemTracking === "serial" && units.length === 1
                ? units[0].lotId
                : lotId
            }
            choice={choice}
          />
        )}
        {current === "material" && (
          <ScanIssue
            workspaceId={workspaceId}
            orderId={order.id}
            operationId={operation.id}
          />
        )}
        {current === "reports" && (
          <OperationReports
            operation={operation}
            actions={actions}
            posting={posting}
          />
        )}
        {current === "model" && <OperationModel files={modelFiles} />}
        {current === "files" && (
          <OperationFiles
            workspaceId={workspaceId}
            operation={operation}
            canEdit={operation.canReport && onFloor}
          />
        )}
        {current === "notes" && (
          <RecordComments
            workspaceId={workspaceId}
            recordType={OPERATION_RECORD}
            recordId={operation.id}
            title={t("production:floor.tabs.notes")}
          />
        )}
        {current === "details" && (
          <OperationDetails workspaceId={workspaceId} operation={operation} />
        )}
      </div>
    </div>
  );
}

/** Photos of this operation, then the drawings of its order and its item. */
function OperationFiles({
  workspaceId,
  operation,
  canEdit,
}: {
  workspaceId: string;
  operation: FloorOperation;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const { canReadItems } = useWorkspacePermission();
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <RecordFiles
        workspaceId={workspaceId}
        recordType={OPERATION_RECORD}
        recordId={operation.id}
        canEdit={canEdit}
        title={t("production:floor.files.operation")}
        compact
      />
      <RecordFiles
        workspaceId={workspaceId}
        recordType="work_order"
        recordId={operation.order.id}
        canEdit={false}
        title={t("production:floor.files.order")}
        compact
      />
      {canReadItems() && !onDevice && (
        <RecordFiles
          workspaceId={workspaceId}
          recordType="item"
          recordId={operation.item.id}
          canEdit={false}
          title={t("production:floor.files.item")}
          compact
        />
      )}
    </div>
  );
}

/**
 * The labels of what this operation makes, printed at its work center: the
 * chosen unit's, else every unit's, else the item's.
 */
function OperationLabels({
  workspaceId,
  operation,
  lotId,
}: {
  workspaceId: string;
  operation: FloorOperation;
  lotId: string | null;
}) {
  const { t } = useTranslation();
  const tracked =
    operation.itemTracking === "serial" || operation.itemTracking === "batch";
  const units = operation.units
    .filter(({ status }) => status !== "scrapped")
    .map((unit) => unit.lotId);
  const recordIds = !tracked ? [operation.item.id] : lotId ? [lotId] : units;
  return (
    <PrintLabelButton
      workspaceId={workspaceId}
      kind={
        !tracked
          ? "item"
          : operation.itemTracking === "serial"
            ? "serial"
            : "lot"
      }
      recordIds={recordIds}
      fileName={`${operation.order.number}-labels`}
      workCenterId={operation.workCenter?.id}
      label={
        recordIds.length > 1
          ? t("printing:print.unitLabels", { count: recordIds.length })
          : undefined
      }
      className="ms-auto"
    />
  );
}

/** Which serial number the work is on; all of them when none is chosen. */
function UnitChoice({
  units,
  value,
  onChange,
}: {
  units: FloorOperation["units"];
  value: string | null;
  onChange: (lotId: string | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className="text-base sm:text-base">
        {t("production:floor.steps.unit")}
      </Label>
      <OptionSelect
        id={id}
        size="lg"
        value={value}
        onChange={onChange}
        noneLabel={t("production:floor.steps.allUnits")}
        options={units.map((unit) => ({
          value: unit.lotId,
          label: unit.number,
        }))}
      />
    </div>
  );
}

/** What to set up, what to do, and the instruction to follow step by step. */
function InstructionTab({
  workspaceId,
  operation,
  lotId,
  choice,
}: {
  workspaceId: string;
  operation: FloorOperation;
  lotId: string | null;
  choice: ReactNode;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {operation.instruction && (
        <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-4 text-base leading-relaxed">
          {operation.instruction}
        </p>
      )}
      <FloorDocuments
        workspaceId={workspaceId}
        documents={operation.documents}
      />
      {operation.parameters.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2">
          <h2 className="font-medium text-base">
            {t("production:floor.setup.settings")}
          </h2>
          <dl className="divide-y divide-border/60 rounded-lg border border-border bg-card">
            {operation.parameters.map((parameter) => (
              <div
                key={parameter.key}
                className="flex min-w-0 items-baseline justify-between gap-4 px-4 py-3 text-base"
              >
                <dt className="min-w-0 break-words text-muted-foreground">
                  {parameter.key}
                </dt>
                <dd className="min-w-0 break-words text-end font-medium">
                  {[parameter.value, parameter.unit].filter(Boolean).join(" ")}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {operation.tools.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2">
          <h2 className="font-medium text-base">
            {t("production:floor.setup.tools")}
          </h2>
          <ul className="divide-y divide-border/60 rounded-lg border border-border bg-card">
            {operation.tools.map((tool) => (
              <li
                key={tool.itemId}
                className="flex min-w-0 items-baseline justify-between gap-4 px-4 py-3 text-base"
              >
                <span className="min-w-0 break-words">
                  {tool.name}
                  <span className="block text-muted-foreground text-sm">
                    {[tool.number, tool.note].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">
                  {format(tool.quantity)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {operation.workInstruction && (
        <>
          {choice}
          <OperationInstruction
            // Another unit has a run of its own.
            key={lotId}
            workspaceId={workspaceId}
            operationId={operation.id}
            lotId={lotId}
          />
        </>
      )}
    </div>
  );
}
