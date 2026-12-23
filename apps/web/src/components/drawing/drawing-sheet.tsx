import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minus,
  Plus,
  TriangleAlert,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Balloon, DrawingBox } from "@/fetchers/quality/drawing";
import { cn } from "@/lib/cn";
import { BalloonMark, balloonTone } from "./balloon-mark";
import {
  type OpenSheet,
  type SheetSource,
  useSheetImage,
} from "./use-sheet-image";

// One page of a drawing with its balloons on it. The page scrolls in its
// frame, so touch, trackpad and scroll bars pan it the way every other page
// does; the balloons are buttons placed by shares of the page, so they stay
// on their callouts at any zoom.

const MAX_ZOOM = 8;
const ZOOM_STEP = 1.4;
/** How far a pointer moves before a press becomes a drag. */
const DRAG_SLOP = 4;
const NUDGE = 0.004;
const clamp = (value: number, low = 0, high = 1) =>
  Math.min(high, Math.max(low, value));

export type SheetPoint = { x: number; y: number };
export type SheetArea = SheetPoint & { width: number; height: number };
/** What a press on the sheet does. */
export type SheetMode = "select" | "place" | "area";

export type DrawingSheetProps = {
  source: SheetSource;
  pages: { width: number; height: number }[];
  page: number;
  onPageChange: (page: number) => void;
  balloons: Balloon[];
  selected: readonly string[];
  /** With `add`, the balloon joins the selection instead of replacing it. */
  onSelect: (id: string | null, add: boolean) => void;
  /** Left out, the sheet is for reading only. */
  onMove?: (id: string, place: SheetPoint) => void;
  mode?: SheetMode;
  onPlace?: (point: SheetPoint) => void;
  onArea?: (area: SheetArea) => void;
  /** Callouts that can be tapped while placing. */
  targets?: DrawingBox[];
  /** Balloons with something to check, listed under the page buttons. */
  toolbar?: ReactNode;
  /** 1 fits the page. */
  startZoom?: number;
  className?: string;
};

