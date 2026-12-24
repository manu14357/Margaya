import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ImagePlus, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import CaptureThumbnails from "@/components/ai/capture/capture-thumbnails";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { errorText } from "@/components/maintenance/maintenance-common";
import {
  ItemField,
  type ItemOption,
} from "@/components/production/instruction-form-dialog";
import {
  StepText,
  useInstructionLabels,
  useLimits,
} from "@/components/production/instruction-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  type DraftedStep,
  draftInstruction,
  type InstructionDraft,
} from "@/fetchers/ai/plant";
import {
  createInstruction,
  deleteInstruction,
  type VersionRef,
} from "@/fetchers/production/instructions";
import {
  CAPTURE_IMAGE_ACCEPT,
  type CaptureImage,
  imageFilesOf,
  MAX_CAPTURE_IMAGES,
  prepareCaptureImage,
  releaseCaptureImages,
} from "@/lib/ai/capture-media";
import { addDraftedSteps, removeSteps } from "@/lib/ai/plant-drafts";
import { toast } from "@/lib/toast";
import {
  AskButton,
  AskProblem,
  Basis,
  CheckThis,
  Unsure,
  Working,
} from "./plant-ui";

const MAX_TEXT = 20_000;

type Target =
  /** Starts a new work instruction, as a draft. */
  | { kind: "new" }
  /** Adds what is missing to a draft that is being written. */
  | {
      kind: "draft";
      ref: VersionRef;
      item: ItemOption | null;
      stepIds: readonly string[];
    };

type InstructionDraftProps = {
  workspaceId: string;
  target: Target;
  label: string;
};

/**
 * "Draft with AI" for a work instruction: from an item's routing, a text or
 * photos. The person picks which steps to keep; those are saved as an
 * ordinary draft, which somebody still has to publish.
 */
