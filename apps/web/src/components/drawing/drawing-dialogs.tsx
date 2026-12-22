import { FileUp, X } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { CreateDrawingInput, Drawing } from "@/fetchers/quality/drawing";
import {
  useCreateDrawing,
  useReviseDrawing,
  useUpdateDrawing,
} from "@/hooks/queries/quality/use-drawings";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { errorText } from "../quality/quality-states";
import {
  DRAWING_UNITS,
  MODEL_FILES,
  SHEET_FILES,
  TOLERANCE_CLASSES,
  useDrawingLabels,
} from "./drawing-labels";

/** The item a drawing shows, as pickers and lists have it. */
export type DrawingItem = {
  id: string;
  number: string;
  name: string;
  revision?: string | null;
};

const titleOf = (fileName: string) =>
  fileName
    .replace(/\.[^.]+$/, "")
    .replace(/_+/g, " ")
    .trim()
    .slice(0, 200);

/** Chooses one file, by its button or by dropping it there. */
export function FileField({
  id,
  file,
  onFile,
  busy = false,
}: {
  id: string;
  file: File | null;
  onFile: (file: File) => void;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is a second way to the button inside
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border border-dashed p-2.5",
        over && "border-primary bg-primary/5",
      )}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const dropped = event.dataTransfer.files[0];
        if (dropped && !busy) onFile(dropped);
      }}
    >
      <input
        ref={input}
        type="file"
        hidden
        data-testid="drawing-file-input"
        accept={`${SHEET_FILES},${MODEL_FILES}`}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) onFile(picked);
        }}
      />
      <Button
        id={id}
        type="button"
        size="sm"
        variant="outline"
        loading={busy}
        onClick={() => input.current?.click()}
      >
        <FileUp aria-hidden />
        {t("quality:drawings.chooseFile")}
      </Button>
      <span className="min-w-0 flex-1 basis-32 break-words text-muted-foreground text-xs">
        {file ? file.name : t("quality:drawings.fileHint")}
      </span>
    </div>
  );
}

