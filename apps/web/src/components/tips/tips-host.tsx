import { useLocation } from "@tanstack/react-router";
import { motion, useReducedMotion } from "framer-motion";
import { Lightbulb, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { activeTab, tipPage } from "./tip-pages";
import { TIP_SETS, type TipStep } from "./tip-sets";
import { useTipsRequest } from "./tips-store";
import {
  mayAutoStart,
  type Placement,
  placeCard,
  presentSteps,
  tipSetId,
} from "./tour-model";

// Page tours: a few steps that point at a page's main controls
// (data-tip="<page>.<control>"). Each page's tour starts by itself once per
// person (seen state is a server-kept preference, so the web app and the
// desktop app agree), can be skipped or turned off, and comes back from
// Help → "Show tips for this page". Mounted once by the app shell.

const FIRST_TRY_MS = 1200;
const RETRY_MS = 600;
const TRIES = 8;
const AUTO_FLAG = "margaya:tips-auto";

/** The first visible element with this data-tip, if any. */
export function findAnchor(anchor: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(
    `[data-tip="${anchor}"]`,
  )) {
    if (element.closest("[inert],[aria-hidden='true']")) continue;
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return element;
  }
  return null;
}

function dialogOpen() {
  return Boolean(
    document.querySelector(
      '[role="dialog"]:not([data-tips-card]),[role="alertdialog"]',
    ),
  );
}

function automatedBrowser() {
  try {
    return (
      navigator.webdriver === true && localStorage.getItem(AUTO_FLAG) !== "1"
    );
  } catch {
    return navigator.webdriver === true;
  }
}

/** This screen's tour id and the steps it can show now. */
function currentTour(pathname: string) {
  const page = tipPage(pathname);
  if (!page) return null;
  const id = tipSetId(page, page.tabbed ? activeTab() : null);
  if (!id) return null;
  const steps = presentSteps(TIP_SETS[id] ?? [], (anchor) =>
    Boolean(findAnchor(anchor)),
  );
  return { id, steps };
}

type Tour = { id: string; steps: TipStep[]; index: number };

export function TipsHost() {
  const { t } = useTranslation();
  const pathname = useLocation({ select: (value) => value.pathname });
  // Module tabs are a search parameter: a new tab is a new screen.
  const search = useLocation({ select: (value) => value.searchStr ?? "" });
  const screen = `${pathname}${search}`;
  const request = useTipsRequest((state) => state.request);
  const [tour, setTour] = useState<Tour | null>(null);
  const shown = useRef(new Set<string>());
  const lastRequest = useRef(request);

  // A new screen closes the open tour and maybe starts its own.
  useEffect(() => {
    void screen;
    setTour(null);
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      tries += 1;
      const again = () => {
        if (tries < TRIES) timer = window.setTimeout(attempt, RETRY_MS);
      };
      const found = currentTour(pathname);
      if (!found) {
        // A module page's tab row may not be drawn yet.
        if (tipPage(pathname)?.tabbed) again();
        return;
      }
      const { seenTips, tipsOff, markTipsSeen } =
        useUserPreferencesStore.getState();
      if (
        !mayAutoStart({
          id: found.id,
          tipsOff,
          seen: seenTips,
          shownThisSession: shown.current,
          automated: automatedBrowser(),
          optedIn: false,
        })
      ) {
        return;
      }
      if (document.visibilityState !== "visible" || dialogOpen()) {
        again();
        return;
      }
      if (found.steps.length === 0) {
        again();
        return;
      }
      shown.current.add(found.id);
      // Seen once shown: leaving the page half way never brings it back.
      markTipsSeen(found.id);
      setTour({ id: found.id, steps: found.steps, index: 0 });
    };
    timer = window.setTimeout(attempt, FIRST_TRY_MS);
    return () => window.clearTimeout(timer);
  }, [screen, pathname]);

  // Help → "Show tips for this page".
  useEffect(() => {
    if (request === lastRequest.current) return;
    lastRequest.current = request;
    // The phone menu sheet that holds Help may still be closing; its page
    // behind is hidden until then, so wait for it before finding anchors.
    let waits = 0;
    let timer = 0;
    const open = () => {
      if (dialogOpen() && waits < 10) {
        waits += 1;
        timer = window.setTimeout(open, 150);
        return;
      }
      const found = currentTour(pathname);
      if (!found || found.steps.length === 0) {
        toast.info(t("tips:none"));
        return;
      }
      shown.current.add(found.id);
      useUserPreferencesStore.getState().markTipsSeen(found.id);
      setTour({ id: found.id, steps: found.steps, index: 0 });
    };
    open();
    return () => window.clearTimeout(timer);
  }, [request, pathname, t]);

  const close = useCallback(() => setTour(null), []);
  const never = useCallback(() => {
    useUserPreferencesStore.getState().setTipsOff(true);
    setTour(null);
    toast.info(t("tips:card.offToast"));
  }, [t]);

  if (!tour) return null;
  return (
    <TourCard
      key={tour.id}
      steps={tour.steps}
      index={tour.index}
      onIndex={(index) => setTour({ ...tour, index })}
      onClose={close}
      onNever={never}
    />
  );
}

