import { useNavigate } from "@tanstack/react-router";
import { Ellipsis, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import { WorkCenterOptions } from "@/components/maintenance/maintenance-pickers";
import PageTitle from "@/components/page-title";
import { MemberPicker } from "@/components/people/person-picker";
import { PurchaseItemPicker } from "@/components/purchasing/purchase-item-picker";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { RecordFiles } from "@/components/record-page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  RiskKind,
  RiskStatus,
  RiskSummary,
  RiskTargetType,
  UpdateRiskInput,
} from "@/fetchers/quality/risks";
import {
  useDeleteRisk,
  useUpdateRisk,
} from "@/hooks/mutations/quality/use-risks-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useRisk } from "@/hooks/queries/quality/use-risks";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { errorText, shortDate } from "../quality-states";
import {
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SavedDateInput,
  SectionEmpty,
} from "../quality-ui";
import {
  EditableTitle,
  QualityBack,
  QualityRecordBody,
  QualityRecordFrame,
  QualityRecordHeader,
} from "../record-frame";
import {
  RISK_KINDS,
  RISK_STATUSES,
  RISK_TARGETS,
  RiskBandChip,
  ScoreSelect,
  useImpactScale,
  useRiskLabels,
} from "./risk-ui";

const RECORD = "risk";
const SMALL_SELECT = "h-8 w-full min-w-0 text-sm sm:h-7";

/** A risk: its score, owner, review day, and the tasks that reduce it. */
export default function RiskPage({
  workspaceId,
  riskId,
}: {
  workspaceId: string;
  riskId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <RiskContent workspaceId={workspaceId} riskId={riskId} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Quality is off. */
function RiskContent(props: { workspaceId: string; riskId: string }) {
  const { t } = useTranslation();
  const query = useRisk(props.workspaceId, props.riskId);
  const back = (
    <QualityBack
      workspaceId={props.workspaceId}
      tab="risks"
      label={t("quality:tabs.risks")}
    />
  );
  return (
    <QualityRecordFrame query={query} back={back}>
      {(risk) => (
        <RiskView workspaceId={props.workspaceId} risk={risk} back={back} />
      )}
    </QualityRecordFrame>
  );
}

function RiskView({
  workspaceId,
  risk,
  back,
}: {
  workspaceId: string;
  risk: RiskSummary;
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useRiskLabels();
  const can = useWorkspacePermission();
  const known = !can.isCheckingPermissions;
  const canEdit = known && can.canUpdateRisks();
  const canDelete = known && can.canDeleteRisks();
  const update = useUpdateRisk(workspaceId, risk.id);
  const remove = useDeleteRisk(workspaceId, risk.id);
  const [deleting, setDeleting] = useState(false);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));
  const save = (patch: UpdateRiskInput) =>
    update.mutate(patch, { onError: failed });

  return (
    <>
      <PageTitle title={`${risk.number} · ${risk.title}`} />
      <WorkspaceLayout
        title={risk.number}
        back={back}
        headerActions={
          canDelete && (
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
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 aria-hidden />
                  {t("quality:risks.delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        <QualityRecordBody
          header={
            <QualityRecordHeader
              number={risk.number}
              chips={
                <>
                  <RiskBandChip
                    band={risk.band}
                    score={risk.score}
                    kind={risk.kind}
                  />
                  <span className="text-muted-foreground text-xs">
                    {labels.status[risk.status]}
                  </span>
                </>
              }
              title={
                <EditableTitle
                  value={risk.title}
                  canEdit={canEdit}
                  label={t("quality:risks.fields.title")}
                  onSave={(title) => save({ title })}
                />
              }
            />
          }
          properties={
            <RiskProperties
              workspaceId={workspaceId}
              risk={risk}
              canEdit={canEdit}
              onSave={save}
            />
          }
        >
          <DescriptionSection
            value={risk.description}
            canEdit={canEdit}
            onSave={(description) => save({ description })}
          />
          <div data-tip="quality.risk.actions">
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={RECORD}
              recordId={risk.id}
              canEdit={canEdit}
              closed={risk.status === "closed"}
              defaultTaskTitle={`${risk.number}: ${risk.title}`}
            />
          </div>
          <RecordFiles
            workspaceId={workspaceId}
            recordType={RECORD}
            recordId={risk.id}
            canEdit={canEdit}
            compact
          />
          <RiskHistory workspaceId={workspaceId} riskId={risk.id} />
        </QualityRecordBody>
      </WorkspaceLayout>
      <ConfirmDelete
        name={risk.number}
        description={t("quality:risks.deleteDescription")}
        open={deleting}
        onOpenChange={setDeleting}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality",
                params: { workspaceId },
                search: { tab: "risks" },
              }),
            onError: failed,
          })
        }
      />
    </>
  );
}

