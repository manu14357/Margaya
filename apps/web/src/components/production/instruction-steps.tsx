import {
  ArrowDown,
  ArrowUp,
  CircleCheckBig,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { moveId } from "@/components/item-method/bom-lines-section";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  MetaLine,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { InstructionStep } from "@/fetchers/production/instructions";
import {
  useInstructionVersion,
  useStepMutations,
} from "@/hooks/queries/production/use-instructions";
import { toast } from "@/lib/toast";
import { InstructionStepDialog } from "./instruction-step-dialog";
import {
  StepMedia,
  StepText,
  StepVideo,
  useInstructionLabels,
  useLimits,
  useMediaPreview,
} from "./instruction-ui";

const MAX_STEPS = 100;

/** The steps of one version; a draft's can be written, moved and deleted. */
export function InstructionSteps({
  workspaceId,
  instructionId,
  versionId,
  editable,
}: {
  workspaceId: string;
  instructionId: string;
  versionId: string | null;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const version = useInstructionVersion(workspaceId, instructionId, versionId);
  const mutate = useStepMutations({
    workspaceId,
    instructionId,
    versionId: versionId ?? "",
  });
  const [dialog, setDialog] = useState<{ step: InstructionStep | null } | null>(
    null,
  );
  const [deleting, setDeleting] = useState<InstructionStep | null>(null);
  const steps = version.data?.steps ?? [];
  const ids = steps.map((step) => step.id);
  const onError = (caught: unknown) =>
    toast.error(errorText(caught, t("production:instructions.actions.failed")));

  const move = (step: InstructionStep, by: -1 | 1) => {
    const next = moveId(ids, step.id, by);
    if (next) mutate.reorder.mutate(next, { onError });
  };

  const full = steps.length >= MAX_STEPS;
  const add = (
    <Button
      size="sm"
      variant="outline"
      disabled={full}
      title={full ? t("production:instructions.steps.limit") : undefined}
      onClick={() => setDialog({ step: null })}
    >
      <Plus aria-hidden />
      {t("production:instructions.steps.add")}
    </Button>
  );

  return (
    <RecordSection
      id="instruction-steps"
      title={t("production:instructions.steps.title")}
      actions={
        steps.length > 0 && (
          <span className="text-muted-foreground text-sm">
            {t("production:instructions.stepCount", { count: steps.length })}
          </span>
        )
      }
    >
      {version.isPending ? (
        <RowsSkeleton rows={3} />
      ) : version.isError && !version.data ? (
        <LoadError onRetry={() => void version.refetch()} />
      ) : steps.length === 0 ? (
        <SectionEmpty>
          {editable
            ? t("production:instructions.steps.emptyEdit")
            : t("production:instructions.steps.empty")}
        </SectionEmpty>
      ) : (
        <ol className="flex flex-col gap-3">
          {steps.map((step, index) => (
            <StepCard
              key={step.id}
              step={step}
              number={index + 1}
              menu={
                editable && (
                  <StepMenu
                    title={step.title}
                    first={index === 0}
                    last={index === steps.length - 1}
                    busy={mutate.reorder.isPending}
                    onEdit={() => setDialog({ step })}
                    onMove={(by) => move(step, by)}
                    onDelete={() => setDeleting(step)}
                  />
                )
              }
            />
          ))}
        </ol>
      )}
      {editable && version.data && <div className="pt-1">{add}</div>}
      {editable && (
        <>
          <InstructionStepDialog
            workspaceId={workspaceId}
            instructionId={instructionId}
            state={dialog}
            onClose={() => setDialog(null)}
            pending={mutate.add.isPending || mutate.update.isPending}
            onSave={(step, input) =>
              step
                ? mutate.update.mutateAsync({ stepId: step.id, patch: input })
                : mutate.add.mutateAsync(input)
            }
          />
          <ConfirmDelete
            name={deleting?.title ?? ""}
            description={t("production:instructions.steps.removeDescription")}
            open={deleting !== null}
            onOpenChange={(open) => !open && setDeleting(null)}
            pending={mutate.remove.isPending}
            onConfirm={() =>
              deleting &&
              mutate.remove.mutate(deleting.id, {
                onSuccess: () => setDeleting(null),
                onError,
              })
            }
          />
        </>
      )}
    </RecordSection>
  );
}

function StepMenu({
  title,
  first,
  last,
  busy,
  onEdit,
  onMove,
  onDelete,
}: {
  title: string;
  first: boolean;
  last: boolean;
  busy: boolean;
  onEdit: () => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const actions = t("production:instructions.steps.actionsFor", { title });
  const edit = t("production:instructions.steps.edit", { title });
  return (
    <span className="-my-1 flex shrink-0 items-center">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={edit}
        title={edit}
        onClick={onEdit}
      >
        <Pencil aria-hidden />
      </Button>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={actions}
              title={actions}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem disabled={first || busy} onClick={() => onMove(-1)}>
            <ArrowUp aria-hidden />
            {t("production:instructions.steps.upAction")}
          </MenuItem>
          <MenuItem disabled={last || busy} onClick={() => onMove(1)}>
            <ArrowDown aria-hidden />
            {t("production:instructions.steps.downAction")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={onDelete}>
            <Trash2 aria-hidden />
            {t("production:instructions.steps.removeAction")}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </span>
  );
}

function StepCard({
  step,
  number,
  menu,
}: {
  step: InstructionStep;
  number: number;
  menu: React.ReactNode;
}) {
  const { t } = useTranslation();
  const preview = useMediaPreview(step.media);
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-3 sm:p-4">
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-xs tabular-nums"
        >
          {number}
        </span>
        <h3 className="min-w-0 flex-1 break-words font-medium text-sm leading-6">
          <span className="sr-only">
            {t("production:instructions.steps.number", { number })}:{" "}
          </span>
          {step.title}
        </h3>
        {menu}
      </div>
      <div className="flex min-w-0 flex-col gap-3 sm:ps-9">
        <StepText content={step.content} />
        {step.media.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {step.media.map((media) => (
              <li key={media.file.id} className="w-40 max-w-full space-y-1">
                <StepMedia
                  media={media}
                  title={step.title}
                  onOpen={() => preview.open(media.file.id)}
                  className="h-28 w-full border border-border bg-muted/40"
                />
                {media.caption && (
                  <p className="break-words text-muted-foreground text-xs">
                    {media.caption}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {step.videoUrl && (
          <StepVideo
            url={step.videoUrl}
            title={step.title}
            className="max-w-md"
          />
        )}
        <CheckLine step={step} />
      </div>
      {preview.dialog}
    </li>
  );
}

/** What has to be answered at the step, in one line. */
function CheckLine({ step }: { step: InstructionStep }) {
  const { t } = useTranslation();
  const labels = useInstructionLabels();
  const limits = useLimits();
  if (!step.checkKind && !step.required) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <CircleCheckBig
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
      {step.checkKind ? (
        <>
          <span className="min-w-0 break-words">
            {step.checkLabel ?? labels.check[step.checkKind]}
          </span>
          <MetaLine
            parts={[
              step.checkLabel && labels.check[step.checkKind],
              step.checkKind === "number" &&
                (limits(step) ?? step.unit ?? undefined),
              step.checkKind === "list" && step.options.join(", "),
            ]}
          />
          {step.required && (
            <Badge variant="outline" size="sm">
              {t("production:instructions.steps.required")}
            </Badge>
          )}
        </>
      ) : (
        <span className="text-muted-foreground">
          {t("production:instructions.steps.readRequired")}
        </span>
      )}
    </div>
  );
}
