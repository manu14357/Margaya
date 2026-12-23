import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Barcode,
  Eye,
  Grid3x3,
  Minus,
  QrCode,
  Square,
  Trash2,
  Type,
  Variable,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsPage,
  SettingsReadOnlyNotice,
} from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  type LabelElement,
  type LabelTemplate,
  previewLabelTemplate,
} from "@/fetchers/printing/printing";
import {
  useDeleteLabelTemplate,
  useUpdateLabelTemplate,
} from "@/hooks/mutations/printing/use-printing-mutations";
import {
  useLabelTemplate,
  useLabelTemplates,
} from "@/hooks/queries/printing/use-printing";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import {
  clampBox,
  elementValue,
  MAX_ELEMENTS,
  moveBox,
  newElement,
  resizeBox,
  round,
} from "./label-geometry";
import { FIELD_KEYS, KIND_KEYS, PRINTING_PATH } from "./printing-labels";
import { useServerDraft } from "./use-server-draft";

type Draft = {
  name: string;
  widthMm: number;
  heightMm: number;
  elements: LabelElement[];
  isDefault: boolean;
};

const ELEMENT_TYPES: {
  type: LabelElement["type"];
  icon: typeof Type;
  key: string;
}[] = [
  { type: "text", icon: Type, key: "printing:designer.add.text" },
  { type: "field", icon: Variable, key: "printing:designer.add.field" },
  { type: "barcode", icon: Barcode, key: "printing:designer.add.barcode" },
  { type: "qr", icon: QrCode, key: "printing:designer.add.qr" },
  {
    type: "datamatrix",
    icon: Grid3x3,
    key: "printing:designer.add.datamatrix",
  },
  { type: "line", icon: Minus, key: "printing:designer.add.line" },
  { type: "box", icon: Square, key: "printing:designer.add.box" },
];

const TYPE_KEYS: Record<LabelElement["type"], string> = {
  text: "printing:designer.types.text",
  field: "printing:designer.types.field",
  barcode: "printing:designer.types.barcode",
  qr: "printing:designer.types.qr",
  datamatrix: "printing:designer.types.datamatrix",
  line: "printing:designer.types.line",
  box: "printing:designer.types.box",
};

/** Points to millimetres (a label's type sizes are in points). */
const PT_MM = 25.4 / 72;

function toDraft(template: LabelTemplate): Draft {
  return {
    name: template.name,
    widthMm: template.widthMm,
    heightMm: template.heightMm,
    elements: template.elements,
    isDefault: template.isDefault,
  };
}