export function InstructionDraftButton(props: InstructionDraftProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <AskButton
        app="production"
        label={props.label}
        onClick={() => setOpen(true)}
      />
      {open && (
        <InstructionDraftDialog {...props} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export function InstructionDraftDialog({
  workspaceId,
  target,
  onClose,
}: InstructionDraftProps & { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locale = useAiLocale();
  const id = useId();
  const [item, setItem] = useState<ItemOption | null>(
    target.kind === "draft" ? target.item : null,
  );
  const [text, setText] = useState("");
  const [images, setImages] = useState<CaptureImage[]>([]);
  const [name, setName] = useState("");
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const held = useRef(images);
  held.current = images;
  // Object URLs of the thumbnails go with the dialog.
  useEffect(() => () => releaseCaptureImages(held.current), []);

  const refresh = () =>
    void queryClient.invalidateQueries({
      queryKey: ["production", workspaceId],
    });
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("ai:plant.instruction.saveFailed")));

  const draft = useMutation({
    networkMode: "always",
    mutationFn: () =>
      draftInstruction(workspaceId, {
        ...(item ? { itemId: item.id } : {}),
        ...(text.trim() ? { text: text.trim() } : {}),
        images: images.map(({ mediaType, data }) => ({ mediaType, data })),
        ...(target.kind === "draft"
          ? {
              draft: {
                instructionId: target.ref.instructionId,
                versionId: target.ref.versionId,
              },
            }
          : {}),
        locale,
      }),
    onSuccess: (result) => {
      setName(result.name);
      // A step with a number nobody gave starts unticked.
      setLeft(
        new Set(
          result.steps.flatMap((step, index) =>
            step.unknownNumbers.length > 0 ? [index] : [],
          ),
        ),
      );
    },
  });
  const steps = draft.data?.steps ?? [];
  const kept = steps.filter((_, index) => !left.has(index));

  const written = useRef(false);
  const addTo = async (ref: VersionRef, stepIds: readonly string[]) => {
    const added: string[] = [];
    const undo = () =>
      removeSteps(ref, added)
        .then(() => toast.success(t("ai:plant.undone")))
        .catch(failed)
        .finally(refresh);
    try {
      await addDraftedSteps(ref, stepIds, kept, images, added);
    } finally {
      written.current = added.length > 0;
      refresh();
    }
    toast.success(t("ai:plant.instruction.added", { count: added.length }), {
      action: { label: t("ai:plant.undo"), onClick: () => void undo() },
    });
  };

  const create = async () => {
    const made = await createInstruction(workspaceId, {
      name: name.trim(),
      description: draft.data?.description || null,
      itemId: draft.data?.itemId ?? null,
    });
    written.current = true;
    const ref = { workspaceId, instructionId: made.id };
    const open = () =>
      void navigate({
        to: "/dashboard/workspace/$workspaceId/production/instructions/$instructionId",
        params: ref,
      });
    const undo = () =>
      deleteInstruction(ref)
        .then(() => {
          toast.success(t("ai:plant.undone"));
          void navigate({
            to: "/dashboard/workspace/$workspaceId/production",
            params: { workspaceId },
            search: { tab: "instructions" },
          });
        })
        .catch(failed)
        .finally(refresh);
    try {
      if (!made.draft) throw new Error("The new instruction has no draft");
      await addDraftedSteps(
        { ...ref, versionId: made.draft.id },
        [],
        kept,
        images,
      );
    } finally {
      // The instruction is there with what was added: show it either way.
      refresh();
      open();
    }
    toast.success(t("ai:plant.instruction.created", { number: made.number }), {
      action: { label: t("ai:plant.undo"), onClick: () => void undo() },
    });
  };

  const save = useMutation({
    mutationFn: () =>
      target.kind === "new" ? create() : addTo(target.ref, target.stepIds),
    onSuccess: onClose,
    onError: (caught) => {
      failed(caught);
      // With nothing written yet the checked steps stay here to try again.
      if (written.current) onClose();
    },
  });

  const addImages = async (files: File[]) => {
    const room = MAX_CAPTURE_IMAGES - images.length;
    if (files.length > room) {
      toast.warning(t("ai:capture.tooMany", { count: MAX_CAPTURE_IMAGES }));
    }
    const added: CaptureImage[] = [];
    for (const [index, file] of files.slice(0, Math.max(0, room)).entries()) {
      try {
        added.push(await prepareCaptureImage(file, images.length + index));
      } catch {
        toast.error(t("ai:capture.mediaErrors.unreadable"));
      }
    }
    setImages((current) => [...current, ...added]);
  };

  const reviewing = draft.data !== undefined && !draft.isPending;
  const canDraft = Boolean(item || text.trim() || images.length > 0);

  return (
    <Dialog open onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            {target.kind === "new"
              ? t("ai:plant.instruction.title")
              : t("ai:plant.instruction.moreTitle")}
          </DialogTitle>
          <DialogDescription>
            {reviewing
              ? t("ai:plant.instruction.review")
              : t("ai:plant.instruction.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {reviewing ? (
            <DraftReview
              draft={draft.data}
              images={images}
              left={left}
              onToggle={(index, keep) =>
                setLeft((current) => {
                  const next = new Set(current);
                  if (keep) next.delete(index);
                  else next.add(index);
                  return next;
                })
              }
              name={target.kind === "new" ? name : null}
              onName={setName}
            />
          ) : (
            <fieldset disabled={draft.isPending} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-item`}>
                  {t("ai:plant.instruction.item")}
                </Label>
                <ItemField
                  id={`${id}-item`}
                  workspaceId={workspaceId}
                  value={item}
                  onChange={setItem}
                />
                <p className="text-muted-foreground text-xs">
                  {t("ai:plant.instruction.itemHint")}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-text`}>
                  {t("ai:plant.instruction.text")}
                </Label>
                <Textarea
                  id={`${id}-text`}
                  value={text}
                  maxLength={MAX_TEXT}
                  className="min-h-28"
                  placeholder={t("ai:plant.instruction.textPlaceholder")}
                  onChange={(event) => setText(event.target.value)}
                  onPaste={(event) => {
                    const files = imageFilesOf(event.clipboardData);
                    if (files.length === 0) return;
                    event.preventDefault();
                    void addImages(files);
                  }}
                />
              </div>
              <PhotoField
                images={images}
                onAdd={(files) => void addImages(files)}
                onRemove={(gone) => {
                  releaseCaptureImages(
                    images.filter((image) => image.id === gone),
                  );
                  setImages(images.filter((image) => image.id !== gone));
                }}
              />
              {draft.isPending ? (
                <Working label={t("ai:plant.instruction.drafting")} />
              ) : draft.isError ? (
                <AskProblem error={draft.error} />
              ) : null}
            </fieldset>
          )}
        </DialogPanel>
        <DialogFooter>
          {reviewing ? (
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={save.isPending}
                onClick={() => draft.reset()}
              >
                {t("ai:plant.back")}
              </Button>
              <Button
                type="button"
                loading={save.isPending}
                disabled={
                  kept.length === 0 || (target.kind === "new" && !name.trim())
                }
                onClick={() => save.mutate()}
              >
                {target.kind === "new"
                  ? t("ai:plant.instruction.create")
                  : t("ai:plant.instruction.add", { count: kept.length })}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={onClose}>
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="button"
                loading={draft.isPending}
                disabled={!canDraft}
                onClick={() => draft.mutate()}
              >
                {t("ai:plant.instruction.draft")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PhotoField({
  images,
  onAdd,
  onRemove,
}: {
  images: readonly CaptureImage[];
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={images.length >= MAX_CAPTURE_IMAGES}
        onClick={() => input.current?.click()}
      >
        <ImagePlus aria-hidden />
        {t("ai:plant.instruction.photos")}
      </Button>
      <input
        ref={input}
        type="file"
        accept={CAPTURE_IMAGE_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          onAdd(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <CaptureThumbnails
        images={images}
        onRemove={onRemove}
        removeLabel={(name) => t("ai:capture.remove", { name })}
      />
    </div>
  );
}

function DraftReview({
  draft,
  images,
  left,
  onToggle,
  name,
  onName,
}: {
  draft: InstructionDraft;
  images: readonly CaptureImage[];
  left: ReadonlySet<number>;
  onToggle: (index: number, keep: boolean) => void;
  /** Null when the steps go into a draft that has its name. */
  name: string | null;
  onName: (name: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      {name !== null && (
        <div className="space-y-1.5">
          <Label htmlFor={id}>{t("production:instructions.form.name")}</Label>
          <Input
            id={id}
            value={name}
            maxLength={200}
            onChange={(event) => onName(event.target.value)}
          />
        </div>
      )}
      {draft.gaps.length > 0 && (
        <div className="space-y-1 rounded-md border border-dashed px-3 py-2">
          <h3 className="font-medium text-xs">{t("ai:plant.gaps")}</h3>
          <ul className="list-disc space-y-0.5 ps-4 text-muted-foreground text-xs">
            {draft.gaps.map((gap) => (
              <li key={gap} className="break-words">
                {gap}
              </li>
            ))}
          </ul>
        </div>
      )}
      {draft.steps.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("ai:plant.instruction.none")}
        </p>
      ) : (
        <ol className="space-y-2">
          {draft.steps.map((step, index) => (
            <StepProposal
              // The answer never changes while it is shown.
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
              key={index}
              step={step}
              image={step.photo === null ? undefined : images[step.photo - 1]}
              keep={!left.has(index)}
              onKeep={(keep) => onToggle(index, keep)}
            />
          ))}
        </ol>
      )}
      <p className="text-muted-foreground text-xs">
        {t("ai:writing.preview.note")}
      </p>
    </>
  );
}

function StepProposal({
  step,
  image,
  keep,
  onKeep,
}: {
  step: DraftedStep;
  image: CaptureImage | undefined;
  keep: boolean;
  onKeep: (keep: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useInstructionLabels();
  const limits = useLimits();
  const id = useId();
  return (
    <li className="flex min-w-0 items-start gap-3 rounded-lg border bg-card p-3">
      <Checkbox
        id={id}
        checked={keep}
        onCheckedChange={(next) => onKeep(next === true)}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Label htmlFor={id} className="min-w-0 break-words">
            {step.title}
          </Label>
          <Unsure confidence={step.confidence} />
        </div>
        <StepText content={step.content} />
        {image && (
          <img
            src={image.url}
            alt={image.name}
            className="h-20 max-w-full rounded-md border object-cover"
          />
        )}
        {step.checkKind && (
          <p className="flex flex-wrap items-center gap-1.5 text-xs">
            <Badge variant="outline">{labels.check[step.checkKind]}</Badge>
            {[step.checkLabel, limits(step), step.options.join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {step.unknownNumbers.length > 0 && (
          <CheckThis>
            {t("ai:plant.unknownNumbers", {
              numbers: step.unknownNumbers.join(", "),
            })}
          </CheckThis>
        )}
        <Basis ids={[step.source]} />
      </div>
    </li>
  );
}