/** Draws one page of a PDF at the width it is shown at. */
function PdfSheet({
  sheet,
  page,
  width,
}: {
  sheet: Extract<OpenSheet, { kind: "pdf" }>;
  page: number;
  width: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useRef(0);
  useEffect(() => {
    const target = canvas.current;
    if (!target || width < 1) return;
    const abort = new AbortController();
    // The first picture comes at once; while zooming, only the last size.
    const timer = setTimeout(
      () => {
        sheet.pages.draw(page, target, width, abort.signal).then(
          () => {
            drawn.current = page;
          },
          () => undefined,
        );
      },
      drawn.current === page ? 160 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [sheet, page, width]);
  return (
    <canvas
      ref={canvas}
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}

export function DrawingSheet({
  source,
  pages,
  page,
  onPageChange,
  balloons,
  selected,
  onSelect,
  onMove,
  mode = "select",
  onPlace,
  onArea,
  targets = [],
  toolbar,
  startZoom = 1,
  className,
}: DrawingSheetProps) {
  const { t } = useTranslation();
  const { sheet, failed, retry } = useSheetImage(source);
  const frame = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(startZoom);
  const [drag, setDrag] = useState<(SheetPoint & { id: string }) | null>(null);
  const [area, setArea] = useState<SheetArea | null>(null);
  const size = pages[page - 1] ?? { width: 4, height: 3 };
  const aspect = size.width / size.height;
  // Fits the page: whole on wide frames, by its width on narrow ones.
  const fit = Math.max(
    0,
    Math.min(
      frameSize.width - 16,
      Math.max((frameSize.height - 16) * aspect, (frameSize.width - 16) * 0.6),
    ),
  );
  const width = Math.round(fit * zoom);
  const height = Math.round(width / aspect);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () =>
      setFrameSize({
        width: element.clientWidth,
        height: element.clientHeight,
      });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Zooming keeps one point of the page where it is on the screen.
  const anchor = useRef<{ x: number; y: number; left: number; top: number }>(
    undefined,
  );
  const zoomTo = useCallback(
    (
      next: (zoom: number) => number,
      at?: { clientX: number; clientY: number },
    ) => {
      const element = frame.current;
      const sheetBox = paper.current?.getBoundingClientRect();
      if (!element || !sheetBox || sheetBox.width === 0) return;
      const frameBox = element.getBoundingClientRect();
      const left = at ? at.clientX - frameBox.left : element.clientWidth / 2;
      const top = at ? at.clientY - frameBox.top : element.clientHeight / 2;
      anchor.current = {
        x: (frameBox.left + left - sheetBox.left) / sheetBox.width,
        y: (frameBox.top + top - sheetBox.top) / sheetBox.height,
        left,
        top,
      };
      setZoom((current) => clamp(next(current), 1, MAX_ZOOM));
    },
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new size is laid out
  useLayoutEffect(() => {
    const element = frame.current;
    const point = anchor.current;
    const sheetElement = paper.current;
    if (!element || !point || !sheetElement) return;
    anchor.current = undefined;
    element.scrollLeft = sheetElement.offsetLeft + point.x * width - point.left;
    element.scrollTop = sheetElement.offsetTop + point.y * height - point.top;
  }, [width]);

  // Ctrl and the wheel, and two fingers. Both have to stop the browser's own
  // zoom, which React's passive listeners can't.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo((current) => current * Math.exp(-event.deltaY / 300), event);
    };
    let pinch = 0;
    const spread = (touches: TouchList) => {
      const [a, b] = [touches[0], touches[1]];
      if (!a || !b) return null;
      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        clientX: (a.clientX + b.clientX) / 2,
        clientY: (a.clientY + b.clientY) / 2,
      };
    };
    const touch = (event: TouchEvent) => {
      const now = event.touches.length === 2 ? spread(event.touches) : null;
      if (!now) {
        pinch = 0;
        return;
      }
      event.preventDefault();
      if (pinch > 0) {
        const by = now.distance / pinch;
        zoomTo((current) => current * by, now);
      }
      pinch = now.distance;
    };
    element.addEventListener("wheel", wheel, { passive: false });
    element.addEventListener("touchstart", touch, { passive: false });
    element.addEventListener("touchmove", touch, { passive: false });
    element.addEventListener("touchend", touch, { passive: false });
    return () => {
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("touchstart", touch);
      element.removeEventListener("touchmove", touch);
      element.removeEventListener("touchend", touch);
    };
  }, [zoomTo]);

  // A balloon chosen elsewhere (the list, a reading) comes into view.
  const lead = selected.length === 1 ? selected[0] : null;
  const leadPlace = balloons.find((balloon) => balloon.id === lead)?.place;
  const ready = width > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another balloon is chosen, not while it moves
  useEffect(() => {
    const element = frame.current;
    const sheetElement = paper.current;
    if (!element || !sheetElement || !leadPlace || leadPlace.page !== page) {
      return;
    }
    const x = sheetElement.offsetLeft + leadPlace.x * width;
    const y = sheetElement.offsetTop + leadPlace.y * height;
    const inside =
      x > element.scrollLeft + 24 &&
      x < element.scrollLeft + element.clientWidth - 24 &&
      y > element.scrollTop + 24 &&
      y < element.scrollTop + element.clientHeight - 24;
    if (inside) return;
    const still = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    element.scrollTo?.({
      left: x - element.clientWidth / 2,
      top: y - element.clientHeight / 2,
      behavior: still ? "auto" : "smooth",
    });
  }, [lead, page, ready]);

  const pointOf = (event: { clientX: number; clientY: number }): SheetPoint => {
    const box = paper.current?.getBoundingClientRect();
    if (!box || box.width === 0) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((event.clientX - box.left) / box.width),
      y: clamp((event.clientY - box.top) / box.height),
    };
  };

  // --- drawing an area -----------------------------------------------------
  const areaFrom = useRef<SheetPoint | null>(null);
  const areaTo = (point: SheetPoint): SheetArea | null => {
    const from = areaFrom.current;
    return (
      from && {
        x: Math.min(from.x, point.x),
        y: Math.min(from.y, point.y),
        width: Math.abs(from.x - point.x),
        height: Math.abs(from.y - point.y),
      }
    );
  };
  const onPaperDown = (event: PointerEvent<HTMLDivElement>) => {
    if (mode !== "area" || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    areaFrom.current = pointOf(event);
    setArea(areaTo(areaFrom.current));
  };
  const onPaperMove = (event: PointerEvent<HTMLDivElement>) => {
    if (areaFrom.current) setArea(areaTo(pointOf(event)));
  };
  const onPaperUp = (event: PointerEvent<HTMLDivElement>) => {
    const done = areaTo(pointOf(event));
    areaFrom.current = null;
    setArea(null);
    if (done && done.width >= 0.02 && done.height >= 0.02) onArea?.(done);
  };

  // --- moving a balloon ----------------------------------------------------
  const press = useRef<{
    id: string;
    clientX: number;
    clientY: number;
    offset: SheetPoint;
    moved: boolean;
  }>(undefined);
  const onBalloonDown = (event: PointerEvent, balloon: Balloon) => {
    if (!onMove || !balloon.place || event.button !== 0 || !event.isPrimary) {
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = pointOf(event);
    press.current = {
      id: balloon.id,
      clientX: event.clientX,
      clientY: event.clientY,
      offset: { x: balloon.place.x - point.x, y: balloon.place.y - point.y },
      moved: false,
    };
  };
  const dragged = (event: PointerEvent): SheetPoint | null => {
    const start = press.current;
    if (!start) return null;
    const point = pointOf(event);
    return {
      x: clamp(point.x + start.offset.x),
      y: clamp(point.y + start.offset.y),
    };
  };
  const onBalloonMove = (event: PointerEvent) => {
    const start = press.current;
    if (!start) return;
    start.moved ||=
      Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) >
      DRAG_SLOP;
    const place = start.moved ? dragged(event) : null;
    if (place) setDrag({ id: start.id, ...place });
  };
  /** Whether the press was a drag: its click must not select. */
  const wasDrag = useRef(false);
  const onBalloonUp = (event: PointerEvent) => {
    const start = press.current;
    const place = dragged(event);
    press.current = undefined;
    setDrag(null);
    wasDrag.current = Boolean(start?.moved);
    if (start?.moved && place) onMove?.(start.id, place);
  };

  // Arrow keys move the chosen balloon; one save when they rest.
  const nudged = useRef<{
    id: string;
    place: SheetPoint;
    timer: ReturnType<typeof setTimeout>;
  }>(undefined);
  const flushNudge = useCallback(() => {
    const last = nudged.current;
    if (!last) return;
    clearTimeout(last.timer);
    nudged.current = undefined;
    setDrag(null);
    onMove?.(last.id, last.place);
  }, [onMove]);
  const onBalloonKey = (event: KeyboardEvent, balloon: Balloon) => {
    const way = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    }[event.key];
    if (!way || !onMove || !balloon.place) return;
    event.preventDefault();
    if (nudged.current?.id !== balloon.id) flushNudge();
    const from = nudged.current?.place ?? balloon.place;
    const step = NUDGE * (event.shiftKey ? 5 : 1);
    const place = {
      x: clamp(from.x + way.x * step),
      y: clamp(from.y + way.y * step * aspect),
    };
    if (nudged.current) clearTimeout(nudged.current.timer);
    nudged.current = {
      id: balloon.id,
      place,
      timer: setTimeout(flushNudge, 600),
    };
    setDrag({ id: balloon.id, ...place });
  };

  const onFrameKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" && mode === "place") {
      // The middle of what is on the screen; the arrow keys do the rest.
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      onPlace?.(
        pointOf({
          clientX: box.left + box.width / 2,
          clientY: box.top + box.height / 2,
        }),
      );
    } else if (event.key === "+" || event.key === "=") {
      zoomTo((current) => current * ZOOM_STEP);
    } else if (event.key === "-") {
      zoomTo((current) => current / ZOOM_STEP);
    }
  };

  const onPage = balloons.filter(
    (balloon) => balloon.place?.page === page && balloon.state !== "removed",
  );
  const chosen = new Set(selected);
  const tabbable =
    onPage.find((balloon) => chosen.has(balloon.id))?.id ?? onPage[0]?.id;

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card",
        className,
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-border/80 border-b px-2 py-1.5">
        {toolbar}
        <div className="ms-auto flex items-center gap-0.5 pointer-coarse:gap-1.5">
          {pages.length > 1 && (
            <>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("quality:drawings.sheet.previousPage")}
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
              >
                <ChevronLeft aria-hidden className="rtl:rotate-180" />
              </Button>
              <span className="min-w-12 text-center text-muted-foreground text-xs tabular-nums">
                {t("quality:drawings.sheet.page", {
                  page,
                  total: pages.length,
                })}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("quality:drawings.sheet.nextPage")}
                disabled={page >= pages.length}
                onClick={() => onPageChange(page + 1)}
              >
                <ChevronRight aria-hidden className="rtl:rotate-180" />
              </Button>
            </>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("quality:drawings.sheet.zoomOut")}
            disabled={zoom <= 1}
            onClick={() => zoomTo((current) => current / ZOOM_STEP)}
          >
            <Minus aria-hidden />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("quality:drawings.sheet.fit")}
            disabled={zoom === 1}
            onClick={() => zoomTo(() => 1)}
          >
            <Maximize aria-hidden />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("quality:drawings.sheet.zoomIn")}
            disabled={zoom >= MAX_ZOOM}
            onClick={() => zoomTo((current) => current * ZOOM_STEP)}
          >
            <Plus aria-hidden />
          </Button>
        </div>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a scrolled sheet, not a form's fieldset */}
      <div
        ref={frame}
        role="group"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, zooms and places by keyboard
        tabIndex={0}
        aria-label={t("quality:drawings.sheet.label", {
          page,
          total: Math.max(1, pages.length),
        })}
        onKeyDown={onFrameKey}
        className="relative min-h-0 flex-1 overflow-auto bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        {failed ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground text-sm">
            <TriangleAlert aria-hidden className="size-5" />
            {t("quality:drawings.sheet.failed")}
            <Button size="sm" variant="outline" onClick={retry}>
              {t("quality:drawings.sheet.retry")}
            </Button>
          </div>
        ) : (
          <div
            className="flex min-h-full min-w-full p-2"
            style={{ width: width + 16 }}
          >
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter on the frame places by keyboard */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: Enter on the frame places by keyboard */}
            <div
              ref={paper}
              data-testid="drawing-paper"
              className={cn(
                "relative m-auto shrink-0 bg-white shadow-sm",
                mode !== "select" && "cursor-crosshair",
                mode === "area" && "touch-none",
              )}
              style={{ width, height }}
              onPointerDown={onPaperDown}
              onPointerMove={onPaperMove}
              onPointerUp={onPaperUp}
              onPointerCancel={() => {
                areaFrom.current = null;
                setArea(null);
              }}
              onClick={(event) => {
                if (mode === "place") onPlace?.(pointOf(event));
                else if (mode === "select") onSelect(null, false);
              }}
            >
              {!sheet && <Skeleton className="absolute inset-0 rounded-none" />}
              {sheet?.kind === "pdf" && (
                <PdfSheet sheet={sheet} page={page} width={width} />
              )}
              {sheet?.kind === "image" && (
                <img
                  src={sheet.url}
                  alt=""
                  draggable={false}
                  className="pointer-events-none absolute inset-0 size-full select-none"
                />
              )}
              <svg
                aria-hidden="true"
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 size-full"
              >
                {mode === "place" &&
                  targets.map((box) => (
                    <rect
                      key={`${box.x}-${box.y}`}
                      x={box.x}
                      y={box.y}
                      width={box.width}
                      height={box.height}
                      vectorEffect="non-scaling-stroke"
                      className="fill-info/10 stroke-1 stroke-info"
                    />
                  ))}
                {onPage.map((balloon) => {
                  const box = balloon.boxes.find(
                    (entry) => entry.page === page,
                  );
                  const at =
                    drag?.id === balloon.id
                      ? drag
                      : (balloon.place as SheetPoint);
                  if (!box) return null;
                  const active = chosen.has(balloon.id);
                  return (
                    <g key={balloon.id}>
                      <line
                        x1={at.x}
                        y1={at.y}
                        x2={clamp(at.x, box.x, box.x + box.width)}
                        y2={clamp(at.y, box.y, box.y + box.height)}
                        vectorEffect="non-scaling-stroke"
                        className={cn(
                          "stroke-1",
                          active ? "stroke-primary" : "stroke-red-700/70",
                        )}
                      />
                      {(active || balloon.state === "proposed") && (
                        <rect
                          x={box.x}
                          y={box.y}
                          width={box.width}
                          height={box.height}
                          vectorEffect="non-scaling-stroke"
                          className={cn(
                            "fill-transparent stroke-1",
                            active
                              ? "fill-primary/15 stroke-primary"
                              : "stroke-warning",
                          )}
                        />
                      )}
                    </g>
                  );
                })}
                {area && (
                  <rect
                    x={area.x}
                    y={area.y}
                    width={area.width}
                    height={area.height}
                    vectorEffect="non-scaling-stroke"
                    className="fill-primary/15 stroke-2 stroke-primary"
                  />
                )}
              </svg>
              {onPage.map((balloon) => {
                const at =
                  drag?.id === balloon.id
                    ? drag
                    : (balloon.place as SheetPoint);
                return (
                  <button
                    key={balloon.id}
                    type="button"
                    tabIndex={balloon.id === tabbable ? 0 : -1}
                    aria-pressed={chosen.has(balloon.id)}
                    aria-label={t("quality:drawings.sheet.balloon", {
                      number: balloon.number,
                      text: balloon.name || balloon.text,
                    })}
                    title={balloon.name || balloon.text || undefined}
                    style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
                    className={cn(
                      // The finger's target is larger than the ring.
                      "-translate-x-1/2 -translate-y-1/2 absolute rounded-full p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:p-2",
                      chosen.has(balloon.id) && "z-10",
                      onMove && "cursor-grab touch-none active:cursor-grabbing",
                      mode !== "select" && "pointer-events-none",
                    )}
                    onPointerDown={(event) => onBalloonDown(event, balloon)}
                    onPointerMove={onBalloonMove}
                    onPointerUp={onBalloonUp}
                    onPointerCancel={() => {
                      press.current = undefined;
                      setDrag(null);
                    }}
                    onKeyDown={(event) => onBalloonKey(event, balloon)}
                    onBlur={flushNudge}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (wasDrag.current) {
                        wasDrag.current = false;
                        return;
                      }
                      onSelect(
                        balloon.id,
                        event.shiftKey || event.ctrlKey || event.metaKey,
                      );
                    }}
                  >
                    <BalloonMark
                      number={balloon.number}
                      tone={balloonTone(balloon)}
                      active={chosen.has(balloon.id)}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
