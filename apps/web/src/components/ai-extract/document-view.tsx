import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ReadPlace } from "@/fetchers/ai-extract/readings";
import { useReadingPage } from "@/hooks/queries/ai-extract/use-readings";

/**
 * The document's page as a picture, with the place of the field in focus
 * outlined. Boxes are fractions of the page from its top left, so they fit
 * the picture at any width.
 */
export function DocumentView({
  workspaceId,
  readingId,
  pageCount,
  page,
  onPage,
  place,
}: {
  workspaceId: string;
  readingId: string;
  pageCount: number;
  page: number;
  onPage: (page: number) => void;
  place: ReadPlace | null;
}) {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const image = useReadingPage(workspaceId, readingId, page, pageCount > 0);
  const box = place && place.page === page ? place.box : null;

  // Brings the box into the frame without moving the rest of the page.
  useEffect(() => {
    const frame = frameRef.current;
    const target = boxRef.current;
    if (!frame || !target || !box || !image.url) return;
    const top = target.offsetTop - frame.clientHeight / 3;
    frame.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }, [box, image.url]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {pageCount > 1 && (
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={page <= 1}
            aria-label={t("ai:extract.review.previousPage")}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("ai:extract.review.page", { page, total: pageCount })}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={page >= pageCount}
            aria-label={t("ai:extract.review.nextPage")}
            onClick={() => onPage(page + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      )}
      <div
        ref={frameRef}
        className="max-h-[50dvh] overflow-auto rounded-lg border bg-muted/40 lg:max-h-[calc(100dvh-10rem)]"
        data-testid="document-view"
      >
        {image.url ? (
          <div className="relative">
            <img
              src={image.url}
              alt={t("ai:extract.review.pageAlt", { page })}
              className="block h-auto w-full bg-white"
            />
            {box && (
              <div
                ref={boxRef}
                aria-hidden
                data-testid="document-place"
                className="pointer-events-none absolute rounded-sm bg-primary/15 ring-2 ring-primary"
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.w * 100}%`,
                  height: `${box.h * 100}%`,
                }}
              />
            )}
          </div>
        ) : image.isError ? (
          <p className="px-4 py-10 text-center text-muted-foreground text-sm">
            {t("ai:extract.review.pageFailed")}
          </p>
        ) : (
          <Skeleton className="aspect-[1/1.4] w-full" />
        )}
      </div>
    </div>
  );
}
