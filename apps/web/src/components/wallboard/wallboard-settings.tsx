import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Link2Off,
  MonitorPlay,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsSection,
} from "@/components/settings-layout";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Wallboard } from "@/fetchers/wallboard/wallboards";
import {
  useCreateWallboard,
  useDeleteWallboard,
  useRevokeWallboardLink,
  useRotateWallboardLink,
  useUpdateWallboard,
} from "@/hooks/mutations/wallboard/use-wallboard-mutations";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import { useFloorWorkCenters } from "@/hooks/queries/production/use-floor";
import { useGetViews } from "@/hooks/queries/view/use-get-views";
import { useWallboards } from "@/hooks/queries/wallboard/use-wallboards";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  BOARD_TARGET,
  CENTER_TARGET,
  type DraftProblem,
  draftFromWallboard,
  draftProblem,
  draftToInput,
  emptyTile,
  MAINTENANCE_TARGET,
  MAX_SLIDES,
  MAX_TILES,
  moveItem,
  newDraft,
  SCHEDULE_TARGET,
  screenUrl,
  type TileDraft,
  type TileKind,
  type WallboardDraft,
} from "@/lib/wallboard/editor";

type Option = { value: string; label: string };

function useProblemText() {
  const { t } = useTranslation();
  return (problem: DraftProblem) => {
    switch (problem) {
      case "name":
        return t("wallboard:editor.problems.name");
      case "nothingToShow":
        return t("wallboard:editor.problems.nothingToShow");
      case "dwell":
        return t("wallboard:editor.problems.dwell");
      case "tileLabel":
        return t("wallboard:editor.problems.tileLabel");
      case "tileColumn":
        return t("wallboard:editor.problems.tileColumn");
      case "tileLabelName":
        return t("wallboard:editor.problems.tileLabelName");
      case "tileNumber":
        return t("wallboard:editor.problems.tileNumber");
    }
  };
}

function useTileKindLabel() {
  const { t } = useTranslation();
  return (kind: TileKind) => {
    switch (kind) {
      case "manual":
        return t("wallboard:editor.tileKinds.manual");
      case "column":
        return t("wallboard:editor.tileKinds.column");
      case "overdue":
        return t("wallboard:editor.tileKinds.overdue");
      case "label":
        return t("wallboard:editor.tileKinds.label");
    }
  };
}

function SimpleSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
}: {
  id?: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  ariaLabel?: string;
}) {
  const current = options.find((option) => option.value === value);
  return (
    <Select value={value} onValueChange={(next) => next && onChange(next)}>
      <SelectTrigger id={id} aria-label={ariaLabel}>
        <SelectValue>{current?.label ?? ""}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TileEditor({
  tile,
  index,
  columns,
  onChange,
  onRemove,
}: {
  tile: TileDraft;
  index: number;
  columns: Option[];
  onChange: (tile: TileDraft) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kindLabel = useTileKindLabel();
  const set = (patch: Partial<TileDraft>) => onChange({ ...tile, ...patch });
  const kinds: TileKind[] = ["manual", "column", "overdue", "label"];
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-sm">
          {t("wallboard:editor.tileNumber", { number: index + 1 })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("wallboard:editor.removeTile")}
          onClick={onRemove}
        >
          <X aria-hidden />
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-label`}>
            {t("wallboard:editor.tileLabel")}
          </Label>
          <Input
            id={`${id}-label`}
            value={tile.label}
            maxLength={60}
            placeholder={t("wallboard:editor.tileLabelPlaceholder")}
            onChange={(event) => set({ label: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-kind`}>{t("wallboard:editor.tileKind")}</Label>
          <SimpleSelect
            id={`${id}-kind`}
            value={tile.kind}
            options={kinds.map((kind) => ({
              value: kind,
              label: kindLabel(kind),
            }))}
            onChange={(kind) => set({ kind: kind as TileKind })}
          />
        </div>
        {tile.kind === "manual" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-value`}>
              {t("wallboard:editor.tileValue")}
            </Label>
            <Input
              id={`${id}-value`}
              inputMode="decimal"
              value={tile.value}
              onChange={(event) =>
                set({ value: event.target.value, valueTouched: true })
              }
            />
          </div>
        )}
        {tile.kind === "column" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-column`}>
              {t("wallboard:editor.tileColumn")}
            </Label>
            <SimpleSelect
              id={`${id}-column`}
              value={tile.columnId}
              options={columns}
              onChange={(columnId) => set({ columnId })}
            />
          </div>
        )}
        {tile.kind === "label" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-labelName`}>
              {t("wallboard:editor.tileLabelName")}
            </Label>
            <Input
              id={`${id}-labelName`}
              value={tile.labelName}
              maxLength={64}
              onChange={(event) => set({ labelName: event.target.value })}
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-unit`}>{t("wallboard:editor.tileUnit")}</Label>
          <Input
            id={`${id}-unit`}
            value={tile.unit}
            maxLength={12}
            placeholder={t("wallboard:editor.tileUnitPlaceholder")}
            onChange={(event) => set({ unit: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-target`}>
            {t("wallboard:editor.tileTarget")}
          </Label>
          <Input
            id={`${id}-target`}
            inputMode="decimal"
            value={tile.target}
            onChange={(event) => set({ target: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-good`}>{t("wallboard:editor.goodWhen")}</Label>
          <SimpleSelect
            id={`${id}-good`}
            value={tile.goodWhen}
            options={[
              { value: "above", label: t("wallboard:editor.goodWhenAbove") },
              { value: "below", label: t("wallboard:editor.goodWhenBelow") },
            ]}
            onChange={(goodWhen) =>
              set({ goodWhen: goodWhen as TileDraft["goodWhen"] })
            }
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-warn`}>{t("wallboard:editor.warnAt")}</Label>
          <Input
            id={`${id}-warn`}
            inputMode="decimal"
            value={tile.warnAt}
            onChange={(event) => set({ warnAt: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-alert`}>{t("wallboard:editor.alertAt")}</Label>
          <Input
            id={`${id}-alert`}
            inputMode="decimal"
            value={tile.alertAt}
            onChange={(event) => set({ alertAt: event.target.value })}
          />
        </div>
      </div>
    </li>
  );
}

