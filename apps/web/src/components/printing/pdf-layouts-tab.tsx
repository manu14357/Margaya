import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  FileText,
  ImagePlus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  type ChangeEvent,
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
  SettingsSection,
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Textarea } from "@/components/ui/textarea";
import {
  fetchPdfLogo,
  type PdfLogoSlot,
  type PdfPreview,
  type PdfTemplateList,
  type PdfTemplateSettings,
  previewPdfTemplate,
} from "@/fetchers/printing/printing";
import {
  useDeletePdfLogo,
  useResetPdfTemplate,
  useSavePdfTemplate,
  useUploadPdfLogo,
} from "@/hooks/mutations/printing/use-printing-mutations";
import {
  printingKeys,
  usePdfTemplates,
} from "@/hooks/queries/printing/use-printing";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { APP_NAME_KEYS } from "@/lib/workspace-apps";
import { useServerDraft } from "./use-server-draft";

export const DEFAULT_DOCUMENT = "default";
const MAX_LOGO_BYTES = 512 * 1024;

const ACCENT_KEYS: Record<string, string> = {
  slate: "printing:pdf.accents.slate",
  green: "printing:pdf.accents.green",
  blue: "printing:pdf.accents.blue",
  teal: "printing:pdf.accents.teal",
  purple: "printing:pdf.accents.purple",
  red: "printing:pdf.accents.red",
  amber: "printing:pdf.accents.amber",
};

/** What header and footer text may print, as {{name}} (pdf/template.ts). */
const VARIABLES = [
  { name: "workspace", key: "printing:pdf.variables.workspace" },
  { name: "document", key: "printing:pdf.variables.document" },
  { name: "reference", key: "printing:pdf.variables.reference" },
  { name: "date", key: "printing:pdf.variables.date" },
] as const;

const FONT_KEYS: Record<string, string> = {
  sans: "printing:pdf.fonts.sans",
  serif: "printing:pdf.fonts.serif",
  mono: "printing:pdf.fonts.mono",
};

/** The settings a document starts from: its own, else the default ones. */
export function settingsFor(
  list: PdfTemplateList,
  document: string,
): PdfTemplateSettings {
  const own = list.templates[document];
  if (own) return own;
  if (document === DEFAULT_DOCUMENT) return list.defaultSettings;
  // A document's own sections and columns start all shown, worded and
  // ordered as the document has them.
  return {
    ...list.defaultSettings,
    hiddenSections: [],
    hiddenColumns: [],
    sectionTitles: {},
    sectionOrder: [],
  };
}

/** The document's sections in the layout's order; unlisted ones follow. */
export function orderedSections(
  keys: readonly string[],
  order: readonly string[],
): string[] {
  const listed = order.filter((key) => keys.includes(key));
  return [...listed, ...keys.filter((key) => !listed.includes(key))];
}