export function TourCard({
  steps,
  index,
  onIndex,
  onClose,
  onNever,
}: {
  steps: readonly TipStep[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  onNever: () => void;
}) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const id = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<Element | null>(null);
  const [box, setBox] = useState<DOMRect | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const step = steps[index];
  const last = index === steps.length - 1;

  // Focus returns where it was when the tour ends.
  useEffect(() => {
    returnFocus.current = document.activeElement;
    return () => {
      const target = returnFocus.current;
      if (target instanceof HTMLElement && target.isConnected) {
        target.focus({ preventScroll: true });
      }
    };
  }, []);

  // Bring the control into view, then follow it while the page moves.
  useLayoutEffect(() => {
    if (!step) return;
    const anchor = findAnchor(step.anchor);
    if (!anchor) {
      if (last) onClose();
      else onIndex(index + 1);
      return;
    }
    anchor.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const current = findAnchor(step.anchor);
        const card = cardRef.current;
        if (!current) return;
        const rect = current.getBoundingClientRect();
        setBox(rect);
        setPlacement(
          placeCard({
            anchor: rect,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            card: {
              width: card?.offsetWidth ?? 320,
              height: card?.offsetHeight ?? 160,
            },
          }),
        );
      });
    };
    measure();
    // Smooth scrolling ends a little later.
    const settle = window.setTimeout(measure, 350);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step, index, last, onClose, onIndex, reduceMotion]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus each new step
  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !dialogOpen()) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!step) return null;

  const cardStyle: React.CSSProperties =
    placement?.mode === "float"
      ? { top: placement.top, left: placement.left }
      : placement?.mode === "sheet"
        ? placement.edge === "top"
          ? { top: 8, left: 8, right: 8 }
          : {
              bottom: "calc(env(safe-area-inset-bottom) + 8px)",
              left: 8,
              right: 8,
            }
        : { top: -9999, left: -9999 };

  return createPortal(
    <>
      {box && (
        <div
          aria-hidden
          data-slot="tips-highlight"
          className={cn(
            "pointer-events-none fixed z-50 rounded-md ring-2 ring-primary ring-offset-2 ring-offset-background",
            !reduceMotion && "transition-all duration-200 ease-out",
          )}
          style={{
            top: box.top - 2,
            left: box.left - 2,
            width: box.width + 4,
            height: box.height + 4,
          }}
        />
      )}
      <motion.div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={`${id}-count`}
        aria-describedby={`${id}-text`}
        data-tips-card=""
        data-slot="tips-card"
        initial={reduceMotion ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
        className={cn(
          "fixed z-50 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-lg outline-none",
          placement?.mode === "sheet" ? "" : "w-80 max-w-[calc(100vw-16px)]",
        )}
        style={cardStyle}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight" && !last) onIndex(index + 1);
          if (event.key === "ArrowLeft" && index > 0) onIndex(index - 1);
        }}
      >
        <div className="flex items-start gap-2">
          <Lightbulb
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-primary"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <p
              id={`${id}-count`}
              className="font-medium text-muted-foreground text-xs"
            >
              {t("tips:card.counter", {
                current: index + 1,
                total: steps.length,
              })}
            </p>
            <p id={`${id}-text`} className="text-foreground text-sm">
              <Trans
                i18nKey={step.text}
                components={{ b: <strong className="font-semibold" /> }}
              />
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("tips:card.skip")}
            title={t("tips:card.skip")}
            onClick={onClose}
            className="-me-1.5 -mt-1 shrink-0 pointer-coarse:size-11"
          >
            <X aria-hidden />
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto min-h-11 px-0 text-muted-foreground text-xs sm:min-h-0"
            onClick={onNever}
          >
            {t("tips:card.never")}
          </Button>
          <div className="ms-auto flex items-center gap-1.5">
            {index > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 sm:min-h-0"
                onClick={() => onIndex(index - 1)}
              >
                {t("tips:card.back")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 sm:min-h-0"
                onClick={onClose}
              >
                {t("tips:card.skip")}
              </Button>
            )}
            <Button
              ref={nextRef}
              type="button"
              size="sm"
              className="min-h-11 sm:min-h-0"
              onClick={() => (last ? onClose() : onIndex(index + 1))}
            >
              {last ? t("tips:card.done") : t("tips:card.next")}
            </Button>
          </div>
        </div>
      </motion.div>
    </>,
    document.body,
  );
}