export function WallboardDialog({
  projectId,
  workspaceId,
  wallboard,
  open,
  onClose,
  onLink,
}: {
  projectId: string;
  workspaceId: string;
  /** Null creates a new wallboard. */
  wallboard: Wallboard | null;
  open: boolean;
  onClose: () => void;
  onLink: (link: { name: string; path: string }) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const problemText = useProblemText();
  const [draft, setDraft] = useState<WallboardDraft>(() =>
    wallboard ? draftFromWallboard(wallboard) : newDraft(),
  );
  const [showProblem, setShowProblem] = useState(false);
  const create = useCreateWallboard(projectId);
  const update = useUpdateWallboard(projectId);
  const views = useGetViews({ workspaceId, projectId, enabled: open });
  const columns = useGetColumns(projectId);
  const { canReadSchedule, canReadWorkOrders, canReadMaintenance } =
    useWorkspacePermission();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const production = isEnabled("production");
  // Also while a slide has it: turning the app off must not rename the slide.
  const schedule =
    (isEnabled("scheduling") && canReadSchedule() && canReadWorkOrders()) ||
    draft.slides.some(({ target }) => target === SCHEDULE_TARGET);
  const maintenance =
    (isEnabled("maintenance") && canReadMaintenance()) ||
    draft.slides.some(({ target }) => target === MAINTENANCE_TARGET);
  const centers = useFloorWorkCenters(
    workspaceId,
    open && production && canReadWorkOrders(),
  );

  const slideOptions: Option[] = useMemo(() => {
    const shared = (Array.isArray(views.data) ? views.data : []) as {
      id: string;
      name: string;
      access: string;
    }[];
    return [
      { value: BOARD_TARGET, label: t("wallboard:editor.projectBoard") },
      ...shared
        .filter((view) => view.access === "workspace")
        .map((view) => ({ value: view.id, label: view.name })),
      ...(schedule
        ? [{ value: SCHEDULE_TARGET, label: t("wallboard:editor.schedule") }]
        : []),
      ...(maintenance
        ? [
            {
              value: MAINTENANCE_TARGET,
              label: t("wallboard:editor.maintenance"),
            },
          ]
        : []),
      ...(centers.data?.workCenters ?? []).map((center) => ({
        value: `${CENTER_TARGET}${center.id}`,
        label: t("wallboard:editor.workCenter", { name: center.name }),
      })),
    ];
  }, [views.data, centers.data, schedule, maintenance, t]);
  const columnOptions: Option[] = useMemo(
    () =>
      (
        (Array.isArray(columns.data) ? columns.data : []) as {
          id: string;
          name: string;
          group?: string;
        }[]
      )
        .filter((column) => column.group !== "triage")
        .map((column) => ({ value: column.id, label: column.name })),
    [columns.data],
  );

  const problem = draftProblem(draft);
  const pending = create.isPending || update.isPending;
  const set = (patch: Partial<WallboardDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (problem) {
      setShowProblem(true);
      return;
    }
    const json = draftToInput(draft);
    try {
      if (wallboard) {
        await update.mutateAsync({ id: wallboard.id, json });
        toast.success(t("wallboard:toast.saved"));
      } else {
        const created = await create.mutateAsync({ projectId, json });
        toast.success(t("wallboard:toast.created"));
        onLink({ name: created.wallboard.name, path: created.path });
      }
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("wallboard:toast.saveError"),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] gap-0 p-0 sm:max-w-2xl">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => void submit(event)}
        >
          <DialogHeader className="border-border border-b px-6 py-5">
            <DialogTitle>
              {t(
                wallboard
                  ? "wallboard:editor.editTitle"
                  : "wallboard:editor.newTitle",
              )}
            </DialogTitle>
            <DialogDescription>{t("wallboard:editor.hint")}</DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain px-6 py-5 *:shrink-0">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor={`${id}-name`}>
                  {t("wallboard:editor.name")}
                </Label>
                <Input
                  id={`${id}-name`}
                  value={draft.name}
                  maxLength={80}
                  required
                  placeholder={t("wallboard:editor.namePlaceholder")}
                  onChange={(event) => set({ name: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-theme`}>
                  {t("wallboard:editor.theme")}
                </Label>
                <SimpleSelect
                  id={`${id}-theme`}
                  value={draft.theme}
                  options={[
                    { value: "dark", label: t("wallboard:editor.themeDark") },
                    { value: "light", label: t("wallboard:editor.themeLight") },
                  ]}
                  onChange={(theme) =>
                    set({ theme: theme as WallboardDraft["theme"] })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-3 sm:pt-6">
                <Label htmlFor={`${id}-clock`}>
                  {t("wallboard:editor.showClock")}
                </Label>
                <Switch
                  id={`${id}-clock`}
                  checked={draft.showClock}
                  onCheckedChange={(showClock) => set({ showClock })}
                />
              </div>
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium text-sm">
                {t("wallboard:editor.slides")}
              </legend>
              <p className="text-muted-foreground text-xs">
                {t("wallboard:editor.slidesHint")}
              </p>
              <ol className="flex flex-col gap-2">
                {draft.slides.map((slide, index) => (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
                    key={index}
                    className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-2"
                  >
                    <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                      <Label htmlFor={`${id}-slide-${index}`}>
                        {t("wallboard:editor.slideShows", {
                          number: index + 1,
                        })}
                      </Label>
                      <SimpleSelect
                        id={`${id}-slide-${index}`}
                        value={slide.target}
                        options={slideOptions}
                        onChange={(target) =>
                          set({
                            slides: draft.slides.map((item, at) =>
                              at === index ? { ...item, target } : item,
                            ),
                          })
                        }
                      />
                    </div>
                    {/* One-line label, so both fields' inputs line up. */}
                    <div className="flex flex-col gap-1.5">
                      <Label
                        htmlFor={`${id}-dwell-${index}`}
                        className="whitespace-nowrap"
                      >
                        {t("wallboard:editor.dwell")}
                      </Label>
                      <Input
                        id={`${id}-dwell-${index}`}
                        className="w-28"
                        inputMode="numeric"
                        value={slide.dwellSeconds}
                        onChange={(event) =>
                          set({
                            slides: draft.slides.map((item, at) =>
                              at === index
                                ? { ...item, dwellSeconds: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </div>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("wallboard:editor.moveUp")}
                        disabled={index === 0}
                        onClick={() =>
                          set({
                            slides: moveItem(draft.slides, index, index - 1),
                          })
                        }
                      >
                        <ArrowUp aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("wallboard:editor.moveDown")}
                        disabled={index === draft.slides.length - 1}
                        onClick={() =>
                          set({
                            slides: moveItem(draft.slides, index, index + 1),
                          })
                        }
                      >
                        <ArrowDown aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("wallboard:editor.removeSlide")}
                        onClick={() =>
                          set({
                            slides: draft.slides.filter(
                              (_, at) => at !== index,
                            ),
                          })
                        }
                      >
                        <X aria-hidden />
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={draft.slides.length >= MAX_SLIDES}
                  onClick={() =>
                    set({
                      slides: [
                        ...draft.slides,
                        { target: BOARD_TARGET, dwellSeconds: "30" },
                      ],
                    })
                  }
                >
                  <Plus aria-hidden />
                  {t("wallboard:editor.addSlide")}
                </Button>
              </div>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium text-sm">
                {t("wallboard:editor.tiles")}
              </legend>
              <p className="text-muted-foreground text-xs">
                {t("wallboard:editor.tilesHint")}
              </p>
              <ol className="flex flex-col gap-2">
                {draft.tiles.map((tile, index) => (
                  <TileEditor
                    key={tile.id ?? `new-${index}`}
                    tile={tile}
                    index={index}
                    columns={columnOptions}
                    onChange={(next) =>
                      set({
                        tiles: draft.tiles.map((item, at) =>
                          at === index ? next : item,
                        ),
                      })
                    }
                    onRemove={() =>
                      set({
                        tiles: draft.tiles.filter((_, at) => at !== index),
                      })
                    }
                  />
                ))}
              </ol>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={draft.tiles.length >= MAX_TILES}
                  onClick={() => set({ tiles: [...draft.tiles, emptyTile()] })}
                >
                  <Plus aria-hidden />
                  {t("wallboard:editor.addTile")}
                </Button>
              </div>
            </fieldset>

            {showProblem && problem && (
              <p role="alert" className="text-destructive text-sm">
                {problemText(problem)}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2 border-border border-t px-6 py-4 sm:gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("wallboard:editor.cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {t(
                wallboard ? "wallboard:editor.save" : "wallboard:editor.create",
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WallboardLinkDialog({
  link,
  onClose,
}: {
  link: { name: string; path: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const url = link ? screenUrl(link.path) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success(t("wallboard:toast.copied"));
    } catch {
      toast.error(t("wallboard:toast.copyError"));
    }
  };
  return (
    <Dialog
      open={link !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("wallboard:link.title")}</DialogTitle>
          <DialogDescription>{link?.name}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wallboard-link-url">
              {t("wallboard:link.label")}
            </Label>
            <div className="flex gap-2">
              <Input
                id="wallboard-link-url"
                readOnly
                value={url}
                className="font-mono text-xs"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button variant="outline" onClick={() => void copy()}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {t("wallboard:link.copy")}
              </Button>
            </div>
          </div>
          <Alert variant="warning">
            <AlertDescription>{t("wallboard:link.once")}</AlertDescription>
          </Alert>
          <p className="text-muted-foreground text-sm">
            {t("wallboard:link.howTo")}
          </p>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            render={<a href={url} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLink aria-hidden />
            {t("wallboard:link.open")}
          </Button>
          <Button onClick={onClose}>{t("wallboard:link.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An icon button of a wallboard row: a short tooltip, a named label. */
function RowAction({
  tooltip,
  label,
  onClick,
  children,
}: {
  tooltip: string;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function WallboardRow({
  wallboard,
  locale,
  onEdit,
  onNewLink,
  onRevoke,
  onDelete,
}: {
  wallboard: Wallboard;
  locale: string;
  onEdit: () => void;
  onNewLink: () => void;
  onRevoke: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const seen = wallboard.link.lastSeenAt
    ? new Date(wallboard.link.lastSeenAt).toLocaleString(locale, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : null;
  return (
    <li className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3 last:border-b-0">
      <MonitorPlay className="size-4 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-sm">{wallboard.name}</p>
        <p className="text-muted-foreground text-xs">
          {t("wallboard:settings.summary", {
            slides: wallboard.slides.length,
            tiles: wallboard.tiles.length,
          })}
          {wallboard.owner &&
            ` · ${t("wallboard:settings.readsAs", { name: wallboard.owner.name })}`}
        </p>
        <p className="text-muted-foreground text-xs">
          {wallboard.link.active
            ? seen
              ? t("wallboard:settings.linkSeen", {
                  start: wallboard.link.tokenStart ?? "",
                  time: seen,
                })
              : t("wallboard:settings.linkNeverSeen", {
                  start: wallboard.link.tokenStart ?? "",
                })
            : t("wallboard:settings.linkOff")}
        </p>
      </div>
      {!wallboard.owner && (
        <Badge variant="warning">{t("wallboard:settings.noOwner")}</Badge>
      )}
      <div className="flex gap-1">
        <RowAction
          tooltip={t("wallboard:settings.edit")}
          label={t("wallboard:settings.editNamed", { name: wallboard.name })}
          onClick={onEdit}
        >
          <Pencil aria-hidden />
        </RowAction>
        <RowAction
          tooltip={t("wallboard:settings.newLink")}
          label={t("wallboard:settings.newLinkNamed", {
            name: wallboard.name,
          })}
          onClick={onNewLink}
        >
          <Link2 aria-hidden />
        </RowAction>
        {wallboard.link.active && (
          <RowAction
            tooltip={t("wallboard:settings.revokeLink")}
            label={t("wallboard:settings.revokeLinkNamed", {
              name: wallboard.name,
            })}
            onClick={onRevoke}
          >
            <Link2Off aria-hidden />
          </RowAction>
        )}
        <RowAction
          tooltip={t("wallboard:settings.deleteShort")}
          label={t("wallboard:settings.delete", { name: wallboard.name })}
          onClick={onDelete}
        >
          <Trash2 aria-hidden />
        </RowAction>
      </div>
    </li>
  );
}

type Confirm = {
  kind: "newLink" | "revoke" | "delete";
  wallboard: Wallboard;
} | null;

export default function WallboardSettings({
  projectId,
  workspaceId,
}: {
  projectId: string;
  workspaceId: string;
}) {
  const { t, i18n } = useTranslation();
  const wallboards = useWallboards(projectId);
  const [editing, setEditing] = useState<Wallboard | "new" | null>(null);
  const [link, setLink] = useState<{ name: string; path: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const rotate = useRotateWallboardLink(projectId);
  const revoke = useRevokeWallboardLink(projectId);
  const remove = useDeleteWallboard(projectId);

  const runConfirm = async () => {
    if (!confirm) return;
    try {
      if (confirm.kind === "newLink") {
        const created = await rotate.mutateAsync(confirm.wallboard.id);
        setLink({ name: created.wallboard.name, path: created.path });
      } else if (confirm.kind === "revoke") {
        await revoke.mutateAsync(confirm.wallboard.id);
        toast.success(t("wallboard:toast.linkOff"));
      } else {
        await remove.mutateAsync(confirm.wallboard.id);
        toast.success(t("wallboard:toast.deleted"));
      }
      setConfirm(null);
    } catch {
      toast.error(t("wallboard:toast.saveError"));
    }
  };

  const confirmText =
    confirm?.kind === "newLink"
      ? {
          title: t("wallboard:confirm.newLinkTitle"),
          body: t("wallboard:confirm.newLinkBody"),
          action: t("wallboard:confirm.newLinkAction"),
        }
      : confirm?.kind === "revoke"
        ? {
            title: t("wallboard:confirm.revokeTitle"),
            body: t("wallboard:confirm.revokeBody"),
            action: t("wallboard:confirm.revokeAction"),
          }
        : {
            title: t("wallboard:confirm.deleteTitle"),
            body: t("wallboard:confirm.deleteBody"),
            action: t("wallboard:confirm.deleteAction"),
          };

  const list = wallboards.data ?? [];
  return (
    <SettingsSection
      title={t("wallboard:settings.listTitle")}
      description={t("wallboard:settings.listHint")}
      actions={
        list.length > 0 ? (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("wallboard:settings.new")}
          </Button>
        ) : undefined
      }
    >
      {wallboards.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : wallboards.isError ? (
        <div className="flex items-center gap-3 text-muted-foreground text-sm">
          <span>{t("wallboard:settings.loadError")}</span>
          <Button
            variant="outline"
            size="xs"
            onClick={() => wallboards.refetch()}
          >
            {t("wallboard:settings.retry")}
          </Button>
        </div>
      ) : list.length === 0 ? (
        <SettingsEmptyState
          icon={<MonitorPlay />}
          title={t("wallboard:settings.emptyTitle")}
          description={t("wallboard:settings.emptyBody")}
          action={
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus aria-hidden />
              {t("wallboard:settings.new")}
            </Button>
          }
        />
      ) : (
        <ul className="rounded-lg border border-border bg-card">
          {list.map((wallboard) => (
            <WallboardRow
              key={wallboard.id}
              wallboard={wallboard}
              locale={i18n.language}
              onEdit={() => setEditing(wallboard)}
              onNewLink={() => setConfirm({ kind: "newLink", wallboard })}
              onRevoke={() => setConfirm({ kind: "revoke", wallboard })}
              onDelete={() => setConfirm({ kind: "delete", wallboard })}
            />
          ))}
        </ul>
      )}

      {editing && (
        <WallboardDialog
          key={editing === "new" ? "new" : editing.id}
          projectId={projectId}
          workspaceId={workspaceId}
          wallboard={editing === "new" ? null : editing}
          open
          onClose={() => setEditing(null)}
          onLink={setLink}
        />
      )}
      <WallboardLinkDialog link={link} onClose={() => setLink(null)} />
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmText.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmText.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("wallboard:editor.cancel")}
            </AlertDialogClose>
            <Button
              variant={confirm?.kind === "newLink" ? "default" : "destructive"}
              loading={rotate.isPending || revoke.isPending || remove.isPending}
              onClick={() => void runConfirm()}
            >
              {confirmText.action}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsSection>
  );
}
