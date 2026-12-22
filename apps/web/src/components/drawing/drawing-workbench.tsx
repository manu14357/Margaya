import { ModelViewer } from "@margaya/file-preview";
import { Merge, Plus, ScanText, Sparkles, Trash2 } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePreviewLabels } from "@/components/file-preview/use-file-preview-labels";
import { useResolvedTheme } from "@/components/file-preview/use-resolved-theme";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Drawing, ReadResult } from "@/fetchers/quality/drawing";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import {
  useDrawingCallouts,
  useReadDrawing,
  useSetDrawingFile,
} from "@/hooks/queries/quality/use-drawings";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { aiErrorCode, aiErrorKey } from "@/lib/ai/format";
import { recordPreviewFile } from "@/lib/record-files/preview";
import { toast } from "@/lib/toast";
import { errorText } from "../quality/quality-states";
import { SectionEmpty } from "../quality/quality-ui";
import { BalloonForm } from "./balloon-form";
import { BalloonList } from "./balloon-list";
import { FileField } from "./drawing-dialogs";
import { isUnsure } from "./drawing-labels";
import { DrawingSheet, type SheetArea, type SheetMode } from "./drawing-sheet";
import { balloonAt, type useBalloonEditor } from "./use-balloon-editor";

/** What a reading found, in one sentence. */
function useReadToast() {
  const { t } = useTranslation();
  return ({ found }: ReadResult, withAi: boolean) => {
    const fresh = found.added + found.changed + found.removed;
    if (!withAi && !found.hasText) {
      toast.info(t("quality:drawings.read.noText"));
    } else if (fresh === 0) {
      toast.info(t("quality:drawings.read.nothing"));
    } else {
      toast.success(
        t("quality:drawings.read.found", { count: fresh }),
        found.leftOut > 0
          ? {
              description: t("quality:drawings.read.leftOut", {
                count: found.leftOut,
              }),
            }
          : undefined,
      );
    }
  };
}