export function Field({
  label,
  children,
  className,
  hint,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

function UnitSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: Drawing["unit"];
  onChange: (unit: Drawing["unit"]) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => next && onChange(next as Drawing["unit"])}
    >
      <SelectTrigger id={id} className="w-full min-w-0">
        <SelectValue>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {DRAWING_UNITS.map((unit) => (
          <SelectItem key={unit} value={unit}>
            {unit}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const pickerValue = (item: DrawingItem | null) =>
  // The picker reads only the code and name of the chosen item.
  item && ({ ...item, revision: item.revision ?? "" } as PurchaseItem);

/** A new drawing, from a file of the person's or one that is stored already. */
export function NewDrawingDialog({
  workspaceId,
  open,
  onOpenChange,
  onCreated,
  item: givenItem = null,
  source,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (drawingId: string) => void;
  item?: DrawingItem | null;
  /** A file of another record, copied onto the drawing. */
  source?: NonNullable<CreateDrawingInput["source"]> & { fileName: string };
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <NewDrawingForm
            workspaceId={workspaceId}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
            givenItem={givenItem}
            source={source}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewDrawingForm({
  workspaceId,
  onClose,
  onCreated,
  givenItem,
  source,
}: {
  workspaceId: string;
  onClose: () => void;
  onCreated: (drawingId: string) => void;
  givenItem: DrawingItem | null;
  source?: NonNullable<CreateDrawingInput["source"]> & { fileName: string };
}) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState(source ? titleOf(source.fileName) : "");
  const [item, setItem] = useState<DrawingItem | null>(givenItem);
  const [revision, setRevision] = useState("");
  const [unit, setUnit] = useState<Drawing["unit"]>("mm");
  const create = useCreateDrawing(workspaceId);
  const ready = Boolean(title.trim() && (file || source));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || create.isPending) return;
    create.mutate(
      {
        title: title.trim(),
        itemId: item?.id ?? null,
        revisionLabel: revision.trim() || null,
        unit,
        ...(source
          ? {
              source: {
                recordType: source.recordType,
                recordId: source.recordId,
                fileId: source.fileId,
              },
            }
          : { file }),
      },
      {
        onSuccess: (drawing) => {
          onClose();
          onCreated(drawing.id);
        },
        onError: (error) =>
          toast.error(errorText(error, t("quality:toast.saveError"))),
      },
    );
  };

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>{t("quality:drawings.new.title")}</DialogTitle>
        <DialogDescription>
          {source
            ? t("quality:drawings.new.fromFile", { file: source.fileName })
            : t("quality:drawings.new.description")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-4">
        {!source && (
          <Field label={t("quality:drawings.fields.file")}>
            {(id) => (
              <FileField
                id={id}
                file={file}
                onFile={(picked) => {
                  setFile(picked);
                  setTitle((current) => current || titleOf(picked.name));
                }}
              />
            )}
          </Field>
        )}
        <Field label={t("quality:drawings.fields.title")}>
          {(id) => (
            <Input
              id={id}
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </Field>
        <Field label={t("quality:drawings.fields.item")}>
          {(id) => (
            <PurchaseItemPicker
              id={id}
              workspaceId={workspaceId}
              value={pickerValue(item)}
              onChange={setItem}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("quality:drawings.fields.revisionLabel")}>
            {(id) => (
              <Input
                id={id}
                value={revision}
                maxLength={40}
                onChange={(event) => setRevision(event.target.value)}
              />
            )}
          </Field>
          <Field label={t("quality:drawings.fields.unit")}>
            {(id) => <UnitSelect id={id} value={unit} onChange={setUnit} />}
          </Field>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common:actions.cancel")}
        </Button>
        <Button type="submit" disabled={!ready} loading={create.isPending}>
          {t("quality:drawings.new.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The next revision's file; its balloons are compared with this one's. */
export function ReviseDrawingDialog({
  workspaceId,
  drawing,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  drawing: Drawing;
  onClose: () => void;
  onCreated: (drawingId: string) => void;
}) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState("");
  const revise = useReviseDrawing(workspaceId, drawing.id);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!file || revise.isPending) return;
    revise.mutate(
      { file, revisionLabel: label.trim() || null },
      {
        onSuccess: (next) => {
          onClose();
          onCreated(next.id);
        },
        onError: (error) =>
          toast.error(errorText(error, t("quality:toast.saveError"))),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:drawings.revise.title")}</DialogTitle>
            <DialogDescription>
              {t("quality:drawings.revise.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <Field label={t("quality:drawings.fields.file")}>
              {(id) => <FileField id={id} file={file} onFile={setFile} />}
            </Field>
            <Field label={t("quality:drawings.fields.revisionLabel")}>
              {(id) => (
                <Input
                  id={id}
                  value={label}
                  maxLength={40}
                  onChange={(event) => setLabel(event.target.value)}
                />
              )}
            </Field>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={!file} loading={revise.isPending}>
              {t("quality:drawings.revise.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const NO_CLASS = "none";

/** What the sheet says about itself: its item, revision, unit and class. */
export function DrawingDetailsDialog({
  workspaceId,
  drawing,
  onClose,
}: {
  workspaceId: string;
  drawing: Drawing;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const labels = useDrawingLabels();
  const [item, setItem] = useState<DrawingItem | null>(drawing.item);
  const [label, setLabel] = useState(drawing.revisionLabel ?? "");
  const [unit, setUnit] = useState(drawing.unit);
  const [grade, setGrade] = useState(drawing.toleranceClass);
  const update = useUpdateDrawing(workspaceId, drawing.id);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    update.mutate(
      {
        itemId: item?.id ?? null,
        revisionLabel: label.trim() || null,
        unit,
        toleranceClass: grade,
      },
      {
        onSuccess: onClose,
        onError: (error) =>
          toast.error(errorText(error, t("quality:toast.saveError"))),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:drawings.details.title")}</DialogTitle>
            <DialogDescription>
              {t("quality:drawings.details.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <Field label={t("quality:drawings.fields.item")}>
              {(id) => (
                <div className="flex items-center gap-1.5">
                  <PurchaseItemPicker
                    id={id}
                    className="flex-1"
                    workspaceId={workspaceId}
                    value={pickerValue(item)}
                    onChange={setItem}
                  />
                  {item && (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("quality:drawings.details.noItem")}
                      onClick={() => setItem(null)}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </div>
              )}
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label={t("quality:drawings.fields.revisionLabel")}>
                {(id) => (
                  <Input
                    id={id}
                    value={label}
                    maxLength={40}
                    onChange={(event) => setLabel(event.target.value)}
                  />
                )}
              </Field>
              <Field label={t("quality:drawings.fields.unit")}>
                {(id) => <UnitSelect id={id} value={unit} onChange={setUnit} />}
              </Field>
            </div>
            <Field
              label={t("quality:drawings.fields.tolerance")}
              hint={t("quality:drawings.toleranceHint")}
            >
              {(id) => (
                <Select
                  value={grade ?? NO_CLASS}
                  onValueChange={(next) =>
                    setGrade(
                      TOLERANCE_CLASSES.find((entry) => entry === next) ?? null,
                    )
                  }
                >
                  <SelectTrigger id={id} className="w-full min-w-0">
                    <SelectValue>
                      {grade
                        ? labels.toleranceClass[grade]
                        : t("quality:drawings.tolerance.none")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CLASS}>
                      {t("quality:drawings.tolerance.none")}
                    </SelectItem>
                    {TOLERANCE_CLASSES.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {labels.toleranceClass[entry]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={update.isPending}>
              {t("quality:record.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
