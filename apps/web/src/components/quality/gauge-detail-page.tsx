import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ellipsis,
  Gauge,
  Plus,
  SquareArrowOutUpRight,
  Tag,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { DownloadPdfMenuItem } from "@/components/pdf/download-pdf-button";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import ProjectMemberPicker from "@/components/project/project-member-picker";
import { RecordFiles } from "@/components/record-page";
import { CollapsibleProperties } from "@/components/record-page/collapsible-properties";
import { RecordSignatures } from "@/components/signatures/record-signatures";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { GaugeDetail } from "@/fetchers/quality/quality";
import {
  useRemoveGauge,
  useUpsertGauge,
} from "@/hooks/mutations/quality/use-quality-mutations";
import { useGaugeTypes } from "@/hooks/queries/quality/use-gauge-types";
import { useGauge } from "@/hooks/queries/quality/use-quality";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatNumber } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { CalibrationDialog } from "./calibration-dialog";
import { CalibrationImpactSection } from "./calibration-impact";
import { readingRows } from "./gauge-readings";
import { GaugeStudiesSection } from "./gauge-studies-section";
import { type GaugeRole, useQualityLabels } from "./quality-labels";
import {
  errorText,
  QualityEmpty,
  QualityLoadError,
  RecordPageSkeleton,
  shortDate,
} from "./quality-states";
import {
  GaugeStatusChip,
  MetaLine,
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "./quality-ui";

const GAUGE_RECORD = "gauge";
const MAX_INTERVAL = 3650;
const NO_TYPE = "none";

type CalibrationRecord = GaugeDetail["records"][number];
/** A gauge: its calibration status, interval and append-only records. */
export default function GaugeDetailPage({
  workspaceId,
  registerItemId,
}: {
  workspaceId: string;
  registerItemId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <GaugeDetailContent
        workspaceId={workspaceId}
        registerItemId={registerItemId}
      />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Quality is off. */
function GaugeDetailContent({
  workspaceId,
  registerItemId,
}: {
  workspaceId: string;
  registerItemId: string;
}) {
  const { t } = useTranslation();
  const gauge = useGauge(workspaceId, registerItemId);
  const notGauge =
    gauge.error instanceof HttpError && gauge.error.status === 404;
  const back = (
    <TopBarBack
      label={t("quality:gauge.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/quality"
          params={{ workspaceId }}
          search={{ tab: "gauges" }}
        />
      }
    />
  );

  if (gauge.data && !notGauge) {
    return (
      <GaugeView workspaceId={workspaceId} gauge={gauge.data} back={back} />
    );
  }
  return (
    <>
      <PageTitle title={t("quality:title")} />
      <WorkspaceLayout title={t("quality:title")} back={back}>
        {gauge.isPending ? (
          <RecordPageSkeleton />
        ) : notGauge ? (
          <MakeGauge
            workspaceId={workspaceId}
            registerItemId={registerItemId}
          />
        ) : (
          <QualityLoadError onRetry={() => void gauge.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

/** The asset is not a gauge (or not visible): offer to make it one. */
function MakeGauge({
  workspaceId,
  registerItemId,
}: {
  workspaceId: string;
  registerItemId: string;
}) {
  const { t } = useTranslation();
  const { canUpdateGauges } = useWorkspacePermission();
  const upsert = useUpsertGauge(workspaceId, registerItemId);
  return (
    <QualityEmpty
      icon={<Gauge aria-hidden />}
      title={t("quality:gauge.notGaugeTitle")}
      description={t("quality:gauge.notGaugeDescription")}
      action={
        canUpdateGauges() ? (
          <Button
            size="sm"
            loading={upsert.isPending}
            onClick={() =>
              upsert.mutate(
                {},
                {
                  onSuccess: () =>
                    toast.success(t("quality:toast.gaugeCreated")),
                  onError: (caught) =>
                    toast.error(
                      errorText(caught, t("quality:toast.saveError")),
                    ),
                },
              )
            }
          >
            <Plus aria-hidden />
            {t("quality:gauge.make")}
          </Button>
        ) : undefined
      }
    />
  );
}

function GaugeView({
  workspaceId,
  gauge,
  back,
}: {
  workspaceId: string;
  gauge: GaugeDetail;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { canUpdateGauges, isCheckingPermissions } = useWorkspacePermission();
  const canEdit = !isCheckingPermissions && canUpdateGauges();
  const retired = gauge.registerStatus === "retired";
  const remove = useRemoveGauge(workspaceId, gauge.registerItemId);
  const [recording, setRecording] = useState(false);
  const [removing, setRemoving] = useState(false);
  const labels = useQualityLabels();
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "gauge",
    recordId: gauge.registerItemId,
    fileName: gauge.number,
  });
  const openAsset = () =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/assets/$assetId",
      params: { workspaceId, assetId: gauge.registerItemId },
    });

  const headerActions = (
    <>
      {canEdit && (
        <Button
          size="xs"
          className="gap-1"
          aria-label={t("quality:gauge.record")}
          onClick={() => setRecording(true)}
        >
          <Plus aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:gauge.record")}
          </TopBarLabel>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("common:actions.moreActions")}
              title={t("common:actions.moreActions")}
            />
          }
        >
          <Ellipsis aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem onClick={openAsset}>
            <SquareArrowOutUpRight aria-hidden />
            {t("quality:gauge.openAsset")}
          </DropdownMenuItem>
          <DownloadPdfMenuItem
            workspaceId={workspaceId}
            recordType="gauge"
            recordId={gauge.registerItemId}
            document="calibration"
          />
          {labelPrinting.action && (
            <DropdownMenuItem onClick={labelPrinting.action.onSelect}>
              <Tag aria-hidden />
              {labelPrinting.action.label}
            </DropdownMenuItem>
          )}
          {canEdit && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setRemoving(true)}
              >
                <Trash2 aria-hidden />
                {t("quality:gauge.remove")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {labelPrinting.dialog}
    </>
  );

  return (
    <>
      <PageTitle title={`${gauge.number} · ${gauge.name}`} />
      <WorkspaceLayout
        title={gauge.number}
        back={back}
        headerActions={headerActions}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
          <header className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-muted-foreground text-xs">
                {gauge.number}
              </span>
              {retired ? (
                <Badge variant="outline">
                  {t("quality:gauges.retiredBadge")}
                </Badge>
              ) : (
                <GaugeStatusChip status={gauge.status} />
              )}
              <span className="text-muted-foreground text-xs">
                {gauge.gaugeType
                  ? `${gauge.gaugeType.name} · ${labels.gaugeRole[gauge.gaugeRole]}`
                  : labels.gaugeRole[gauge.gaugeRole]}
              </span>
            </div>
            <h1 className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight">
              {gauge.name}
            </h1>
            <p className="text-muted-foreground text-xs">
              {gauge.lastCalibratedAt
                ? t("quality:gauge.lastCalibrated", {
                    date: shortDate(gauge.lastCalibratedAt, i18n.language),
                  })
                : t("quality:gauge.neverCalibrated")}
            </p>
          </header>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
            <aside className="min-w-0 lg:sticky lg:top-0 lg:order-2">
              <CollapsibleProperties>
                <GaugeProperties
                  workspaceId={workspaceId}
                  gauge={gauge}
                  canEdit={canEdit}
                />
              </CollapsibleProperties>
            </aside>
            <div className="flex min-w-0 flex-col gap-8 lg:order-1">
              {retired && (
                <Alert variant="warning">
                  <TriangleAlert aria-hidden />
                  <AlertTitle>{t("quality:gauge.retiredTitle")}</AlertTitle>
                  <AlertDescription>
                    {t("quality:gauge.retiredDescription")}
                  </AlertDescription>
                </Alert>
              )}
              <CalibrationImpactSection
                workspaceId={workspaceId}
                gauge={gauge}
              />
              <QualitySection
                id="quality-records-heading"
                title={t("quality:gauge.records")}
                badge={
                  gauge.records.length > 0 ? (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {gauge.records.length}
                    </span>
                  ) : undefined
                }
                actions={
                  canEdit ? (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="gap-1"
                      onClick={() => setRecording(true)}
                    >
                      <Plus aria-hidden className="size-3" />
                      {t("quality:gauge.record")}
                    </Button>
                  ) : undefined
                }
              >
                {gauge.records.length === 0 ? (
                  <SectionEmpty>{t("quality:gauge.noRecords")}</SectionEmpty>
                ) : (
                  <SectionList>
                    {gauge.records.map((record) => (
                      <CalibrationRecordRow key={record.id} record={record} />
                    ))}
                  </SectionList>
                )}
              </QualitySection>

              <GaugeStudiesSection
                workspaceId={workspaceId}
                registerItemId={gauge.registerItemId}
                canEdit={canEdit}
              />

              <RecordFiles
                workspaceId={workspaceId}
                recordType={GAUGE_RECORD}
                recordId={gauge.registerItemId}
                canEdit={canEdit}
                title={t("quality:gauge.files")}
              />

              <RecordSignatures
                workspaceId={workspaceId}
                recordType={GAUGE_RECORD}
                recordId={gauge.registerItemId}
              />

              <RecordHistory
                workspaceId={workspaceId}
                recordType={GAUGE_RECORD}
                recordId={gauge.registerItemId}
                describeAction={(action) =>
                  action === "calibration_recorded"
                    ? t("quality:history.calibrationRecorded")
                    : action === "removed"
                      ? t("quality:history.gaugeRemoved")
                      : action === "study_added"
                        ? t("quality:history.studyAdded")
                        : action === "study_removed"
                          ? t("quality:history.studyRemoved")
                          : null
                }
                describeField={(field) =>
                  field === "gaugeType"
                    ? t("quality:gauge.type")
                    : field === "gaugeRole"
                      ? t("quality:gauge.role")
                      : field === "calibrationIntervalDays"
                        ? t("quality:gauges.intervalDays")
                        : field === "ownerId"
                          ? t("quality:gauge.ownerLabel")
                          : field === "nextCalibrationDue"
                            ? t("quality:gauge.nextDue")
                            : null
                }
                describeValue={(field, value) =>
                  field === "gaugeRole"
                    ? (labels.gaugeRole[value as GaugeRole] ?? null)
                    : null
                }
              />
            </div>
          </div>
        </div>
      </WorkspaceLayout>

      {canEdit && (
        <CalibrationDialog
          workspaceId={workspaceId}
          registerItemId={gauge.registerItemId}
          open={recording}
          onOpenChange={setRecording}
        />
      )}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("quality:gauge.removeTitle", { number: gauge.number })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("quality:gauge.removeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => {
                    toast.success(t("quality:toast.gaugeRemoved"));
                    setRemoving(false);
                  },
                  onError: (caught) =>
                    toast.error(
                      errorText(caught, t("quality:toast.saveError")),
                    ),
                })
              }
            >
              {t("quality:gauge.removeConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** Role and interval (editable), then the calibration dates and owner. */
function GaugeProperties({
  workspaceId,
  gauge,
  canEdit,
}: {
  workspaceId: string;
  gauge: GaugeDetail;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const ids = {
    role: useId(),
    type: useId(),
    interval: useId(),
    owner: useId(),
  };
  const upsert = useUpsertGauge(workspaceId, gauge.registerItemId);
  const types = useGaugeTypes(workspaceId);
  // Archived types are not offered, but the gauge's own stays in the list.
  const typeOptions = [
    ...(types.data?.types ?? []),
    ...(gauge.gaugeType &&
    !types.data?.types.some((type) => type.id === gauge.gaugeType?.id)
      ? [gauge.gaugeType]
      : []),
  ];
  const [interval, setIntervalDays] = useState(
    String(gauge.calibrationIntervalDays),
  );
  const intervalInput = useRef<HTMLInputElement>(null);
  const savedInterval = String(gauge.calibrationIntervalDays);
  // Someone else's change arrives live; a half-typed value here is kept.
  useEffect(() => {
    if (document.activeElement !== intervalInput.current) {
      setIntervalDays(savedInterval);
    }
  }, [savedInterval]);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));

  const saveInterval = () => {
    const days = Number(interval);
    if (!Number.isInteger(days) || days < 1 || days > MAX_INTERVAL) {
      toast.error(t("quality:gauge.intervalInvalid"));
      setIntervalDays(String(gauge.calibrationIntervalDays));
      return;
    }
    if (days !== gauge.calibrationIntervalDays) {
      upsert.mutate({ calibrationIntervalDays: days }, { onError: failed });
    }
  };

  return (
    <PropertyPanel title={t("quality:gauge.settings")}>
      <PropertyRow label={t("quality:gauge.status")}>
        <GaugeStatusChip status={gauge.status} />
      </PropertyRow>
      <PropertyRow label={t("quality:gauge.role")} htmlFor={ids.role}>
        <Select
          value={gauge.gaugeRole}
          disabled={!canEdit}
          onValueChange={(value) =>
            value &&
            upsert.mutate(
              { gaugeRole: value as GaugeRole },
              { onError: failed },
            )
          }
        >
          <SelectTrigger
            id={ids.role}
            size="sm"
            className="h-8 w-full min-w-0 text-sm sm:h-7"
          >
            <SelectValue>{labels.gaugeRole[gauge.gaugeRole]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(["working", "master"] as const).map((value) => (
              <SelectItem key={value} value={value}>
                {labels.gaugeRole[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropertyRow>
      <PropertyRow label={t("quality:gauge.type")} htmlFor={ids.type}>
        <Select
          value={gauge.gaugeType?.id ?? NO_TYPE}
          disabled={!canEdit}
          onValueChange={(value) =>
            value &&
            upsert.mutate(
              { gaugeTypeId: value === NO_TYPE ? null : value },
              { onError: failed },
            )
          }
        >
          <SelectTrigger
            id={ids.type}
            size="sm"
            className="h-8 w-full min-w-0 text-sm sm:h-7"
          >
            <SelectValue>
              {gauge.gaugeType?.name ?? t("quality:gaugeTypes.none")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_TYPE}>
              {t("quality:gaugeTypes.none")}
            </SelectItem>
            {typeOptions.map((type) => (
              <SelectItem key={type.id} value={type.id}>
                {type.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropertyRow>
      <PropertyRow
        label={t("quality:gauge.intervalShort")}
        htmlFor={ids.interval}
      >
        <div className="flex w-full items-center gap-2">
          <Input
            ref={intervalInput}
            id={ids.interval}
            inputMode="numeric"
            size="sm"
            className="w-20"
            disabled={!canEdit}
            value={interval}
            onChange={(event) => setIntervalDays(event.target.value)}
            onBlur={saveInterval}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
          <span className="text-muted-foreground text-xs">
            {t("quality:gauge.days")}
          </span>
        </div>
      </PropertyRow>
      <PropertyRow label={t("quality:gauge.lastCalibratedLabel")}>
        <span className="text-[13px]">
          {gauge.lastCalibratedAt
            ? shortDate(gauge.lastCalibratedAt, i18n.language)
            : t("quality:gauge.neverCalibrated")}
        </span>
      </PropertyRow>
      <PropertyRow label={t("quality:gauge.nextDue")}>
        <span className="text-[13px]">
          {gauge.nextCalibrationDue
            ? shortDate(gauge.nextCalibrationDue, i18n.language)
            : t("quality:gauges.noDueDate")}
        </span>
      </PropertyRow>
      {gauge.dueTask && (
        <PropertyRow label={t("quality:gauge.dueTask")}>
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
            params={{
              workspaceId,
              projectId: gauge.dueTask.projectId,
              taskId: gauge.dueTask.id,
            }}
            title={gauge.dueTask.title}
            className="inline-flex min-h-7 min-w-0 items-center gap-1 rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            <span className="truncate">{gauge.dueTask.key}</span>
            <SquareArrowOutUpRight aria-hidden className="size-3 shrink-0" />
          </Link>
        </PropertyRow>
      )}
      <PropertyRow label={t("quality:gauge.ownerLabel")} htmlFor={ids.owner}>
        {canEdit ? (
          // Calibration tasks and reminders go to the owner.
          <div className="w-full min-w-0 [&_button]:w-full">
            <ProjectMemberPicker
              id={ids.owner}
              workspaceId={workspaceId}
              value={gauge.owner?.id ?? null}
              onChange={(ownerId) =>
                upsert.mutate({ ownerId }, { onError: failed })
              }
              label={t("quality:gauge.ownerLabel")}
              noneLabel={t("quality:gauge.noOwner")}
            />
          </div>
        ) : (
          <span className="text-[13px]">
            {gauge.owner?.name ?? t("quality:gauge.noOwner")}
          </span>
        )}
      </PropertyRow>
      {gauge.location && (
        <PropertyRow label={t("quality:gauge.location")}>
          <Link
            to="/dashboard/workspace/$workspaceId/assets/$assetId"
            params={{ workspaceId, assetId: gauge.location.id }}
            className="min-w-0 truncate rounded-sm text-[13px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {gauge.location.name}
          </Link>
        </PropertyRow>
      )}
      {/* The asset's own fields: maker, model, serial number, range. */}
      {gauge.properties.map((property) => (
        <PropertyRow key={property.key} label={property.key}>
          <span className="min-w-0 break-words text-[13px]">
            {property.value}
          </span>
        </PropertyRow>
      ))}
      <PropertyRow label={t("quality:gauge.asset")}>
        <Link
          to="/dashboard/workspace/$workspaceId/assets/$assetId"
          params={{ workspaceId, assetId: gauge.registerItemId }}
          className="inline-flex min-h-7 min-w-0 items-center gap-1 rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{gauge.code}</span>
          <SquareArrowOutUpRight aria-hidden className="size-3 shrink-0" />
          <span className="sr-only">{t("quality:gauge.openAsset")}</span>
        </Link>
      </PropertyRow>
    </PropertyPanel>
  );
}

/** One calibration: when and the result, who and how, then its readings. */
function CalibrationRecordRow({ record }: { record: CalibrationRecord }) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const rows = readingRows(record);
  const number = (value: number | null) =>
    value === null ? "–" : formatNumber(value, { maximumFractionDigits: 6 });
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-[13px]">
          {shortDate(record.calibratedAt, i18n.language)}
        </span>
        <Badge variant={record.result === "pass" ? "success" : "error"}>
          {labels.calibrationResult[record.result]}
        </Badge>
        <MetaLine
          parts={[
            record.performedByText ??
              record.performedBy?.name ??
              t("quality:someone"),
            record.standardUsed
              ? t("quality:gauge.standardUsed", {
                  standard: record.standardUsed,
                })
              : null,
            record.temperature !== null
              ? t("quality:gauge.temperatureValue", {
                  value: number(record.temperature),
                })
              : null,
            record.humidity !== null
              ? t("quality:gauge.humidityValue", {
                  value: number(record.humidity),
                })
              : null,
          ]}
        />
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border/80">
          <table className="w-full min-w-[18rem] text-xs">
            <caption className="sr-only">
              {t("quality:calibration.readings")}
            </caption>
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-1 text-start font-medium">
                  {t("quality:calibration.point")}
                </th>
                <th scope="col" className="px-2 py-1 text-end font-medium">
                  {t("quality:calibration.nominal")}
                </th>
                <th scope="col" className="px-2 py-1 text-end font-medium">
                  {t("quality:calibration.asFound")}
                </th>
                <th scope="col" className="px-2 py-1 text-end font-medium">
                  {t("quality:calibration.asLeft")}
                </th>
                <th scope="col" className="px-2 py-1 text-start font-medium">
                  {t("quality:calibration.unit")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map((row) => (
                <tr key={`${row.label}-${row.unit ?? ""}`}>
                  <th scope="row" className="px-2 py-1 text-start font-normal">
                    {row.label}
                  </th>
                  <td className="px-2 py-1 text-end tabular-nums">
                    {number(row.nominal)}
                  </td>
                  <td className="px-2 py-1 text-end tabular-nums">
                    {number(row.found)}
                  </td>
                  <td className="px-2 py-1 text-end tabular-nums">
                    {number(row.left)}
                  </td>
                  <td className="px-2 py-1 text-muted-foreground">
                    {row.unit ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {record.note && (
        <p className="whitespace-pre-wrap break-words text-[13px]">
          {record.note}
        </p>
      )}
    </li>
  );
}