/** Settings → Printing → a label design: a canvas with snapping. */
export function LabelDesigner({
  workspaceId,
  templateId,
  canManage,
}: {
  workspaceId: string;
  templateId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  // Once deleted, nothing may ask for the design again (a realtime refresh
  // would only answer 404) while the page leaves.
  const [deleted, setDeleted] = useState(false);
  const template = useLabelTemplate(workspaceId, templateId, !deleted);
  const list = useLabelTemplates(workspaceId);
  const back = (
    <Button
      variant="ghost"
      size="sm"
      render={<Link to={PRINTING_PATH} search={{ tab: "labels" }} />}
    >
      <ArrowLeft aria-hidden />
      {t("printing:designer.back")}
    </Button>
  );

  if (template.isPending) {
    return (
      <SettingsPage
        title={t("printing:designer.title")}
        eyebrow={back}
        width="wide"
      >
        <Skeleton className="h-80 w-full" />
      </SettingsPage>
    );
  }
  if (template.isError) {
    const missing =
      template.error instanceof HttpError &&
      (template.error.status === 404 || template.error.status === 403);
    return (
      <SettingsPage
        title={t("printing:designer.title")}
        eyebrow={back}
        width="wide"
      >
        <SettingsGroup>
          <SettingsGroupMessage tone={missing ? "muted" : "error"}>
            {missing
              ? t("printing:designer.notFound")
              : t("printing:designer.loadFailed")}
          </SettingsGroupMessage>
        </SettingsGroup>
      </SettingsPage>
    );
  }
  const kindInfo = list.data?.kinds.find(
    (entry) => entry.kind === template.data.kind,
  );
  return (
    <DesignerBody
      key={template.data.id}
      workspaceId={workspaceId}
      template={template.data}
      fields={kindInfo?.fields ?? []}
      sample={kindInfo?.sample ?? {}}
      canManage={canManage}
      back={back}
      onDeleted={() => setDeleted(true)}
    />
  );
}

function DesignerBody({
  workspaceId,
  template,
  fields,
  sample,
  canManage,
  back,
  onDeleted,
}: {
  workspaceId: string;
  template: LabelTemplate;
  fields: readonly string[];
  sample: Record<string, string>;
  canManage: boolean;
  back: React.ReactNode;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const update = useUpdateLabelTemplate(workspaceId);
  const remove = useDeleteLabelTemplate(workspaceId);
  const { draft, dirty, conflict, setDraft, saved } = useServerDraft<Draft>(
    useMemo(() => toDraft(template), [template]),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snap, setSnap] = useState(true);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({
    x: null,
    y: null,
  });
  const [preview, setPreview] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The elements as they were before the size fields were typed in: "150"
  // passes through "15", which must not squash them for good.
  const beforeResize = useRef<LabelElement[] | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const keyField = fields[0] ?? "number";
  const data = useMemo(
    () => ({ ...sample, today: new Date().toISOString().slice(0, 10) }),
    [sample],
  );

  const frameRef = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState(600);
  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFrameWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // Pixels per millimetre: the label fills the frame, within reason.
  const scale = Math.max(
    1.5,
    Math.min(8, (frameWidth - 24) / Math.max(draft.widthMm, 10)),
  );

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const label = { widthMm: draft.widthMm, heightMm: draft.heightMm };
  const selected = draft.elements.find((item) => item.id === selectedId);

  const setElements = (change: (elements: LabelElement[]) => LabelElement[]) =>
    setDraft((current) => ({ ...current, elements: change(current.elements) }));

  const patchElement = (id: string, patch: Partial<LabelElement>) =>
    setElements((elements) =>
      elements.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );

  const addElement = (type: LabelElement["type"]) => {
    if (draft.elements.length >= MAX_ELEMENTS) {
      toast.error(t("printing:designer.tooMany"));
      return;
    }
    // A DataMatrix carries the GS1 string where the kind has one.
    const field =
      type === "datamatrix" && fields.includes("gs1") ? "gs1" : keyField;
    const element = newElement(type, label, draft.elements, field);
    setElements((elements) => [...elements, element]);
    setSelectedId(element.id);
  };

  const removeElement = (id: string) => {
    setElements((elements) => elements.filter((item) => item.id !== id));
    setSelectedId(null);
  };

  // Dragging: pointer capture on the element, millimetres from pixels.
  const drag = useRef<{
    id: string;
    mode: "move" | "resize";
    startX: number;
    startY: number;
    box: Pick<LabelElement, "x" | "y" | "w" | "h">;
  } | null>(null);

  const startDrag = (
    event: PointerEvent<HTMLElement>,
    element: LabelElement,
    mode: "move" | "resize",
  ) => {
    event.stopPropagation();
    if (!canManage) {
      setSelectedId(element.id);
      return;
    }
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    setSelectedId(element.id);
    drag.current = {
      id: element.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      box: { x: element.x, y: element.y, w: element.w, h: element.h },
    };
  };

  const onDrag = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current) return;
    const dx = (event.clientX - current.startX) / scale;
    const dy = (event.clientY - current.startY) / scale;
    if (current.mode === "move") {
      const others = draft.elements.filter((item) => item.id !== current.id);
      const moved = moveBox(current.box, dx, dy, label, others, snap);
      setGuides({ x: moved.guideX, y: moved.guideY });
      patchElement(current.id, moved.box);
    } else {
      const element = draft.elements.find((item) => item.id === current.id);
      const minHeight = element?.type === "line" ? 0.1 : 2;
      patchElement(
        current.id,
        resizeBox(current.box, dx, dy, label, snap, minHeight),
      );
    }
  };

  const endDrag = () => {
    drag.current = null;
    setGuides({ x: null, y: null });
  };

  const onCanvasKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!selected || !canManage) return;
    const step = event.shiftKey ? 5 : 1;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      patchElement(
        selected.id,
        clampBox(
          { ...selected, x: selected.x + move[0], y: selected.y + move[1] },
          label,
        ),
      );
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      removeElement(selected.id);
      // The element that had the focus is gone.
      canvasRef.current?.focus();
    } else if (event.key === "Escape") {
      setSelectedId(null);
    }
  };

  const save = () => {
    const sent = draft;
    update.mutate(
      {
        templateId: template.id,
        json: {
          name: draft.name.trim() || template.name,
          widthMm: draft.widthMm,
          heightMm: draft.heightMm,
          elements: draft.elements,
          ...(draft.isDefault !== template.isDefault
            ? { isDefault: draft.isDefault }
            : {}),
        },
      },
      {
        onSuccess: (row) => {
          saved(sent, toDraft(row));
          toast.success(t("printing:designer.saved"));
        },
        onError: () => toast.error(t("printing:designer.saveFailed")),
      },
    );
  };

  const showPreview = async () => {
    setPreviewing(true);
    try {
      const blob = await previewLabelTemplate(workspaceId, {
        kind: template.kind,
        widthMm: draft.widthMm,
        heightMm: draft.heightMm,
        elements: draft.elements,
      });
      setPreview(URL.createObjectURL(blob));
    } catch {
      toast.error(t("printing:designer.previewFailed"));
    } finally {
      setPreviewing(false);
    }
  };

  const deleteDesign = () =>
    remove.mutate(template.id, {
      onSuccess: () => {
        onDeleted();
        toast.success(t("printing:designer.deleted"));
        void navigate({ to: PRINTING_PATH, search: { tab: "labels" } });
      },
      onError: () => toast.error(t("printing:designer.deleteFailed")),
    });

  return (
    <SettingsPage
      title={draft.name || template.name}
      description={t("printing:designer.description", {
        kind: t(KIND_KEYS[template.kind]),
      })}
      documentTitle={t("printing:designer.title")}
      eyebrow={back}
      width="wide"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            loading={previewing}
            data-tip="designer.preview"
            onClick={() => void showPreview()}
          >
            <Eye aria-hidden />
            {t("printing:designer.preview")}
          </Button>
          {canManage && (
            <Button
              size="sm"
              disabled={!dirty}
              loading={update.isPending}
              onClick={save}
            >
              {t("printing:designer.save")}
            </Button>
          )}
        </div>
      }
      notice={
        canManage ? undefined : (
          <SettingsReadOnlyNotice>
            {t("printing:readOnly")}
          </SettingsReadOnlyNotice>
        )
      }
    >
      {conflict && (
        <p role="status" className="text-sm text-warning-foreground">
          {t("printing:changedElsewhere")}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-3">
          {canManage && (
            <div
              role="toolbar"
              data-tip="designer.toolbar"
              aria-label={t("printing:designer.toolbar")}
              className="flex flex-wrap items-center gap-1.5"
            >
              {ELEMENT_TYPES.map((entry) => (
                <Button
                  key={entry.type}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => addElement(entry.type)}
                >
                  <entry.icon aria-hidden />
                  {t(entry.key)}
                </Button>
              ))}
              <Label className="ms-auto flex items-center gap-2 font-normal text-xs">
                <Switch
                  checked={snap}
                  onCheckedChange={(checked) => setSnap(Boolean(checked))}
                />
                {t("printing:designer.snap")}
              </Label>
            </div>
          )}
          <div
            ref={frameRef}
            data-tip="designer.canvas"
            className="flex min-h-64 items-center justify-center overflow-auto rounded-lg border bg-muted/40 p-3"
          >
            <div
              ref={canvasRef}
              role="application"
              aria-label={t("printing:designer.canvas")}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: the canvas takes arrow keys for the selected element
              tabIndex={0}
              onKeyDown={onCanvasKey}
              onPointerDown={() => setSelectedId(null)}
              className="relative shrink-0 bg-white text-black shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{
                width: draft.widthMm * scale,
                height: draft.heightMm * scale,
                backgroundImage: snap
                  ? "radial-gradient(circle, rgb(0 0 0 / 0.12) 0.6px, transparent 0.6px)"
                  : undefined,
                backgroundSize: snap
                  ? `${scale * 5}px ${scale * 5}px`
                  : undefined,
              }}
              data-testid="label-canvas"
            >
              {draft.elements.map((element) => (
                <CanvasElement
                  key={element.id}
                  element={element}
                  value={elementValue(element, data)}
                  scale={scale}
                  selected={element.id === selectedId}
                  canManage={canManage}
                  onSelect={() => setSelectedId(element.id)}
                  onPointerDown={(event, mode) =>
                    startDrag(event, element, mode)
                  }
                  onPointerMove={onDrag}
                  onPointerUp={endDrag}
                />
              ))}
              {guides.x !== null && (
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-primary"
                  style={{ left: guides.x * scale }}
                />
              )}
              {guides.y !== null && (
                <div
                  className="pointer-events-none absolute inset-x-0 h-px bg-primary"
                  style={{ top: guides.y * scale }}
                />
              )}
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            {t("printing:designer.canvasHint")}
          </p>
        </div>
        <aside
          aria-label={t("printing:designer.properties")}
          className="flex flex-col gap-3 rounded-lg border bg-card p-3"
        >
          {selected ? (
            <ElementProperties
              element={selected}
              fields={fields}
              label={label}
              disabled={!canManage}
              onChange={(patch) => patchElement(selected.id, patch)}
              onRemove={() => removeElement(selected.id)}
            />
          ) : (
            <LabelProperties
              draft={draft}
              kind={t(KIND_KEYS[template.kind])}
              disabled={!canManage}
              onChange={(patch) =>
                setDraft((current) => ({ ...current, ...patch }))
              }
              onResize={(size) => {
                beforeResize.current ??= draft.elements;
                const elements = beforeResize.current;
                setDraft((current) => {
                  const box = { ...label, ...size };
                  return {
                    ...current,
                    ...size,
                    // A smaller label pulls its elements back inside.
                    elements: elements.map((item) => ({
                      ...item,
                      ...clampBox(item, box),
                    })),
                  };
                });
              }}
              onResized={() => {
                beforeResize.current = null;
              }}
              onDelete={() => setConfirmDelete(true)}
            />
          )}
        </aside>
      </div>

      {preview && (
        <Dialog open onOpenChange={(open) => !open && setPreview(null)}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{t("printing:designer.previewTitle")}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <iframe
                title={t("printing:designer.previewTitle")}
                src={preview}
                className="h-[60vh] w-full rounded border"
              />
            </DialogPanel>
          </DialogContent>
        </Dialog>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("printing:designer.deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("printing:designer.deleteDescription", {
                name: template.name,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("printing:cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={deleteDesign}
            >
              {t("printing:designer.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsPage>
  );
}

function CanvasElement({
  element,
  value,
  scale,
  selected,
  canManage,
  onSelect,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  element: LabelElement;
  value: string;
  scale: number;
  selected: boolean;
  canManage: boolean;
  onSelect: () => void;
  onPointerDown: (
    event: PointerEvent<HTMLElement>,
    mode: "move" | "resize",
  ) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
}) {
  const { t } = useTranslation();
  const style = {
    left: element.x * scale,
    top: element.y * scale,
    width: element.w * scale,
    height: Math.max(element.h * scale, element.type === "line" ? 1 : 4),
  };
  const fontSize = (element.size ?? 10) * PT_MM * scale;
  let body: React.ReactNode = null;
  if (element.type === "text" || element.type === "field") {
    body = (
      <span
        className="block overflow-hidden break-words leading-tight"
        style={{
          fontSize,
          fontWeight: element.bold ? 700 : 400,
          textAlign: element.align ?? "left",
        }}
      >
        {value}
      </span>
    );
  } else if (element.type === "barcode") {
    const showText = element.h >= 8;
    body = (
      <span className="flex h-full flex-col">
        <span
          className="block flex-1"
          style={{
            backgroundImage:
              "repeating-linear-gradient(90deg, #000 0 2px, transparent 2px 3px, #000 3px 4px, transparent 4px 7px)",
          }}
        />
        {showText && (
          <span
            className="block truncate text-center leading-none"
            style={{ fontSize: Math.max(2.2 * scale, 7) }}
          >
            {value}
          </span>
        )}
      </span>
    );
  } else if (element.type === "qr") {
    body = <QrCode className="size-full" strokeWidth={1.25} aria-hidden />;
  } else if (element.type === "datamatrix") {
    body = <Grid3x3 className="size-full" strokeWidth={1.25} aria-hidden />;
  } else if (element.type === "line") {
    body = (
      <span
        className="block w-full bg-black"
        style={{ height: Math.max((element.thickness ?? 0.4) * scale, 1) }}
      />
    );
  } else {
    body = (
      <span
        className="block size-full border-black"
        style={{
          borderWidth: Math.max((element.thickness ?? 0.3) * scale, 1),
        }}
      />
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a <button> swallows the pointer events of the resize handle inside it
    <div
      role="button"
      tabIndex={0}
      aria-label={[t(TYPE_KEYS[element.type]), value]
        .filter(Boolean)
        .join(": ")}
      aria-pressed={selected}
      // Reached with Tab, an element is selected; the canvas around it takes
      // the arrow keys, Delete and Escape.
      onFocus={onSelect}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect();
      }}
      className={cn(
        "absolute touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-ring",
        canManage && "cursor-move",
        selected && "outline outline-2 outline-primary outline-offset-1",
      )}
      style={style}
      onPointerDown={(event) => onPointerDown(event, "move")}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      data-testid={`label-element-${element.id}`}
    >
      {body}
      {selected && canManage && (
        <span
          className="absolute -right-1.5 -bottom-1.5 size-3 cursor-se-resize rounded-sm border border-primary bg-background"
          onPointerDown={(event) => onPointerDown(event, "resize")}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          aria-hidden
        />
      )}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  onDone,
  min,
  max,
  step = 0.5,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  /** The person left the field. */
  onDone?: () => void;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        inputMode="decimal"
        value={text}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
          const parsed = Number(event.target.value.replace(",", "."));
          if (!event.target.value.trim()) return;
          if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
            onChange(round(parsed));
          }
        }}
        onBlur={() => {
          setText(String(value));
          onDone?.();
        }}
        step={step}
      />
    </div>
  );
}

