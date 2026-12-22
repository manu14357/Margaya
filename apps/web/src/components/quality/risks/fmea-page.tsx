import { Link, useNavigate } from "@tanstack/react-router";
import { Ellipsis, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FmeaProposals } from "@/components/ai-plant/fmea-proposals";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { MemberPicker } from "@/components/people/person-picker";
import { PurchaseItemPicker } from "@/components/purchasing/purchase-item-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  CreateFmeaRowInput,
  FmeaDetail,
  FmeaRow,
  UpdateFmeaInput,
} from "@/fetchers/quality/risks";
import {
  useAddFmeaRow,
  useDeleteFmea,
  useDeleteFmeaRow,
  useUpdateFmea,
  useUpdateFmeaRow,
} from "@/hooks/mutations/quality/use-risks-mutations";
import { useFmea } from "@/hooks/queries/quality/use-risks";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { OperationSelect } from "../operation-select";
import { errorText } from "../quality-states";
import {
  MetaLine,
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "../quality-ui";
import {
  EditableTitle,
  QualityBack,
  QualityRecordBody,
  QualityRecordFrame,
  QualityRecordHeader,
} from "../record-frame";
import { emptyRow, needsAction, type RowDraft, rowInput } from "./fmea-row";
import { useRiskLabels } from "./risk-ui";

const RECORD = "fmea";
const SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** An FMEA: how an item or an operation can fail, scored and acted on. */
export default function FmeaPage({
  workspaceId,
  fmeaId,
}: {
  workspaceId: string;
  fmeaId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <FmeaContent workspaceId={workspaceId} fmeaId={fmeaId} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Quality is off. */
function FmeaContent(props: { workspaceId: string; fmeaId: string }) {
  const { t } = useTranslation();
  const query = useFmea(props.workspaceId, props.fmeaId);
  const back = (
    <QualityBack
      workspaceId={props.workspaceId}
      tab="risks"
      label={t("quality:tabs.risks")}
    />
  );
  return (
    <QualityRecordFrame query={query} back={back}>
      {(fmea) => (
        <FmeaView workspaceId={props.workspaceId} fmea={fmea} back={back} />
      )}
    </QualityRecordFrame>
  );
}

function FmeaView({
  workspaceId,
  fmea,
  back,
}: {
  workspaceId: string;
  fmea: FmeaDetail;
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useRiskLabels();
  const can = useWorkspacePermission();
  const known = !can.isCheckingPermissions;
  const canEdit = known && can.canUpdateRisks();
  const canDelete = known && can.canDeleteRisks();
  const update = useUpdateFmea(workspaceId, fmea.id);
  const remove = useDeleteFmea(workspaceId, fmea.id);
  const removeRow = useDeleteFmeaRow(workspaceId, fmea.id);
  const [editing, setEditing] = useState<FmeaRow | "new" | null>(null);
  // A proposed row, filled into the form of a new one.
  const [proposed, setProposed] = useState<Partial<RowDraft> | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deletingRow, setDeletingRow] = useState<FmeaRow | null>(null);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));
  const save = (patch: UpdateFmeaInput) =>
    update.mutate(patch, { onError: failed });

  return (
    <>
      <PageTitle title={`${fmea.number} · ${fmea.title}`} />
      <WorkspaceLayout
        title={fmea.number}
        back={back}
        headerActions={
          <>
            {canEdit && (
              <Button
                size="xs"
                className="gap-1"
                data-tip="page.primary"
                aria-label={t("quality:fmea.addRow")}
                onClick={() => {
                  setProposed(null);
                  setEditing("new");
                }}
              >
                <Plus aria-hidden className="size-3" />
                <TopBarLabel className="hidden sm:inline">
                  {t("quality:fmea.addRow")}
                </TopBarLabel>
              </Button>
            )}
            {canDelete && (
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
                    {t("quality:fmea.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      >
        <QualityRecordBody
          header={
            <QualityRecordHeader
              number={fmea.number}
              chips={
                <span className="text-muted-foreground text-xs">
                  {labels.kind[fmea.kind]}
                </span>
              }
              title={
                <EditableTitle
                  value={fmea.title}
                  canEdit={canEdit}
                  label={t("quality:fmea.fields.title")}
                  onSave={(title) => save({ title })}
                />
              }
            />
          }
          properties={
            <FmeaProperties
              workspaceId={workspaceId}
              fmea={fmea}
              canEdit={canEdit}
              onSave={save}
            />
          }
        >
          <QualitySection
            id="fmea-rows"
            title={t("quality:fmea.rows")}
            badge={
              fmea.rows.length > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {fmea.rows.length}
                </span>
              ) : undefined
            }
          >
            <div data-tip="quality.fmea.rows">
              {fmea.rows.length === 0 ? (
                <SectionEmpty>{t("quality:fmea.noRows")}</SectionEmpty>
              ) : (
                <SectionList>
                  {fmea.rows.map((row) => (
                    <FailureModeRow
                      key={row.id}
                      row={row}
                      onEdit={canEdit ? () => setEditing(row) : undefined}
                      onDelete={canEdit ? () => setDeletingRow(row) : undefined}
                    />
                  ))}
                </SectionList>
              )}
            </div>
          </QualitySection>
          {canEdit && (
            <FmeaProposals
              fmeaId={fmea.id}
              taken={fmea.rows.map((row) => row.failureMode)}
              onTake={({ basis, confidence, ...row }) => {
                setProposed(row);
                setEditing("new");
              }}
            />
          )}
          <RecordTasksPanel
            workspaceId={workspaceId}
            recordType={RECORD}
            recordId={fmea.id}
            canEdit={canEdit}
            defaultTaskTitle={`${fmea.number}: `}
          />
          <FmeaHistory workspaceId={workspaceId} fmeaId={fmea.id} />
        </QualityRecordBody>
      </WorkspaceLayout>
      {canEdit && (
        <RowDialog
          workspaceId={workspaceId}
          fmeaId={fmea.id}
          row={editing}
          proposed={proposed}
          onClose={() => setEditing(null)}
          onAdded={(row) => {
            if (!proposed) return;
            toast.success(t("ai:plant.fmea.added"), {
              action: {
                label: t("ai:plant.undo"),
                onClick: () => removeRow.mutate(row.id, { onError: failed }),
              },
            });
          }}
        />
      )}
      <ConfirmDelete
        name={deletingRow?.failureMode ?? ""}
        description={t("quality:fmea.deleteRowDescription")}
        open={deletingRow !== null}
        onOpenChange={(open) => !open && setDeletingRow(null)}
        pending={removeRow.isPending}
        onConfirm={() =>
          deletingRow &&
          removeRow.mutate(deletingRow.id, {
            onSuccess: () => setDeletingRow(null),
            onError: failed,
          })
        }
      />
      <ConfirmDelete
        name={fmea.number}
        description={t("quality:fmea.deleteDescription")}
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

/** One way it can fail: the words, the three scores and the RPN. */
function FailureModeRow({
  row,
  onEdit,
  onDelete,
}: {
  row: FmeaRow;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const current = row.revisedRpn ?? row.rpn;
  const urgent = needsAction(row.revisedSeverity ?? row.severity, current);
  const lines: [string, string | null][] = [
    [t("quality:fmea.fields.effect"), row.effect],
    [t("quality:fmea.fields.cause"), row.cause],
    [t("quality:fmea.fields.controls"), row.currentControls],
    [t("quality:fmea.fields.action"), row.recommendedAction],
  ];
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-4">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-words font-medium text-[13px]">{row.failureMode}</p>
        <dl className="space-y-0.5">
          {lines.map(
            ([label, text]) =>
              text && (
                <div key={label} className="flex flex-wrap gap-x-1.5 text-sm">
                  <dt className="text-muted-foreground">{label}:</dt>
                  <dd className="min-w-0 whitespace-pre-wrap break-words">
                    {text}
                  </dd>
                </div>
              ),
          )}
        </dl>
      </div>
      <div className="flex shrink-0 items-start gap-2">
        <div className="flex flex-1 flex-col items-start gap-1 sm:items-end">
          <Badge
            variant={urgent ? "error" : "outline"}
            className="gap-1 tabular-nums"
          >
            {urgent && <TriangleAlert aria-hidden className="size-3" />}
            {t("quality:fmea.rpn", { value: current })}
            {urgent && (
              <span className="sr-only">{t("quality:fmea.needsAction")}</span>
            )}
          </Badge>
          <MetaLine
            className="tabular-nums"
            parts={[
              t("quality:fmea.scores", {
                severity: row.severity,
                occurrence: row.occurrence,
                detection: row.detection,
              }),
              row.revisedRpn !== null &&
                t("quality:fmea.before", { value: row.rpn }),
            ]}
          />
        </div>
        {onEdit && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("quality:fmea.editRow", { name: row.failureMode })}
            onClick={onEdit}
          >
            <Pencil aria-hidden />
          </Button>
        )}
        {onDelete && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("quality:fmea.deleteRow", { name: row.failureMode })}
            onClick={onDelete}
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
    </li>
  );
}

function FmeaProperties({
  workspaceId,
  fmea,
  canEdit,
  onSave,
}: {
  workspaceId: string;
  fmea: FmeaDetail;
  canEdit: boolean;
  onSave: (patch: UpdateFmeaInput) => void;
}) {
  const { t } = useTranslation();
  const labels = useRiskLabels();
  const ids = { kind: useId(), item: useId(), op: useId(), owner: useId() };
  const [changingItem, setChangingItem] = useState(false);
  return (
    <PropertyPanel title={t("quality:record.details")}>
      <PropertyRow label={t("quality:fmea.fields.kind")} htmlFor={ids.kind}>
        {canEdit ? (
          <Select
            value={fmea.kind}
            onValueChange={(next) =>
              next && onSave({ kind: next as FmeaDetail["kind"] })
            }
          >
            <SelectTrigger
              id={ids.kind}
              size="sm"
              className="h-8 w-full min-w-0 text-sm sm:h-7"
            >
              <SelectValue>{labels.kind[fmea.kind]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(["process", "design"] as const).map((value) => (
                <SelectItem key={value} value={value}>
                  {labels.kind[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-[13px]">{labels.kind[fmea.kind]}</span>
        )}
      </PropertyRow>
      <PropertyRow label={t("quality:fmea.fields.item")} htmlFor={ids.item}>
        {fmea.item && !changingItem && (
          <Link
            to="/dashboard/workspace/$workspaceId/items/item/$itemId"
            params={{ workspaceId, itemId: fmea.item.id }}
            className="min-w-0 break-words rounded-sm text-[13px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {fmea.item.number} · {fmea.item.name}
          </Link>
        )}
        {canEdit &&
          (changingItem || !fmea.item ? (
            <PurchaseItemPicker
              id={ids.item}
              className="w-full"
              workspaceId={workspaceId}
              value={null}
              onChange={(item) => {
                setChangingItem(false);
                onSave({ itemId: item.id, operationId: null });
              }}
            />
          ) : (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("quality:fmea.changeItem")}
              title={t("quality:fmea.changeItem")}
              onClick={() => setChangingItem(true)}
            >
              <Pencil aria-hidden />
            </Button>
          ))}
        {!canEdit && !fmea.item && <span className="text-[13px]">–</span>}
      </PropertyRow>
      {fmea.item && fmea.kind === "process" && (
        <PropertyRow label={t("quality:record.operation")} htmlFor={ids.op}>
          {canEdit ? (
            <OperationSelect
              id={ids.op}
              workspaceId={workspaceId}
              itemId={fmea.item.id}
              value={fmea.operation?.id ?? null}
              onChange={(operationId) => onSave({ operationId })}
              noneLabel={t("quality:record.wholeItem")}
            />
          ) : (
            <span className="text-[13px]">
              {fmea.operation?.name ?? t("quality:record.wholeItem")}
            </span>
          )}
        </PropertyRow>
      )}
      <PropertyRow label={t("quality:record.owner")} htmlFor={ids.owner}>
        {canEdit ? (
          <MemberPicker
            id={ids.owner}
            size="sm"
            className="w-full"
            workspaceId={workspaceId}
            value={fmea.owner?.id ?? null}
            noneLabel={t("quality:record.noOwner")}
            onChange={(ownerId) => onSave({ ownerId })}
          />
        ) : (
          <span className="text-[13px]">
            {fmea.owner?.name ?? t("quality:record.noOwner")}
          </span>
        )}
      </PropertyRow>
      {fmea.topRpn !== null && (
        <PropertyRow label={t("quality:fmea.highest")}>
          <span className="text-[13px] tabular-nums">{fmea.topRpn}</span>
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}

function RowDialog({
  workspaceId,
  fmeaId,
  row,
  proposed,
  onClose,
  onAdded,
}: {
  workspaceId: string;
  fmeaId: string;
  row: FmeaRow | "new" | null;
  /** What a new row starts with. */
  proposed: Partial<RowDraft> | null;
  onClose: () => void;
  onAdded: (row: FmeaRow) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const add = useAddFmeaRow(workspaceId, fmeaId);
  const update = useUpdateFmeaRow(workspaceId, fmeaId);
  const [draft, setDraft] = useState<RowDraft>(emptyRow());
  useEffect(() => {
    if (row) setDraft({ ...emptyRow(), ...(row === "new" ? proposed : row) });
  }, [row, proposed]);
  const set = (patch: Partial<RowDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const done = {
    onSuccess: onClose,
    onError: (caught: unknown) =>
      toast.error(errorText(caught, t("quality:toast.saveError"))),
  };
  const texts = [
    ["effect", t("quality:fmea.fields.effect")],
    ["cause", t("quality:fmea.fields.cause")],
    ["currentControls", t("quality:fmea.fields.controls")],
    ["recommendedAction", t("quality:fmea.fields.action")],
  ] as const;
  const now = [
    ["severity", t("quality:fmea.fields.severity")],
    ["occurrence", t("quality:fmea.fields.occurrence")],
    ["detection", t("quality:fmea.fields.detection")],
  ] as const;
  const after = [
    ["revisedSeverity", t("quality:fmea.fields.severity")],
    ["revisedOccurrence", t("quality:fmea.fields.occurrence")],
    ["revisedDetection", t("quality:fmea.fields.detection")],
  ] as const;
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft.failureMode.trim()) return;
            const body: CreateFmeaRowInput = rowInput(draft);
            if (row === "new")
              add.mutate(body, {
                ...done,
                onSuccess: ({ rows }) => {
                  onClose();
                  const last = rows.at(-1);
                  if (last) onAdded(last);
                },
              });
            else if (row) update.mutate({ rowId: row.id, ...body }, done);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {row === "new"
                ? t("quality:fmea.addRow")
                : t("quality:fmea.editRowTitle")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={`${base}-mode`}>
                {t("quality:fmea.fields.failureMode")}
              </Label>
              <Input
                id={`${base}-mode`}
                value={draft.failureMode}
                maxLength={500}
                autoFocus
                onChange={(event) => set({ failureMode: event.target.value })}
              />
            </div>
            {texts.map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={`${base}-${key}`}>{label}</Label>
                <Textarea
                  id={`${base}-${key}`}
                  rows={2}
                  maxLength={1000}
                  value={draft[key] ?? ""}
                  onChange={(event) => set({ [key]: event.target.value })}
                />
              </div>
            ))}
            <ScoreFields
              legend={t("quality:fmea.scoresNow")}
              hint={t("quality:fmea.scoresHint")}
              fields={now}
              base={base}
              draft={draft}
              onChange={set}
            />
            <ScoreFields
              legend={t("quality:fmea.scoresAfter")}
              hint={t("quality:fmea.scoresAfterHint")}
              fields={after}
              base={base}
              draft={draft}
              onChange={set}
              optional
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!draft.failureMode.trim()}
              loading={add.isPending || update.isPending}
            >
              {t("quality:record.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type ScoreKey =
  | "severity"
  | "occurrence"
  | "detection"
  | "revisedSeverity"
  | "revisedOccurrence"
  | "revisedDetection";

/** Three scores from 1 to 10; the ones after the actions may stay empty. */
function ScoreFields({
  legend,
  hint,
  fields,
  base,
  draft,
  onChange,
  optional = false,
}: {
  legend: string;
  hint: string;
  fields: readonly (readonly [ScoreKey, string])[];
  base: string;
  draft: RowDraft;
  onChange: (patch: Partial<RowDraft>) => void;
  optional?: boolean;
}) {
  return (
    <fieldset className="min-w-0 space-y-2 sm:col-span-2">
      <legend className="font-medium text-sm">{legend}</legend>
      <p className="text-muted-foreground text-xs">{hint}</p>
      <div className="grid grid-cols-3 gap-3">
        {fields.map(([key, label]) => (
          <div key={key} className="min-w-0 space-y-1.5">
            <Label htmlFor={`${base}-${key}`} className="text-xs">
              {label}
            </Label>
            <Select
              value={draft[key] === null ? "none" : String(draft[key])}
              onValueChange={(next) =>
                next &&
                onChange({
                  [key]: next === "none" ? null : Number(next),
                })
              }
            >
              <SelectTrigger id={`${base}-${key}`} className="min-w-0">
                <SelectValue>{draft[key] ?? "–"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {optional && <SelectItem value="none">–</SelectItem>}
                {SCORES.map((score) => (
                  <SelectItem key={score} value={String(score)}>
                    {score}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

function FmeaHistory({
  workspaceId,
  fmeaId,
}: {
  workspaceId: string;
  fmeaId: string;
}) {
  const { t } = useTranslation();
  const actions: Record<string, string> = {
    row_added: t("quality:fmea.history.rowAdded"),
    row_updated: t("quality:fmea.history.rowUpdated"),
    row_removed: t("quality:fmea.history.rowRemoved"),
  };
  const fields: Record<string, string> = {
    title: t("quality:fmea.fields.title"),
    kind: t("quality:fmea.fields.kind"),
    owner: t("quality:record.owner"),
    ownerId: t("quality:record.owner"),
    item: t("quality:fmea.fields.item"),
    itemId: t("quality:fmea.fields.item"),
    operation: t("quality:record.operation"),
    operationId: t("quality:record.operation"),
    rows: t("quality:fmea.rows"),
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={RECORD}
      recordId={fmeaId}
      describeAction={(action) => actions[action] ?? null}
      describeField={(field) => fields[field] ?? null}
    />
  );
}
