import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useDrawing } from "@/hooks/queries/quality/use-drawings";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { cn } from "@/lib/cn";
import { recordPreviewFile } from "@/lib/record-files/preview";
import { BalloonMark } from "./balloon-mark";
import { DrawingSheet } from "./drawing-sheet";

/** Large enough to read a size beside its balloon in the low panel. */
const READING_ZOOM = 2.6;

/** The characteristic whose reading is being taken. */
export type ReadingCheck = {
  key: string;
  name: string;
  drawingId: string;
  balloonNumber: number | null;
};

/**
 * The drawing with the balloon of the reading in hand, so an inspector sees
 * where to measure. Nothing shows for a drawing this person may not open and
 * for a 3D file: readings never depend on it.
 */
export function ReadingDrawing({
  workspaceId,
  check,
}: {
  workspaceId: string;
  check: ReadingCheck;
}) {
  const { t } = useTranslation();
  const panel = useId();
  const [open, setOpen] = useState(true);
  const [page, setPage] = useState(1);
  const drawing = useDrawing(workspaceId, check.drawingId).data;
  const files = useRecordFiles(
    { workspaceId, recordType: "drawing", recordId: check.drawingId },
    Boolean(drawing?.file && drawing.file.kind !== "model"),
  );
  const balloon = drawing?.balloons.find((row) => row.key === check.key);
  const place = balloon?.place?.page;
  const balloonId = balloon?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: also when the next reading's balloon is on the same page
  useEffect(() => {
    if (place) setPage(place);
  }, [balloonId, place]);

  const stored = files.data?.files.find((row) => row.id === drawing?.file?.id);
  const preview = stored ? recordPreviewFile(stored) : null;
  const kind = drawing?.file?.kind;
  if (!drawing || !preview || !kind || kind === "model") return null;
  return (
    <section
      aria-label={t("quality:drawings.reading.label")}
      className="z-20 mb-3 overflow-hidden rounded-md border border-border bg-card lg:sticky lg:top-0"
    >
      <div className="flex min-h-9 items-center gap-2 px-3 py-1">
        {check.balloonNumber !== null && (
          <BalloonMark number={check.balloonNumber} />
        )}
        <span className="min-w-0 flex-1 truncate text-sm" role="status">
          {check.name}
          <span className="text-muted-foreground text-xs">
            {` · ${drawing.number}`}
          </span>
        </span>
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((current) => !current)}
        >
          {open
            ? t("quality:drawings.reading.hide")
            : t("quality:drawings.reading.show")}
          <ChevronDown
            aria-hidden
            className={cn("transition-transform", open && "rotate-180")}
          />
        </Button>
      </div>
      <div id={panel} hidden={!open}>
        {open && (
          <DrawingSheet
            className="h-64 rounded-none border-0 border-t lg:h-72"
            source={{ url: preview.url, kind }}
            pages={drawing.pages}
            page={page}
            onPageChange={setPage}
            // Only what is on the released drawing, never what still waits.
            balloons={drawing.balloons.filter((row) => row.state === "kept")}
            selected={balloonId ? [balloonId] : []}
            onSelect={() => undefined}
            startZoom={READING_ZOOM}
          />
        )}
      </div>
    </section>
  );
}