function LabelProperties({
  draft,
  kind,
  disabled,
  onChange,
  onResize,
  onResized,
  onDelete,
}: {
  draft: Draft;
  kind: string;
  disabled: boolean;
  onChange: (patch: Partial<Draft>) => void;
  onResize: (size: { widthMm?: number; heightMm?: number }) => void;
  onResized: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const nameId = useId();
  const defaultId = useId();
  return (
    <>
      <h2 className="font-semibold text-sm">
        {t("printing:designer.labelProperties")}
      </h2>
      <div className="space-y-1">
        <Label htmlFor={nameId} className="text-xs">
          {t("printing:designer.name")}
        </Label>
        <Input
          id={nameId}
          value={draft.name}
          maxLength={80}
          disabled={disabled}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </div>
      <div className="flex items-center gap-2 text-xs">
        <span className="text-muted-foreground">
          {t("printing:designer.kind")}
        </span>
        <Badge variant="outline">{kind}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label={t("printing:designer.width")}
          value={draft.widthMm}
          min={10}
          max={300}
          disabled={disabled}
          onChange={(widthMm) => onResize({ widthMm })}
          onDone={onResized}
        />
        <NumberField
          label={t("printing:designer.height")}
          value={draft.heightMm}
          min={10}
          max={300}
          disabled={disabled}
          onChange={(heightMm) => onResize({ heightMm })}
          onDone={onResized}
        />
      </div>
      <Label
        htmlFor={defaultId}
        className="flex items-center justify-between gap-2 font-normal text-xs"
      >
        {t("printing:designer.isDefault")}
        <Switch
          id={defaultId}
          checked={draft.isDefault}
          disabled={disabled}
          onCheckedChange={(checked) =>
            onChange({ isDefault: Boolean(checked) })
          }
        />
      </Label>
      <p className="text-muted-foreground text-xs">
        {t("printing:designer.selectHint")}
      </p>
      {!disabled && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start text-destructive"
          onClick={onDelete}
        >
          <Trash2 aria-hidden />
          {t("printing:designer.delete")}
        </Button>
      )}
    </>
  );
}

