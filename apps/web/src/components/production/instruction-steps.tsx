import {
  ArrowDown,
  ArrowUp,
  Box,
  CircleCheckBig,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TranslationToggle } from "@/components/ai/translate/translatable-content";
import { InstructionDraftButton } from "@/components/ai-plant/instruction-draft";
import { PlainLanguageButton } from "@/components/ai-plant/plain-language";
import { CheckThis } from "@/components/ai-plant/plant-ui";
import { useInstructionTranslation } from "@/components/ai-plant/use-instruction-translation";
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
import { resolveFileUrl } from "@/lib/file-preview";
import { toast } from "@/lib/toast";
import { InstructionModelDialog } from "./instruction-model-dialog";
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
const NO_STEPS: InstructionStep[] = [];

/** The steps of one version; a draft's can be written, moved and deleted. */
export function InstructionSteps({
  workspaceId,
  instructionId,
  versionId,
  item = null,
  editable,
}: {
  workspaceId: string;
  instructionId: string;
  versionId: string | null;
  /** What the instruction is about, to draft from its routing. */
  item?: { id: string; number: string; name: string } | null;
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
  const [modelling, setModelling] = useState<string | null>(null);
  const steps = version.data?.steps ?? NO_STEPS;
  const translation = useInstructionTranslation(
    workspaceId,
    instructionId,
    versionId,
    steps,
  );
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
      <TranslationToggle translation={translation.toggle} />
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
              {...translation.read(step)}
              number={index + 1}
              menu={
                editable && (
                  <StepMenu
                    title={step.title}
                    first={index === 0}
                    last={index === steps.length - 1}
                    busy={mutate.reorder.isPending}
                    onEdit={() => setDialog({ step })}
                    onModel={() => setModelling(step.id)}
                    onMove={(by) => move(step, by)}
                    onDelete={() => setDeleting(step)}
                  />
                )
              }
            />
          ))}
        </ol>
      )}
      {editable && version.data && versionId && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {add}
          {!full && (
            <InstructionDraftButton
              workspaceId={workspaceId}
              target={{
                kind: "draft",
                ref: { workspaceId, instructionId, versionId },
                item,
                stepIds: ids,
              }}
              label={t("ai:plant.instruction.moreButton")}
            />
          )}
          {steps.length > 0 && (
            <PlainLanguageButton
              versionRef={{ workspaceId, instructionId, versionId }}
            />
          )}
        </div>
      )}
      {editable && versionId && modelling && (
        <ModelDialogFor
          workspaceId={workspaceId}
          instructionId={instructionId}
          versionId={versionId}
          itemId={item?.id ?? null}
          steps={steps}
          stepId={modelling}
          onClose={() => setModelling(null)}
        />
      )}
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

/** The step may be gone meanwhile: deleted in another window. */
function ModelDialogFor({
  stepId,
  steps,
  ...props
}: Omit<Parameters<typeof InstructionModelDialog>[0], "step"> & {
  stepId: string;
}) {
  const step = steps.find((one) => one.id === stepId);
  return step ? (
    <InstructionModelDialog {...props} steps={steps} step={step} />
  ) : null;
}

function StepMenu({
  title,
  first,
  last,
  busy,
  onEdit,
  onModel,
  onMove,
  onDelete,
}: {
  title: string;
  first: boolean;
  last: boolean;
  busy: boolean;
  onEdit: () => void;
  onModel: () => void;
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
          <MenuItem onClick={onModel}>
            <Box aria-hidden />
            {t("production:instructions.model.menu")}
          </MenuItem>
          <MenuSeparator />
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
  numbersDiffer,
  number,
  menu,
}: {
  step: InstructionStep;
  /** Its translation has other numbers, so the original is shown. */
  numbersDiffer: boolean;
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
        {numbersDiffer && <CheckThis>{t("ai:plant.originalKept")}</CheckThis>}
        <StepText content={step.content} />
        {step.model && <ModelLine model={step.model} title={step.title} />}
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

/** The step's 3D view: its picture, or a line saying there is one. */
function ModelLine({
  model,
  title,
}: {
  model: NonNullable<InstructionStep["model"]>;
  title: string;
}) {
  const { t } = useTranslation();
  const still = model.still && resolveFileUrl(model.still.url);
  return (
    <div className="flex min-w-0 items-center gap-3 text-sm">
      {still ? (
        <img
          src={still}
          alt={t("production:instructions.model.still", { title })}
          className="h-20 w-28 shrink-0 rounded-md border border-border bg-muted/40 object-contain"
        />
      ) : (
        <Box aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 break-words text-muted-foreground">
        {t("production:instructions.model.summary", {
          file: model.file.fileName,
          count: model.shown.length,
        })}
      </span>
    </div>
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