function RiskProperties({
  workspaceId,
  risk,
  canEdit,
  onSave,
}: {
  workspaceId: string;
  risk: RiskSummary;
  canEdit: boolean;
  onSave: (patch: UpdateRiskInput) => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useRiskLabels();
  const impact = useImpactScale(risk.kind);
  const ids = {
    status: useId(),
    type: useId(),
    likelihood: useId(),
    severity: useId(),
    owner: useId(),
    review: useId(),
    target: useId(),
  };
  return (
    <PropertyPanel title={t("quality:record.details")}>
      <PropertyRow
        label={t("quality:risks.fields.status")}
        htmlFor={ids.status}
      >
        <Select
          value={risk.status}
          disabled={!canEdit}
          onValueChange={(next) =>
            next && onSave({ status: next as RiskStatus })
          }
        >
          <SelectTrigger id={ids.status} size="sm" className={SMALL_SELECT}>
            <SelectValue>{labels.status[risk.status]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {RISK_STATUSES.map((value) => (
              <SelectItem key={value} value={value}>
                {labels.status[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropertyRow>
      <PropertyRow label={t("quality:risks.fields.type")} htmlFor={ids.type}>
        <Select
          value={risk.kind}
          disabled={!canEdit}
          onValueChange={(next) => next && onSave({ kind: next as RiskKind })}
        >
          <SelectTrigger id={ids.type} size="sm" className={SMALL_SELECT}>
            <SelectValue>{labels.type[risk.kind]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {RISK_KINDS.map((value) => (
              <SelectItem key={value} value={value}>
                {labels.type[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropertyRow>
      <PropertyRow
        label={t("quality:risks.fields.likelihood")}
        htmlFor={ids.likelihood}
      >
        <ScoreSelect
          id={ids.likelihood}
          size="sm"
          disabled={!canEdit}
          value={risk.likelihood}
          words={labels.likelihood}
          onChange={(likelihood) => onSave({ likelihood })}
        />
      </PropertyRow>
      <PropertyRow label={impact.label} htmlFor={ids.severity}>
        <ScoreSelect
          id={ids.severity}
          size="sm"
          disabled={!canEdit}
          value={risk.severity}
          words={impact.words}
          onChange={(severity) => onSave({ severity })}
        />
      </PropertyRow>
      <PropertyRow label={t("quality:record.owner")} htmlFor={ids.owner}>
        {canEdit ? (
          <MemberPicker
            id={ids.owner}
            size="sm"
            className="w-full"
            workspaceId={workspaceId}
            value={risk.owner?.id ?? null}
            noneLabel={t("quality:record.noOwner")}
            onChange={(ownerId) => onSave({ ownerId })}
          />
        ) : (
          <span className="text-[13px]">
            {risk.owner?.name ?? t("quality:record.noOwner")}
          </span>
        )}
      </PropertyRow>
      <PropertyRow
        label={t("quality:risks.fields.reviewDate")}
        htmlFor={ids.review}
      >
        {canEdit ? (
          <SavedDateInput
            id={ids.review}
            value={risk.reviewDate}
            onSave={(reviewDate) => onSave({ reviewDate })}
          />
        ) : (
          <span className="text-[13px]">
            {risk.reviewDate
              ? shortDate(`${risk.reviewDate}T00:00:00`, i18n.language)
              : "–"}
          </span>
        )}
        {risk.overdue && (
          <span className="font-medium text-destructive-foreground text-xs">
            {t("quality:risks.overdue")}
          </span>
        )}
      </PropertyRow>
      <PropertyRow label={t("quality:risks.fields.about")} htmlFor={ids.target}>
        {canEdit ? (
          <RiskTarget
            id={ids.target}
            workspaceId={workspaceId}
            risk={risk}
            onSave={onSave}
          />
        ) : (
          <span className="min-w-0 break-words text-[13px]">
            {risk.target?.label ?? labels.target.none}
          </span>
        )}
      </PropertyRow>
    </PropertyPanel>
  );
}

/** What the risk is about: a kind, then the record. Saved once both are. */
function RiskTarget({
  id,
  workspaceId,
  risk,
  onSave,
}: {
  id: string;
  workspaceId: string;
  risk: RiskSummary;
  onSave: (patch: UpdateRiskInput) => void;
}) {
  const { t } = useTranslation();
  const labels = useRiskLabels();
  const apps = useWorkspaceApps(workspaceId);
  const savedType = risk.target?.type ?? "none";
  const [type, setType] = useState<RiskTargetType>(savedType);
  useEffect(() => setType(savedType), [savedType]);
  const projects = useGetProjects({ workspaceId });
  const savedId = type === savedType ? (risk.target?.id ?? null) : null;
  const choose = (patch: UpdateRiskInput) =>
    onSave({ targetType: type, ...patch });
  const offered = RISK_TARGETS.filter(
    (value) =>
      value === savedType ||
      value === "none" ||
      value === "project" ||
      (value === "item" && apps.isEnabled("items")) ||
      (value === "supplier" && apps.isEnabled("purchasing")) ||
      (value === "work_center" && apps.isEnabled("maintenance")),
  );
  const pickLabel = labels.target[type];
  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5 py-1">
      <Select
        value={type}
        onValueChange={(next) => {
          if (!next) return;
          setType(next as RiskTargetType);
          if (next === "none" && savedType !== "none") {
            onSave({ targetType: "none" });
          }
        }}
      >
        <SelectTrigger id={id} size="sm" className={SMALL_SELECT}>
          <SelectValue>{labels.target[type]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {offered.map((value) => (
            <SelectItem key={value} value={value}>
              {labels.target[value]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {type === "item" && (
        <>
          {savedId && (
            <span className="min-w-0 break-words text-[13px]">
              {risk.target?.label}
            </span>
          )}
          <PurchaseItemPicker
            workspaceId={workspaceId}
            value={null}
            label={pickLabel}
            onChange={(item) => choose({ itemId: item.id })}
          />
        </>
      )}
      {type === "supplier" && (
        <SupplierPicker
          workspaceId={workspaceId}
          size="sm"
          label={pickLabel}
          value={savedId}
          onChange={(supplierId) => supplierId && choose({ supplierId })}
        />
      )}
      {type === "work_center" && (
        <WorkCenterOptions
          workspaceId={workspaceId}
          size="sm"
          label={pickLabel}
          value={savedId}
          onChange={(workCenterId) => workCenterId && choose({ workCenterId })}
        />
      )}
      {type === "project" && (
        <Select
          value={savedId ?? ""}
          onValueChange={(next) => next && choose({ projectId: String(next) })}
        >
          <SelectTrigger
            size="sm"
            className={SMALL_SELECT}
            aria-label={pickLabel}
          >
            <SelectValue>
              {savedId
                ? risk.target?.label
                : t("quality:documents.body.projectPlaceholder")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(projects.data ?? []).map((project) => (
              <SelectItem key={project.id} value={project.id}>
                {project.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

function DescriptionSection({
  value,
  canEdit,
  onSave,
}: {
  value: string | null;
  canEdit: boolean;
  onSave: (description: string | null) => void;
}) {
  const { t } = useTranslation();
  const saved = value ?? "";
  const [draft, setDraft] = useState(saved);
  const input = useRef<HTMLTextAreaElement>(null);
  // A live change never overwrites what is being typed.
  useEffect(() => {
    if (document.activeElement !== input.current) setDraft(saved);
  }, [saved]);
  return (
    <QualitySection
      id="risk-description"
      title={t("quality:risks.fields.description")}
    >
      {canEdit ? (
        <Textarea
          ref={input}
          aria-labelledby="risk-description"
          rows={4}
          maxLength={4000}
          value={draft}
          placeholder={t("quality:risks.descriptionPlaceholder")}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft.trim() !== saved) onSave(draft.trim() || null);
          }}
        />
      ) : saved ? (
        <p className="whitespace-pre-wrap text-sm">{saved}</p>
      ) : (
        <SectionEmpty>{t("quality:risks.noDescription")}</SectionEmpty>
      )}
    </QualitySection>
  );
}

function RiskHistory({
  workspaceId,
  riskId,
}: {
  workspaceId: string;
  riskId: string;
}) {
  const { t } = useTranslation();
  const labels = useRiskLabels();
  const fields: Record<string, string> = {
    title: t("quality:risks.fields.title"),
    description: t("quality:risks.fields.description"),
    likelihood: t("quality:risks.fields.likelihood"),
    severity: t("quality:risks.fields.severity"),
    kind: t("quality:risks.fields.type"),
    status: t("quality:risks.fields.status"),
    owner: t("quality:record.owner"),
    ownerId: t("quality:record.owner"),
    reviewDate: t("quality:risks.fields.reviewDate"),
    target: t("quality:risks.fields.about"),
    targetType: t("quality:risks.fields.about"),
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={RECORD}
      recordId={riskId}
      describeField={(field) => fields[field] ?? null}
      describeValue={(field, value) =>
        field === "status"
          ? (labels.status[value as RiskStatus] ?? null)
          : field === "targetType"
            ? (labels.target[value as RiskTargetType] ?? null)
            : field === "kind"
              ? (labels.type[value as RiskKind] ?? null)
              : null
      }
    />
  );
}