function base64ToBlob(base64: string, type: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** PDF layouts: logo, header and footer, colour, type and what shows. */
export function PdfLayoutsTab({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const list = usePdfTemplates(workspaceId);
  const [document, setDocument] = useState(DEFAULT_DOCUMENT);

  if (list.isPending) {
    return <Skeleton className="h-96 w-full" />;
  }
  if (list.isError) {
    return (
      <SettingsGroup>
        <SettingsGroupMessage tone="error">
          {t("printing:loadFailed")}
        </SettingsGroupMessage>
      </SettingsGroup>
    );
  }
  return (
    <LayoutEditor
      key={document}
      workspaceId={workspaceId}
      list={list.data}
      document={document}
      onDocumentChange={setDocument}
      canManage={canManage}
    />
  );
}

function LayoutEditor({
  workspaceId,
  list,
  document,
  onDocumentChange,
  canManage,
}: {
  workspaceId: string;
  list: PdfTemplateList;
  document: string;
  onDocumentChange: (document: string) => void;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const save = useSavePdfTemplate(workspaceId);
  const reset = useResetPdfTemplate(workspaceId);
  const { draft, dirty, conflict, setDraft, saved } =
    useServerDraft<PdfTemplateSettings>(settingsFor(list, document));
  /** The document to open once the unsaved changes may go. */
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  /** The text field a variable goes into. */
  const [textField, setTextField] = useState<"headerText" | "footerText">(
    "headerText",
  );
  const isDefault = document === DEFAULT_DOCUMENT;
  const info = list.documents.find((entry) => entry.id === document);
  const ids = {
    document: useId(),
    font: useId(),
    header: useId(),
    footer: useId(),
    showLogo: useId(),
    showWatermark: useId(),
  };

  const set = (patch: Partial<PdfTemplateSettings>) =>
    setDraft((current) => ({ ...current, ...patch }));

  // The preview runs the document's real code on its newest record.
  const [preview, setPreview] = useState<PdfPreview | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const draftJson = JSON.stringify(draft);
  const run = useRef(0);
  const refresh = async () => {
    if (!canManage) return;
    const token = ++run.current;
    setPreviewing(true);
    setPreviewFailed(false);
    try {
      const result = await previewPdfTemplate(
        workspaceId,
        document,
        JSON.parse(draftJson),
      );
      if (token !== run.current) return;
      setPreview(result);
      setPreviewUrl(
        URL.createObjectURL(base64ToBlob(result.pdf, "application/pdf")),
      );
    } catch {
      if (token === run.current) setPreviewFailed(true);
    } finally {
      if (token === run.current) setPreviewing(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshes when the draft settles
  useEffect(() => {
    if (!canManage) return;
    const timer = window.setTimeout(() => void refresh(), 600);
    return () => window.clearTimeout(timer);
  }, [draftJson, canManage]);
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const toggleKey = (
    field: "hiddenSections" | "hiddenColumns",
    key: string,
    shown: boolean,
  ) =>
    set({
      [field]: shown
        ? draft[field].filter((entry) => entry !== key)
        : [...draft[field], key],
    });

  const documentLabel = (entry: { titleKey: string; appKey: string }) => {
    const app =
      entry.appKey in APP_NAME_KEYS
        ? t(APP_NAME_KEYS[entry.appKey as keyof typeof APP_NAME_KEYS])
        : null;
    return app ? `${app} · ${t(entry.titleKey)}` : t(entry.titleKey);
  };

  return (
    <SettingsSection
      title={t("printing:pdf.title")}
      description={t("printing:pdf.description")}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div
          className="min-w-0 flex-1 basis-64 space-y-1.5"
          data-tip="printing.document"
        >
          <Label htmlFor={ids.document}>{t("printing:pdf.document")}</Label>
          <Select
            value={document}
            onValueChange={(value) => {
              const next = String(value);
              if (next === document) return;
              if (dirty) setLeavingTo(next);
              else onDocumentChange(next);
            }}
          >
            <SelectTrigger id={ids.document} className="w-full">
              <SelectValue>
                {info ? documentLabel(info) : t("printing:pdf.allDocuments")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_DOCUMENT}>
                {t("printing:pdf.allDocuments")}
              </SelectItem>
              {list.documents.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {documentLabel(entry)}
                  {entry.hasOwn ? ` · ${t("printing:pdf.own")}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="basis-full text-muted-foreground text-xs">
          {isDefault
            ? t("printing:pdf.defaultHint")
            : info?.hasOwn
              ? t("printing:pdf.ownHint")
              : t("printing:pdf.inheritsHint")}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs" aria-live="polite">
              {!canManage
                ? t("printing:pdf.previewAdmins")
                : preview
                  ? preview.recordLabel
                    ? t("printing:pdf.previewOf", {
                        record: preview.recordLabel,
                      })
                    : t("printing:pdf.previewSample")
                  : ""}
            </p>
            {canManage && (
              <div className="flex flex-wrap gap-1">
                {previewUrl && (
                  <Button
                    size="sm"
                    variant="ghost"
                    render={
                      <a
                        href={previewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      />
                    }
                  >
                    <ExternalLink aria-hidden />
                    {t("printing:pdf.open")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  loading={previewing}
                  onClick={() => void refresh()}
                >
                  <RefreshCw aria-hidden />
                  {t("printing:pdf.refresh")}
                </Button>
              </div>
            )}
          </div>
          <div className="relative min-h-72 overflow-hidden rounded-lg border bg-muted/40">
            {previewUrl ? (
              <iframe
                title={t("printing:pdf.previewTitle")}
                src={previewUrl}
                className="h-[50vh] min-h-72 w-full lg:h-[70vh] lg:min-h-[28rem]"
              />
            ) : (
              <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground text-sm">
                <FileText className="size-6" aria-hidden />
                {previewFailed
                  ? t("printing:pdf.previewFailed")
                  : canManage
                    ? t("printing:loading")
                    : t("printing:pdf.previewAdmins")}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-4 rounded-lg border bg-card p-3">
          <LogoField
            slot="logo"
            workspaceId={workspaceId}
            hasLogo={list.hasLogo}
            canManage={canManage && isDefault}
            // The draft is the same, so nothing else redraws the preview.
            onChanged={() => void refresh()}
          />
          <Label
            htmlFor={ids.showLogo}
            className="flex items-center justify-between gap-2 font-normal"
          >
            {t("printing:pdf.showLogo")}
            <Switch
              id={ids.showLogo}
              checked={draft.showLogo}
              disabled={!canManage}
              onCheckedChange={(checked) => set({ showLogo: Boolean(checked) })}
            />
          </Label>
          <LogoField
            slot="watermark"
            workspaceId={workspaceId}
            hasLogo={list.hasWatermark}
            canManage={canManage && isDefault}
            onChanged={() => void refresh()}
          />
          {list.hasWatermark && (
            <Label
              htmlFor={ids.showWatermark}
              className="flex items-center justify-between gap-2 font-normal"
            >
              {t("printing:pdf.showWatermark")}
              <Switch
                id={ids.showWatermark}
                checked={draft.showWatermark}
                disabled={!canManage}
                onCheckedChange={(checked) =>
                  set({ showWatermark: Boolean(checked) })
                }
              />
            </Label>
          )}
          <fieldset className="space-y-2">
            <legend className="font-medium text-sm">
              {t("printing:pdf.accent")}
            </legend>
            <div className="flex flex-wrap gap-2">
              {list.accents.map((accent) => (
                <button
                  key={accent.key}
                  type="button"
                  disabled={!canManage}
                  aria-pressed={draft.accent === accent.key}
                  aria-label={t(ACCENT_KEYS[accent.key] ?? accent.key)}
                  title={t(ACCENT_KEYS[accent.key] ?? accent.key)}
                  onClick={() => set({ accent: accent.key })}
                  className={cn(
                    "size-7 rounded-full border-2 border-transparent ring-offset-2 ring-offset-background disabled:opacity-60",
                    draft.accent === accent.key && "ring-2 ring-ring",
                  )}
                  style={{ backgroundColor: accent.text }}
                />
              ))}
            </div>
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor={ids.font}>{t("printing:pdf.font")}</Label>
            <Select
              value={draft.font}
              disabled={!canManage}
              onValueChange={(value) => {
                const next = list.fonts.find((font) => font === value);
                if (next) set({ font: next as PdfTemplateSettings["font"] });
              }}
            >
              <SelectTrigger id={ids.font} className="w-full">
                <SelectValue>
                  {t(FONT_KEYS[draft.font] ?? draft.font)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {list.fonts.map((font) => (
                  <SelectItem key={font} value={font}>
                    {t(FONT_KEYS[font] ?? font)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">
              {t("printing:pdf.fontHint")}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.header}>{t("printing:pdf.header")}</Label>
            <Textarea
              id={ids.header}
              value={draft.headerText ?? ""}
              maxLength={300}
              rows={3}
              disabled={!canManage}
              placeholder={t("printing:pdf.headerPlaceholder")}
              onFocus={() => setTextField("headerText")}
              onChange={(event) =>
                set({ headerText: event.target.value || null })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.footer}>{t("printing:pdf.footer")}</Label>
            <Input
              id={ids.footer}
              value={draft.footerText ?? ""}
              maxLength={200}
              disabled={!canManage}
              placeholder={t("printing:pdf.footerPlaceholder")}
              onFocus={() => setTextField("footerText")}
              onChange={(event) =>
                set({ footerText: event.target.value || null })
              }
            />
          </div>
          {canManage && (
            <div className="space-y-1.5">
              <p className="text-muted-foreground text-xs">
                {textField === "headerText"
                  ? t("printing:pdf.variablesHeader")
                  : t("printing:pdf.variablesFooter")}
              </p>
              <div className="flex flex-wrap gap-1">
                {VARIABLES.map((variable) => (
                  <Button
                    key={variable.name}
                    size="xs"
                    variant="outline"
                    title={`{{${variable.name}}}`}
                    onClick={() => {
                      const current = draft[textField] ?? "";
                      const max = textField === "headerText" ? 300 : 200;
                      const next = `${current}${current && !current.endsWith(" ") ? " " : ""}{{${variable.name}}}`;
                      if (next.length > max) return;
                      if (textField === "headerText") set({ headerText: next });
                      else set({ footerText: next });
                    }}
                  >
                    {t(variable.key)}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {!isDefault && preview && preview.sections.length > 0 && (
            <SectionList
              keys={preview.sections}
              settings={draft}
              disabled={!canManage}
              onToggle={(key, shown) => toggleKey("hiddenSections", key, shown)}
              onChange={set}
            />
          )}
          {!isDefault && preview && preview.columns.length > 0 && (
            <KeyList
              legend={t("printing:pdf.columns")}
              keys={preview.columns}
              hidden={draft.hiddenColumns}
              disabled={!canManage}
              onToggle={(key, shown) => toggleKey("hiddenColumns", key, shown)}
            />
          )}
          {canManage && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
              {!isDefault && info?.hasOwn && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="me-auto"
                  loading={reset.isPending}
                  onClick={() =>
                    reset.mutate(document, {
                      onSuccess: (next) => {
                        // Going back to the default is the point: what was
                        // typed here goes too.
                        saved(draft, settingsFor(next, document));
                        toast.success(t("printing:pdf.resetDone"));
                      },
                      onError: () => toast.error(t("printing:saveFailed")),
                    })
                  }
                >
                  {t("printing:pdf.reset")}
                </Button>
              )}
              {dirty && (
                <span className="text-muted-foreground text-xs" role="status">
                  {conflict
                    ? t("printing:changedElsewhere")
                    : t("settings:unsavedChanges")}
                </span>
              )}
              <Button
                size="sm"
                disabled={!dirty}
                loading={save.isPending}
                onClick={() =>
                  save.mutate(
                    { document, settings: draft },
                    {
                      onSuccess: (next) => {
                        saved(draft, settingsFor(next, document));
                        toast.success(t("printing:pdf.saved"));
                      },
                      onError: () => toast.error(t("printing:saveFailed")),
                    },
                  )
                }
              >
                {t("printing:save")}
              </Button>
            </div>
          )}
        </div>
      </div>

      <AlertDialog
        open={leavingTo !== null}
        onOpenChange={(open) => !open && setLeavingTo(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("printing:pdf.discardTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("printing:pdf.discardDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("printing:pdf.keepEditing")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => leavingTo && onDocumentChange(leavingTo)}
            >
              {t("printing:pdf.discard")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}

function KeyList({
  legend,
  keys,
  hidden,
  disabled,
  onToggle,
}: {
  legend: string;
  keys: readonly string[];
  hidden: readonly string[];
  disabled: boolean;
  onToggle: (key: string, shown: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-sm">{legend}</legend>
      <div className="flex flex-col gap-1.5">
        {keys.map((key) => (
          <Label key={key} className="flex items-center gap-2 font-normal">
            <Checkbox
              checked={!hidden.includes(key)}
              disabled={disabled}
              onCheckedChange={(checked) => onToggle(key, Boolean(checked))}
            />
            {t(key)}
          </Label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * A document's sections: shown or hidden, the workspace's own wording, and
 * the order they print in.
 */
function SectionList({
  keys,
  settings,
  disabled,
  onToggle,
  onChange,
}: {
  keys: readonly string[];
  settings: PdfTemplateSettings;
  disabled: boolean;
  onToggle: (key: string, shown: boolean) => void;
  onChange: (patch: Partial<PdfTemplateSettings>) => void;
}) {
  const { t } = useTranslation();
  const ordered = orderedSections(keys, settings.sectionOrder);
  const move = (index: number, delta: number) => {
    const next = [...ordered];
    const [key] = next.splice(index, 1);
    if (key === undefined) return;
    next.splice(index + delta, 0, key);
    onChange({ sectionOrder: next });
  };
  const rename = (key: string, value: string) => {
    const titles = { ...settings.sectionTitles };
    if (value.trim()) titles[key] = value;
    else delete titles[key];
    onChange({ sectionTitles: titles });
  };
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-sm">
        {t("printing:pdf.sections")}
      </legend>
      <p className="text-muted-foreground text-xs">
        {t("printing:pdf.sectionsHint")}
      </p>
      <ol className="flex flex-col gap-1.5">
        {ordered.map((key, index) => {
          const name = t(key);
          return (
            <li key={key} className="flex items-center gap-1.5">
              <Checkbox
                checked={!settings.hiddenSections.includes(key)}
                disabled={disabled}
                aria-label={t("printing:pdf.showSection", { name })}
                onCheckedChange={(checked) => onToggle(key, Boolean(checked))}
              />
              <Input
                size="sm"
                value={settings.sectionTitles[key] ?? ""}
                placeholder={name}
                maxLength={120}
                disabled={disabled}
                aria-label={t("printing:pdf.sectionWording", { name })}
                className="min-w-0 flex-1"
                onChange={(event) => rename(key, event.target.value)}
              />
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={disabled || index === 0}
                aria-label={t("printing:pdf.moveUp", { name })}
                title={t("printing:pdf.moveUp", { name })}
                onClick={() => move(index, -1)}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={disabled || index === ordered.length - 1}
                aria-label={t("printing:pdf.moveDown", { name })}
                title={t("printing:pdf.moveDown", { name })}
                onClick={() => move(index, 1)}
              >
                <ArrowDown aria-hidden />
              </Button>
            </li>
          );
        })}
      </ol>
    </fieldset>
  );
}

// Static keys per picture of the default layout (the i18n check reads them).
const SLOT_KEYS = {
  logo: {
    title: "printing:pdf.logo",
    alt: "printing:pdf.logoAlt",
    none: "printing:pdf.noLogo",
    add: "printing:pdf.addLogo",
    remove: "printing:pdf.removeLogo",
    saved: "printing:pdf.logoSaved",
    hint: "printing:pdf.logoHint",
  },
  watermark: {
    title: "printing:pdf.watermark.title",
    alt: "printing:pdf.watermark.alt",
    none: "printing:pdf.watermark.none",
    add: "printing:pdf.watermark.add",
    remove: "printing:pdf.watermark.remove",
    saved: "printing:pdf.watermark.saved",
    hint: "printing:pdf.watermark.hint",
  },
} as const;

function LogoField({
  slot,
  workspaceId,
  hasLogo,
  canManage,
  onChanged,
}: {
  slot: PdfLogoSlot;
  workspaceId: string;
  hasLogo: boolean;
  canManage: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const keys = SLOT_KEYS[slot];
  const upload = useUploadPdfLogo(workspaceId, slot);
  const remove = useDeletePdfLogo(workspaceId, slot);
  const inputRef = useRef<HTMLInputElement>(null);
  const logo = useQuery({
    queryKey: printingKeys.logo(workspaceId, slot),
    queryFn: () => fetchPdfLogo(workspaceId, slot),
    enabled: hasLogo,
  });
  const url = useMemo(
    () => (hasLogo && logo.data ? URL.createObjectURL(logo.data) : null),
    [hasLogo, logo.data],
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.type !== "image/png" && file.type !== "image/jpeg") {
      toast.error(t("printing:pdf.logoType"));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      toast.error(t("printing:pdf.logoTooBig"));
      return;
    }
    upload.mutate(
      { contentType: file.type, data: await readAsDataUrl(file) },
      {
        onSuccess: () => {
          toast.success(t(keys.saved));
          onChanged();
        },
        onError: () => toast.error(t("printing:saveFailed")),
      },
    );
  };

  return (
    <div className="space-y-1.5">
      <p className="font-medium text-sm">{t(keys.title)}</p>
      <div className="flex flex-wrap items-center gap-2">
        {url ? (
          <img
            src={url}
            alt={t(keys.alt)}
            className="h-10 max-w-40 rounded border bg-white object-contain p-1"
          />
        ) : (
          <span className="text-muted-foreground text-xs">{t(keys.none)}</span>
        )}
        {canManage && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => void choose(event)}
            />
            <Button
              size="sm"
              variant="outline"
              loading={upload.isPending}
              onClick={() => inputRef.current?.click()}
            >
              <ImagePlus aria-hidden />
              {hasLogo ? t("printing:pdf.replaceLogo") : t(keys.add)}
            </Button>
            {hasLogo && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t(keys.remove)}
                loading={remove.isPending}
                onClick={() =>
                  remove.mutate(undefined, {
                    onSuccess: onChanged,
                    onError: () => toast.error(t("printing:saveFailed")),
                  })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          </>
        )}
      </div>
      <p className="text-muted-foreground text-xs">{t(keys.hint)}</p>
    </div>
  );
}