/** The sheet with its tools, and the balloons beside (or under) it. */
export function DrawingWorkbench({
  workspaceId,
  drawing,
  editing,
  editor,
}: {
  workspaceId: string;
  drawing: Drawing;
  editing: boolean;
  editor: ReturnType<typeof useBalloonEditor>;
}) {
  const { t } = useTranslation();
  const { shown, chosen, typing } = editor;
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<SheetMode>("select");
  const [filter, setFilter] = useState<"all" | "open">("all");
  const files = useRecordFiles({
    workspaceId,
    recordType: "drawing",
    recordId: drawing.id,
  });
  const stored = files.data?.files.find((row) => row.id === drawing.file?.id);
  const preview = stored ? recordPreviewFile(stored) : null;
  const flat = drawing.file !== null && drawing.file.kind !== "model";
  const callouts = useDrawingCallouts(drawing, editing && flat);
  const ai = useAiAvailability(null, "quality");
  const read = useReadDrawing(workspaceId, drawing.id);
  const tellFound = useReadToast();
  const waiting = shown.filter((row) => row.state === "proposed");
  const sure = waiting.filter((row) => !isUnsure(row));
  // The filter goes by itself once everything is checked.
  const rows = filter === "open" && waiting.length > 0 ? waiting : shown;
  const single = chosen.length === 1 ? chosen[0] : undefined;
  // "No" to a changed or removed one is a decision of its own.
  const mayDismissAll = waiting.every(
    (row) => row.change !== "changed" && row.change !== "removed",
  );

  // Text that already has a balloon is not offered again.
  const free = useMemo(() => {
    const taken = shown.flatMap((row) => row.boxes);
    return (callouts.data?.callouts ?? []).filter((callout) => {
      const x = callout.box.x + callout.box.width / 2;
      const y = callout.box.y + callout.box.height / 2;
      return !taken.some(
        (box) =>
          box.page === callout.page &&
          x >= box.x &&
          x <= box.x + box.width &&
          y >= box.y &&
          y <= box.y + box.height,
      );
    });
  }, [callouts.data, shown]);

  const leadPage = single?.place?.page;
  const leadId = single?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: also when another balloon of the same page is chosen
  useEffect(() => {
    if (leadPage) setPage(leadPage);
  }, [leadId, leadPage]);

  /** Without a target the file's own text is read; no model is asked. */
  const start = (target: { page: number; area?: SheetArea } | null) => {
    setMode("select");
    read.mutate(target, {
      onSuccess: (result) => {
        tellFound(result, target !== null);
        if (result.found.added + result.found.changed > 0) setFilter("open");
      },
      onError: (error) =>
        toast.error(
          aiErrorCode(error)
            ? t(aiErrorKey(error))
            : errorText(error, t("quality:toast.saveError")),
        ),
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && mode !== "select") {
      event.stopPropagation();
      setMode("select");
    }
  };

  const tools =
    editing &&
    flat &&
    (mode === "select" ? (
      <>
        <Button
          size="xs"
          variant="outline"
          disabled={read.isPending}
          onClick={() => setMode("place")}
        >
          <Plus aria-hidden />
          {t("quality:drawings.tools.place")}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          loading={read.isPending && read.variables === null}
          disabled={read.isPending}
          onClick={() => start(null)}
        >
          <ScanText aria-hidden />
          {t("quality:drawings.tools.find")}
        </Button>
        {ai.available && ai.canUse && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost"
                  loading={read.isPending && read.variables !== null}
                  disabled={read.isPending}
                />
              }
            >
              <Sparkles aria-hidden />
              {t("quality:drawings.tools.ai")}
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem onClick={() => start({ page })}>
                {t("quality:drawings.tools.aiPage")}
              </MenuItem>
              <MenuItem onClick={() => setMode("area")}>
                {t("quality:drawings.tools.aiArea")}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </>
    ) : (
      <>
        <span role="status" className="min-w-0 px-1 text-xs">
          {mode === "place"
            ? t("quality:drawings.tools.placeHint")
            : t("quality:drawings.tools.areaHint")}
        </span>
        <Button size="xs" variant="outline" onClick={() => setMode("select")}>
          {mode === "place"
            ? t("quality:drawings.tools.done")
            : t("common:actions.cancel")}
        </Button>
      </>
    ));

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape leaves the tool in use, wherever the focus is
    <div
      onKeyDown={onKeyDown}
      className="grid min-w-0 gap-4 lg:h-[max(34rem,calc(100dvh-11rem))] lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_25rem]"
    >
      {!drawing.file ? (
        <MissingFile
          workspaceId={workspaceId}
          drawing={drawing}
          editing={editing}
        />
      ) : files.isPending ? (
        <Skeleton className="h-[55dvh] min-h-80 w-full lg:h-full" />
      ) : drawing.file.kind === "model" ? (
        <DrawingModel preview={preview} />
      ) : preview ? (
        <DrawingSheet
          className="h-[55dvh] min-h-80 lg:h-full"
          source={{ url: preview.url, kind: drawing.file.kind }}
          pages={drawing.pages}
          page={page}
          onPageChange={setPage}
          balloons={shown}
          selected={chosen.map((row) => row.id)}
          onSelect={editor.select}
          onMove={
            editing
              ? (id, place) => editor.save(id, { place: { page, ...place } })
              : undefined
          }
          mode={mode}
          onPlace={(point) => editor.place(balloonAt(free, page, point))}
          onArea={(area) => start({ page, area })}
          targets={free
            .filter((callout) => callout.page === page)
            .map((callout) => ({ page, ...callout.box }))}
          toolbar={tools}
        />
      ) : (
        <SectionEmpty>{t("quality:drawings.sheet.failed")}</SectionEmpty>
      )}
      <section
        aria-label={t("quality:drawings.characteristics")}
        className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card"
      >
        <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-border border-b px-3 py-1.5">
          <h2 className="font-semibold text-sm">
            {t("quality:drawings.characteristics")}
          </h2>
          <span className="text-muted-foreground text-xs tabular-nums">
            {shown.length}
          </span>
          {editing && drawing.file?.kind === "model" && (
            <Button
              size="xs"
              variant="outline"
              className="ms-auto"
              onClick={() => editor.place({})}
            >
              <Plus aria-hidden />
              {t("quality:drawings.tools.add")}
            </Button>
          )}
          {waiting.length > 0 && (
            <ToggleGroup
              size="sm"
              variant="outline"
              className="ms-auto"
              aria-label={t("quality:drawings.filter.label")}
              value={[filter]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === "all" || next === "open") setFilter(next);
              }}
            >
              <ToggleGroupItem value="all">
                {t("quality:drawings.filter.all")}
              </ToggleGroupItem>
              <ToggleGroupItem value="open">
                {t("quality:drawings.filter.open")}
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
        {editing && waiting.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-border border-b bg-warning/8 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 basis-32">
              {t("quality:drawings.toCheck", { count: waiting.length })}
            </span>
            {sure.length > 0 && (
              <Button
                size="xs"
                variant="outline"
                disabled={editor.busy}
                onClick={() =>
                  editor.decide(
                    sure.map((row) => row.id),
                    true,
                  )
                }
              >
                {t("quality:drawings.acceptAll", { count: sure.length })}
              </Button>
            )}
            {mayDismissAll && (
              <Button
                size="xs"
                variant="ghost"
                disabled={editor.busy}
                onClick={() =>
                  editor.decide(
                    waiting.map((row) => row.id),
                    false,
                  )
                }
              >
                {t("quality:drawings.dismissAll")}
              </Button>
            )}
          </div>
        )}
        {chosen.length > 1 && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-border border-b bg-muted/40 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1">
              {t("quality:drawings.selected", { count: chosen.length })}
            </span>
            {editing && (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={editor.busy}
                  onClick={() => editor.merge(chosen)}
                >
                  <Merge aria-hidden />
                  {t("quality:drawings.merge")}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={editor.busy}
                  onClick={() => editor.remove(chosen)}
                >
                  <Trash2 aria-hidden />
                  {t("common:actions.remove")}
                </Button>
              </>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1 lg:overflow-y-auto">
          {single && (
            <BalloonForm
              key={single.id}
              drawingId={drawing.id}
              balloon={single}
              canEdit={editing}
              autoFocus={typing === single.id}
              onSave={(body) => editor.save(single.id, body)}
              onRemove={() => editor.remove([single])}
            />
          )}
          {shown.length === 0 ? (
            <p className="px-3 py-6 text-center text-muted-foreground text-sm">
              {editing && flat
                ? t("quality:drawings.emptyHint")
                : t("quality:drawings.emptyReader")}
            </p>
          ) : (
            <BalloonList
              balloons={rows}
              selected={chosen.map((row) => row.id)}
              onSelect={editor.select}
              onDecide={
                editing ? (id, keep) => editor.decide([id], keep) : undefined
              }
            />
          )}
        </div>
      </section>
    </div>
  );
}

function MissingFile({
  workspaceId,
  drawing,
  editing,
}: {
  workspaceId: string;
  drawing: Drawing;
  editing: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const setFile = useSetDrawingFile(workspaceId, drawing);
  return (
    <div className="flex min-h-60 flex-col items-center justify-center gap-3 rounded-md border border-border border-dashed p-6 text-center text-muted-foreground text-sm">
      {t("quality:drawings.noFile")}
      {editing && (
        <FileField
          id={id}
          file={null}
          busy={setFile.isPending}
          onFile={(file) =>
            setFile.mutate(file, {
              onError: (error) =>
                toast.error(errorText(error, t("quality:toast.saveError"))),
            })
          }
        />
      )}
    </div>
  );
}

/** A 3D file has no sheet to put balloons on: its sizes are the list. */
function DrawingModel({
  preview,
}: {
  preview: ReturnType<typeof recordPreviewFile>;
}) {
  const { t } = useTranslation();
  const labels = useFilePreviewLabels(t("common:filePreview.openInNewTab"));
  const theme = useResolvedTheme();
  if (!preview) {
    return <SectionEmpty>{t("quality:drawings.sheet.failed")}</SectionEmpty>;
  }
  return (
    <div className="h-[55dvh] min-h-80 overflow-hidden rounded-md border border-border bg-card lg:h-full">
      <ModelViewer
        className="margaya-file-preview"
        source={{
          name: preview.name,
          mimeType: preview.mimeType,
          size: preview.size,
          url: preview.url,
          credentials: "include",
          ...(preview.webModelUrl
            ? { webModel: { url: preview.webModelUrl } }
            : {}),
        }}
        labels={labels}
        theme={theme}
      />
    </div>
  );
}