function ElementProperties({
  element,
  fields,
  label,
  disabled,
  onChange,
  onRemove,
}: {
  element: LabelElement;
  fields: readonly string[];
  label: { widthMm: number; heightMm: number };
  disabled: boolean;
  onChange: (patch: Partial<LabelElement>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const textId = useId();
  const fieldId = useId();
  const alignId = useId();
  const boldId = useId();
  const usesField =
    element.type === "field" ||
    element.type === "barcode" ||
    element.type === "qr" ||
    element.type === "datamatrix";
  const fieldName = (name: string) =>
    FIELD_KEYS[name] ? t(FIELD_KEYS[name]) : name;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-sm">{t(TYPE_KEYS[element.type])}</h2>
        {!disabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("printing:designer.removeElement")}
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label={t("printing:designer.x")}
          value={element.x}
          min={0}
          max={label.widthMm}
          disabled={disabled}
          onChange={(x) => onChange(clampBox({ ...element, x }, label))}
        />
        <NumberField
          label={t("printing:designer.y")}
          value={element.y}
          min={0}
          max={label.heightMm}
          disabled={disabled}
          onChange={(y) => onChange(clampBox({ ...element, y }, label))}
        />
        <NumberField
          label={t("printing:designer.w")}
          value={element.w}
          min={0.5}
          max={label.widthMm}
          disabled={disabled}
          onChange={(w) => onChange(clampBox({ ...element, w }, label))}
        />
        <NumberField
          label={t("printing:designer.h")}
          value={element.h}
          min={0.1}
          max={label.heightMm}
          disabled={disabled}
          onChange={(h) => onChange(clampBox({ ...element, h }, label))}
        />
      </div>
      {usesField && (
        <div className="space-y-1">
          <Label htmlFor={fieldId} className="text-xs">
            {t("printing:designer.field")}
          </Label>
          <Select
            value={element.field ?? ""}
            disabled={disabled}
            onValueChange={(value) =>
              onChange({ field: String(value), text: undefined })
            }
          >
            <SelectTrigger id={fieldId} className="w-full">
              <SelectValue>
                {element.field ? fieldName(element.field) : ""}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {fields.map((name) => (
                <SelectItem key={name} value={name}>
                  {fieldName(name)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {element.type === "text" && (
        <div className="space-y-1">
          <Label htmlFor={textId} className="text-xs">
            {t("printing:designer.text")}
          </Label>
          <Input
            id={textId}
            value={element.text ?? ""}
            maxLength={300}
            disabled={disabled}
            onChange={(event) => onChange({ text: event.target.value })}
          />
          <p className="text-muted-foreground text-xs">
            {t("printing:designer.textHint")}
          </p>
          {!disabled && (
            <div className="flex flex-wrap gap-1">
              {fields.map((name) => (
                <Button
                  key={name}
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    onChange({ text: `${element.text ?? ""}{${name}}` })
                  }
                >
                  {fieldName(name)}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {(element.type === "text" || element.type === "field") && (
        <>
          <NumberField
            label={t("printing:designer.size")}
            value={element.size ?? 10}
            min={4}
            max={72}
            step={1}
            disabled={disabled}
            onChange={(size) => onChange({ size })}
          />
          <div className="space-y-1">
            <Label htmlFor={alignId} className="text-xs">
              {t("printing:designer.align")}
            </Label>
            <Select
              value={element.align ?? "left"}
              disabled={disabled}
              onValueChange={(value) =>
                onChange({
                  align:
                    value === "center" || value === "right" ? value : "left",
                })
              }
            >
              <SelectTrigger id={alignId} className="w-full">
                <SelectValue>
                  {t(ALIGN_KEYS[element.align ?? "left"])}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(["left", "center", "right"] as const).map((align) => (
                  <SelectItem key={align} value={align}>
                    {t(ALIGN_KEYS[align])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Label
            htmlFor={boldId}
            className="flex items-center justify-between gap-2 font-normal text-xs"
          >
            {t("printing:designer.bold")}
            <Switch
              id={boldId}
              checked={Boolean(element.bold)}
              disabled={disabled}
              onCheckedChange={(checked) =>
                onChange({ bold: Boolean(checked) })
              }
            />
          </Label>
        </>
      )}
      {(element.type === "line" || element.type === "box") && (
        <NumberField
          label={t("printing:designer.thickness")}
          value={element.thickness ?? 0.3}
          min={0.1}
          max={5}
          step={0.1}
          disabled={disabled}
          onChange={(thickness) => onChange({ thickness })}
        />
      )}
    </>
  );
}

const ALIGN_KEYS = {
  left: "printing:designer.alignLeft",
  center: "printing:designer.alignCenter",
  right: "printing:designer.alignRight",
} as const;
