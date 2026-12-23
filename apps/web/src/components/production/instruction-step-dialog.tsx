import { FileTypeIcon } from "@margaya/file-preview";
import { ArrowUp, FolderOpen, Upload, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import CommentEditor from "@/components/activity/comment-editor";
import { COMPOSER_CLASS } from "@/components/comment-thread/thread-composer";
import { parseOptions } from "@/components/item-method/operations-section";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import TaskAttachmentDropZone from "@/components/task/task-attachment-drop-zone";
import { Button } from "@/components/ui/button";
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
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  InstructionStep,
  InstructionStepInput,
} from "@/fetchers/production/instructions";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { useUploadRecordFile } from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { resolveFileUrl } from "@/lib/file-preview";
import { isPictureFile } from "@/lib/record-files/preview";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { uploadFilesWithProgress } from "@/lib/upload-files";
import {
  CHECK_KINDS,
  type CheckKind,
  useInstructionLabels,
} from "./instruction-ui";

const MAX_MEDIA = 12;

type Media = { file: RecordFile; caption: string };
type StepForm = {
  title: string;
  content: string;
  media: Media[];
  videoUrl: string;
  checkKind: CheckKind | null;
  checkLabel: string;
  required: boolean;
  min: string;
  max: string;
  unit: string;
  options: string;
};

function initial(step: InstructionStep | null): StepForm {
  return {
    title: step?.title ?? "",
    content: step?.content ?? "",
    media:
      step?.media.map(({ file, caption }) => ({
        file,
        caption: caption ?? "",
      })) ?? [],
    videoUrl: step?.videoUrl ?? "",
    checkKind: step?.checkKind ?? null,
    checkLabel: step?.checkLabel ?? "",
    required: step?.required ?? false,
    min: step?.min ?? "",
    max: step?.max ?? "",
    unit: step?.unit ?? "",
    options: step?.options.join("\n") ?? "",
  };
}

/** The whole step as the API takes it; what a check doesn't use goes out. */
export function stepInput(form: StepForm): InstructionStepInput {
  const number = form.checkKind === "number";
  return {
    title: form.title.trim(),
    content: form.content,
    media: form.media.map(({ file, caption }) => ({
      fileId: file.id,
      caption: caption.trim() || null,
    })),
    videoUrl: form.videoUrl.trim() || null,
    checkKind: form.checkKind,
    checkLabel: form.checkKind ? form.checkLabel.trim() || null : null,
    required: form.required,
    min: number ? typedDecimal(form.min) || null : null,
    max: number ? typedDecimal(form.max) || null : null,
    unit: number ? form.unit.trim() || null : null,
    options: form.checkKind === "list" ? parseOptions(form.options) : [],
  };
}

const isWebAddress = (value: string) => /^https?:\/\/[^\s/]+/i.test(value);

type StepDialogProps = {
  workspaceId: string;
  instructionId: string;
  state: { step: InstructionStep | null } | null;
  onClose: () => void;
  pending: boolean;
  /** Rejects when it couldn't be saved: the dialog stays open. */
  onSave: (
    step: InstructionStep | null,
    input: InstructionStepInput,
  ) => Promise<unknown>;
};

/** Writes one step of a draft: text, pictures, a video and a check. */
export function InstructionStepDialog(props: StepDialogProps) {
  const { state, onClose } = props;
  // "Save and add another" starts the form afresh.
  const [round, setRound] = useState(0);
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {state && (
          <StepFields
            key={`${state.step?.id ?? "new"}-${round}`}
            {...props}
            step={state.step}
            onAnother={() => setRound((current) => current + 1)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function StepFields({
  workspaceId,
  instructionId,
  step,
  onClose,
  onAnother,
  pending,
  onSave,
}: StepDialogProps & {
  step: InstructionStep | null;
  onAnother: () => void;
}) {
  const { t } = useTranslation();
  const labels = useInstructionLabels();
  const id = useId();
  const [form, setForm] = useState(() => initial(step));
  const [uploading, setUploading] = useState(false);
  const set = <Key extends keyof StepForm>(key: Key, value: StepForm[Key]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const video = form.videoUrl.trim();
  const videoInvalid = video !== "" && !isWebAddress(video);
  const ready =
    form.title.trim() !== "" &&
    !videoInvalid &&
    !uploading &&
    (form.checkKind !== "list" || parseOptions(form.options).length >= 2);

  const save = async (another: boolean) => {
    if (!ready) return;
    try {
      await onSave(step, stepInput(form));
      if (another) onAnother();
      else onClose();
    } catch (caught) {
      toast.error(
        errorText(caught, t("production:instructions.form.saveFailed")),
      );
    }
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void save(false);
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {step
            ? t("production:instructions.stepDialog.editTitle")
            : t("production:instructions.stepDialog.addTitle")}
        </DialogTitle>
        <DialogDescription>
          {t("production:instructions.stepDialog.description")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-5">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-title`}>
            {t("production:instructions.stepDialog.title")}
          </Label>
          <Input
            id={`${id}-title`}
            required
            autoFocus
            maxLength={200}
            value={form.title}
            onChange={(event) => set("title", event.target.value)}
          />
        </div>
        <fieldset className="min-w-0 space-y-1.5">
          <legend className="font-medium text-sm">
            {t("production:instructions.stepDialog.content")}
          </legend>
          <div className="rounded-lg border border-input bg-background focus-within:border-ring">
            <CommentEditor
              value={form.content}
              onChange={(content) => set("content", content)}
              placeholder={t(
                "production:instructions.stepDialog.contentPlaceholder",
              )}
              className={COMPOSER_CLASS}
              allowFileUploads={false}
              showQuickAttachButton={false}
              slashMenuPosition="fixed"
            />
          </div>
        </fieldset>
        <MediaField
          workspaceId={workspaceId}
          instructionId={instructionId}
          media={form.media}
          onChange={(change) =>
            setForm((current) => ({ ...current, media: change(current.media) }))
          }
          uploading={uploading}
          onUploading={setUploading}
        />
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-video`}>
            {t("production:instructions.stepDialog.video")}
          </Label>
          <Input
            id={`${id}-video`}
            type="url"
            inputMode="url"
            maxLength={2000}
            placeholder="https://"
            aria-invalid={videoInvalid || undefined}
            aria-describedby={`${id}-video-hint`}
            value={form.videoUrl}
            onChange={(event) => set("videoUrl", event.target.value)}
          />
          <p
            id={`${id}-video-hint`}
            className={
              videoInvalid
                ? "text-destructive-foreground text-xs"
                : "text-muted-foreground text-xs"
            }
          >
            {videoInvalid
              ? t("production:instructions.stepDialog.videoInvalid")
              : t("production:instructions.stepDialog.videoHint")}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-check`}>
              {t("production:instructions.stepDialog.check")}
            </Label>
            <OptionSelect
              id={`${id}-check`}
              value={form.checkKind}
              noneLabel={t("production:instructions.stepDialog.checkNone")}
              options={CHECK_KINDS.map((kind) => ({
                value: kind,
                label: labels.check[kind],
              }))}
              onChange={(next) => {
                const kind = CHECK_KINDS.find((known) => known === next);
                setForm((current) => ({
                  ...current,
                  checkKind: kind ?? null,
                  // Choosing a check usually means it has to be answered.
                  required:
                    current.checkKind === null && kind
                      ? true
                      : current.required,
                }));
              }}
            />
          </div>
          {form.checkKind && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-label`}>
                {t("production:instructions.stepDialog.checkLabel")}
              </Label>
              <Input
                id={`${id}-label`}
                maxLength={200}
                placeholder={t(
                  "production:instructions.stepDialog.checkLabelPlaceholder",
                )}
                value={form.checkLabel}
                onChange={(event) => set("checkLabel", event.target.value)}
              />
            </div>
          )}
        </div>
        {form.checkKind === "number" && (
          <div className="grid grid-cols-3 gap-3">
            {(["min", "max", "unit"] as const).map((field) => (
              <div key={field} className="min-w-0 space-y-1.5">
                <Label htmlFor={`${id}-${field}`}>
                  {field === "min"
                    ? t("production:instructions.stepDialog.min")
                    : field === "max"
                      ? t("production:instructions.stepDialog.max")
                      : t("production:instructions.stepDialog.unit")}
                </Label>
                <Input
                  id={`${id}-${field}`}
                  inputMode={field === "unit" ? "text" : "decimal"}
                  maxLength={field === "unit" ? 40 : 20}
                  value={form[field]}
                  onChange={(event) => set(field, event.target.value)}
                />
              </div>
            ))}
          </div>
        )}
        {form.checkKind === "list" && (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-options`}>
              {t("production:instructions.stepDialog.options")}
            </Label>
            <Textarea
              id={`${id}-options`}
              value={form.options}
              onChange={(event) => set("options", event.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              {t("production:instructions.stepDialog.optionsHint")}
            </p>
          </div>
        )}
        <div className="space-y-1">
          <label
            className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
            htmlFor={`${id}-required`}
          >
            <Switch
              id={`${id}-required`}
              checked={form.required}
              onCheckedChange={(checked) => set("required", Boolean(checked))}
            />
            {t("production:instructions.stepDialog.required")}
          </label>
          {form.required && !form.checkKind && (
            <p className="text-muted-foreground text-xs">
              {t("production:instructions.stepDialog.requiredHint")}
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t("production:instructions.form.cancel")}
        </Button>
        {!step && (
          <Button
            type="button"
            variant="outline"
            disabled={!ready || pending}
            onClick={() => void save(true)}
          >
            {t("production:instructions.stepDialog.saveAndAdd")}
          </Button>
        )}
        <Button type="submit" loading={pending} disabled={!ready}>
          {t("production:instructions.stepDialog.save")}
        </Button>
      </DialogFooter>
    </form>
  );
}

function MediaField({
  workspaceId,
  instructionId,
  media,
  onChange,
  uploading,
  onUploading,
}: {
  workspaceId: string;
  instructionId: string;
  media: Media[];
  onChange: (change: (media: Media[]) => Media[]) => void;
  uploading: boolean;
  onUploading: (uploading: boolean) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const ref = {
    workspaceId,
    recordType: "work_instruction",
    recordId: instructionId,
  };
  const upload = useUploadRecordFile(ref);
  const files = useRecordFiles(ref);
  const unused = (files.data?.files ?? []).filter(
    (file) =>
      file.kind !== "thumbnail" &&
      !media.some((entry) => entry.file.id === file.id),
  );
  const full = media.length >= MAX_MEDIA;

  const add = async (picked: File[]) => {
    const wanted = picked.slice(0, MAX_MEDIA - media.length);
    if (wanted.length === 0) return;
    onUploading(true);
    try {
      await uploadFilesWithProgress({
        files: wanted,
        t,
        upload: async (file, signal, onProgress) => {
          const saved = await upload.mutateAsync({ file, signal, onProgress });
          onChange((current) => [...current, { file: saved, caption: "" }]);
          return saved;
        },
        successMessage: (results) =>
          t("recordFiles:toast.uploaded", { count: results.length }),
      });
    } finally {
      onUploading(false);
    }
  };

  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="font-medium text-sm">
        {t("production:instructions.stepDialog.media")}
      </legend>
      <TaskAttachmentDropZone
        disabled={full || uploading}
        onFiles={(dropped) => void add(dropped)}
        className="rounded-lg border border-border bg-card"
      >
        {media.length > 0 && (
          <ul className="divide-y divide-border/60">
            {media.map(({ file, caption }, index) => (
              <li key={file.id} className="flex items-center gap-2.5 p-2">
                <MediaThumbnail file={file} />
                <Input
                  size="sm"
                  aria-label={t("production:instructions.stepDialog.caption", {
                    name: file.fileName,
                  })}
                  placeholder={t(
                    "production:instructions.stepDialog.captionPlaceholder",
                  )}
                  maxLength={500}
                  value={caption}
                  onChange={(event) => {
                    const text = event.target.value;
                    onChange((current) =>
                      current.map((entry) =>
                        entry.file.id === file.id
                          ? { ...entry, caption: text }
                          : entry,
                      ),
                    );
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={index === 0}
                  aria-label={t(
                    "production:instructions.stepDialog.moveEarlier",
                    { name: file.fileName },
                  )}
                  onClick={() =>
                    onChange((current) => {
                      const next = [...current];
                      const [moved] = next.splice(index, 1);
                      if (moved) next.splice(index - 1, 0, moved);
                      return next;
                    })
                  }
                >
                  <ArrowUp aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t(
                    "production:instructions.stepDialog.removeMedia",
                    { name: file.fileName },
                  )}
                  onClick={() =>
                    onChange((current) =>
                      current.filter((entry) => entry.file.id !== file.id),
                    )
                  }
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {!full && (
          <div className="flex flex-wrap items-center gap-2 p-2 not-first:border-t">
            <input
              ref={input}
              type="file"
              multiple
              hidden
              data-testid="step-media-input"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                event.target.value = "";
                void add(picked);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={uploading}
              onClick={() => input.current?.click()}
            >
              <Upload aria-hidden />
              {t("production:instructions.stepDialog.addMedia")}
            </Button>
            {unused.length > 0 && (
              <Menu>
                <MenuTrigger
                  render={<Button type="button" variant="ghost" size="sm" />}
                >
                  <FolderOpen aria-hidden />
                  {t("production:instructions.stepDialog.chooseMedia")}
                </MenuTrigger>
                <MenuPopup align="start" className="max-h-72 max-w-80">
                  {unused.map((file) => (
                    <MenuItem
                      key={file.id}
                      onClick={() =>
                        onChange((current) => [
                          ...current,
                          { file, caption: "" },
                        ])
                      }
                    >
                      <span className="truncate">{file.fileName}</span>
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            )}
          </div>
        )}
      </TaskAttachmentDropZone>
    </fieldset>
  );
}

function MediaThumbnail({ file }: { file: RecordFile }) {
  const url = isPictureFile(file) ? resolveFileUrl(file.url) : null;
  return (
    <span
      title={file.fileName}
      className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/40"
    >
      {url ? (
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <FileTypeIcon name={file.fileName} mimeType={file.mimeType} size={28} />
      )}
    </span>
  );
}
