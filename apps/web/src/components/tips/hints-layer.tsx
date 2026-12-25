import { useRouterState } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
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
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { shortcuts } from "@/constants/shortcuts";
import { useRegisterShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import {
  anchorLabel,
  clipParents,
  findAnchor,
  revealAnchor,
  shownRect,
} from "./hint-anchors";
import { around, placeCard, placeMarkers, type Rect } from "./hint-placement";
import {
  hintKey,
  setHints as setHintsOn,
  toggleHints,
  useHintsStore,
} from "./hints-store";
import { hintScreen } from "./tip-pages";
import { ANCHOR_NAMES, TIP_SETS, type TipStep } from "./tip-sets";

// The hints of the screen on show: numbered markers next to the controls
// they explain and one card that reads them out, step by step. Nothing is
// drawn, measured or watched until the bulb in the top bar is lit. Mounted
// once by the app shell.

const SHORTCUTS = {
  sequentialShortcuts: {
    [shortcuts.view.prefix]: { [shortcuts.view.hints]: toggleHints },
  },
};

export function HintsLayer() {
  // The page that is drawn: while the next one loads, the address is already
  // the next one's.
  const pathname = useRouterState({
    select: (state) => (state.resolvedLocation ?? state.location).pathname,
  });
  const tab = useHintsStore((state) => state.tab);
  const { user } = useAuth();
  const screen = hintScreen(pathname, tab);
  const current = screen ? hintKey(user?.id, screen.id) : null;
  const on = useHintsStore(
    (state) => current !== null && state.on.includes(current),
  );

  useLayoutEffect(() => {
    useHintsStore.setState({ current });
    return () => {
      useHintsStore.setState({ current: null });
    };
  }, [current]);
  useRegisterShortcuts(SHORTCUTS);

  if (!screen || !on) return null;
  return <Hints key={current} steps={TIP_SETS[screen.set] ?? []} />;
}

/** How long a page may take to show its controls after the bulb is lit. */
const NOTHING_MS = 3000;

/** The last bulb press whose first hint was opened. */
let lastOpened = 0;

/** A hint whose control is on the screen now. */
type ShownHint = { step: TipStep; label: string };

const sameHints = (a: readonly ShownHint[], b: readonly ShownHint[]) =>
  a.length === b.length &&
  a.every((hint, i) => hint.step === b[i].step && hint.label === b[i].label);

const reducedMotion = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

function place(element: HTMLElement | null, top: number, left: number) {
  if (!element) return;
  element.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  element.style.visibility = "visible";
}

const hide = (element: HTMLElement | null) => {
  if (element) element.style.visibility = "hidden";
};

export function Hints({ steps }: { steps: readonly TipStep[] }) {
  const { t } = useTranslation();
  const id = useId();
  const opened = useHintsStore((state) => state.opened);
  const [hints, setHints] = useState<ShownHint[]>([]);
  /** The anchor of the hint on the card, or null while the card is closed. */
  const [active, setActive] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const markers = useRef(new Map<string, HTMLButtonElement>());
  const found = useRef(
    new Map<string, { element: HTMLElement; clips: HTMLElement[] }>(),
  );
  const returnFocus = useRef<HTMLElement | null>(null);

  const activeIndex = hints.findIndex((hint) => hint.step.anchor === active);
  const activeHint = hints[activeIndex] as ShownHint | undefined;

  // Positions go straight to the elements: following a scroll must not wait
  // for a render, and nothing animates its position, so nothing lags.
  const layout = useCallback(() => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const rtl = document.documentElement.dir === "rtl";
    const rects = hints.map(({ step }) => {
      const at = found.current.get(step.anchor);
      return at?.element.isConnected ? shownRect(at.element, at.clips) : null;
    });
    const spots = placeMarkers(rects, viewport, rtl);
    hints.forEach(({ step }, i) => {
      const marker = markers.current.get(step.anchor) ?? null;
      const spot = spots[i];
      if (spot) place(marker, spot.top, spot.left);
      else hide(marker);
    });

    const at = hints.findIndex((hint) => hint.step.anchor === active);
    const box = card.current;
    if (at < 0 || !box) {
      hide(ring.current);
      return;
    }
    const target = rects[at];
    const outline = ring.current;
    if (target && outline) {
      const element = found.current.get(hints[at].step.anchor)?.element;
      outline.style.width = `${target.width + 6}px`;
      outline.style.height = `${target.height + 6}px`;
      const radius = element ? getComputedStyle(element).borderRadius : "";
      outline.style.borderRadius =
        radius && radius !== "0px" ? `calc(${radius} + 3px)` : "8px";
      place(outline, target.top - 3, target.left - 3);
    } else {
      hide(outline);
    }

    const tabBar = document
      .querySelector('[data-slot="mobile-tab-bar"]')
      ?.getBoundingClientRect();
    const foot = tabBar && tabBar.height > 0 ? viewport.height - tabBar.top : 0;
    // Its control scrolled away: the card waits at the foot of the screen.
    const from: Rect = target ?? { top: 0, left: 0, width: 0, height: 0 };
    const spot = placeCard({
      target: around(from, spots[at]),
      marker: spots[at],
      viewport,
      card: { width: box.offsetWidth, height: box.offsetHeight },
      keepClear: document
        .querySelector('[data-slot="module-intro"]')
        ?.getBoundingClientRect(),
      rtl,
    });
    box.dataset.mode = spot.mode;
    if (spot.mode === "sheet") {
      place(
        box,
        spot.edge === "top" ? 8 : viewport.height - box.offsetHeight - foot - 8,
        8,
      );
    } else if (target) {
      place(box, spot.top, spot.left);
    } else {
      place(
        box,
        viewport.height - box.offsetHeight - 16,
        rtl ? 16 : viewport.width - box.offsetWidth - 16,
      );
    }
  }, [hints, active]);

  // Which hints have their control on the screen: checked again whenever the
  // page changes (data arrives, a dialog covers the page).
  const scan = useCallback(() => {
    const shown: ShownHint[] = [];
    for (const step of steps) {
      const element = findAnchor(step.anchor);
      if (!element) {
        found.current.delete(step.anchor);
        continue;
      }
      if (found.current.get(step.anchor)?.element !== element) {
        found.current.set(step.anchor, {
          element,
          clips: clipParents(element),
        });
      }
      const name = step.title ?? ANCHOR_NAMES[step.anchor];
      shown.push({ step, label: name ? "" : anchorLabel(element) });
    }
    setHints((before) => (sameHints(before, shown) ? before : shown));
  }, [steps]);

  const latest = useRef({ layout, scan });
  latest.current = { layout, scan };

  useLayoutEffect(() => {
    layout();
  });

  // One watcher for the life of the layer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hints changes which controls are watched
  useLayoutEffect(() => {
    let frame = 0;
    let timer = 0;
    const move = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        latest.current.layout();
      });
    };
    const look = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        latest.current.scan();
        move();
      }, 120);
    };
    latest.current.scan();
    const changes = new MutationObserver((records) => {
      const own = layer.current;
      if (records.every((record) => own?.contains(record.target))) return;
      look();
    });
    changes.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-tip", "hidden", "inert", "aria-hidden"],
    });
    const sizes =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(move);
    for (const { element } of found.current.values()) sizes?.observe(element);
    if (card.current) sizes?.observe(card.current);
    window.addEventListener("resize", move);
    window.addEventListener("scroll", move, { capture: true, passive: true });
    document.addEventListener("transitionend", move);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      changes.disconnect();
      sizes?.disconnect();
      window.removeEventListener("resize", move);
      window.removeEventListener("scroll", move, { capture: true });
      document.removeEventListener("transitionend", move);
    };
  }, [hints]);

  const open = useCallback((anchor: string) => {
    const from = document.activeElement;
    if (from instanceof HTMLElement && !card.current?.contains(from)) {
      returnFocus.current = from;
    }
    setActive(anchor);
    const element = found.current.get(anchor)?.element;
    if (element) revealAnchor(element, !reducedMotion());
  }, []);

  const close = useCallback(() => {
    setActive(null);
    const back = returnFocus.current;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }, []);

  // Lighting the bulb opens the first hint; coming back to a screen that is
  // still lit only shows the markers.
  const handled = useRef(false);
  const first = hints[0]?.step.anchor;
  useEffect(() => {
    if (handled.current || !first) return;
    handled.current = true;
    if (opened > lastOpened) {
      lastOpened = opened;
      open(first);
    }
  }, [first, opened, open]);

  // A page that shows none of its controls (no right to the record, or it is
  // gone): say so and put the light out, rather than light nothing.
  useEffect(() => {
    if (first || opened <= lastOpened) return;
    const timer = window.setTimeout(() => {
      lastOpened = opened;
      setHintsOn(false);
      toast.info(t("tips:bulb.nothing"));
    }, NOTHING_MS);
    return () => window.clearTimeout(timer);
  }, [first, opened, t]);

  useEffect(() => {
    if (active) next.current?.focus({ preventScroll: true });
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A menu or dialog on top closes first.
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[role='dialog']:not([data-hints-card]),[role='menu']")
      )
        return;
      event.preventDefault();
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, close]);

  const title = (hint: ShownHint) => {
    const name = hint.step.title ?? ANCHOR_NAMES[hint.step.anchor];
    return name ? t(name) : hint.label || t("tips:names.control");
  };
  const step = (by: 1 | -1) => {
    const to = hints[activeIndex + by];
    if (to) open(to.step.anchor);
  };
  const last = activeIndex === hints.length - 1;

  return createPortal(
    <div ref={layer} data-slot="hints">
      {activeHint && (
        <div
          ref={ring}
          aria-hidden
          className="pointer-events-none invisible fixed top-0 left-0 z-40 border-2 border-(--hint)"
          data-slot="hints-ring"
        />
      )}
      {hints.map((hint, i) => {
        const { anchor } = hint.step;
        const current = anchor === active;
        return (
          <button
            key={anchor}
            ref={(element) => {
              if (element) markers.current.set(anchor, element);
              else markers.current.delete(anchor);
            }}
            type="button"
            aria-label={t("tips:card.marker", {
              number: i + 1,
              title: title(hint),
            })}
            aria-expanded={current}
            onClick={() => (current ? close() : open(anchor))}
            className={cn(
              "invisible fixed top-0 left-0 z-40 flex size-6 cursor-pointer items-center justify-center rounded-full bg-(--hint) font-semibold text-(--hint-foreground) text-xs tabular-nums shadow-md outline-hidden ring-2 ring-background focus-visible:ring-ring",
              current && "ring-(--hint-strong)",
            )}
            data-slot="hints-marker"
            data-for={anchor}
          >
            {i + 1}
          </button>
        );
      })}
      {activeHint && (
        <div
          ref={card}
          role="dialog"
          aria-modal="false"
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-text`}
          className="invisible fixed top-0 left-0 z-40 w-80 max-w-[calc(100vw-16px)] rounded-xl border border-border bg-popover text-popover-foreground shadow-lg data-[mode=sheet]:w-[calc(100vw-16px)]"
          onKeyDown={(event) => {
            const rtl = document.documentElement.dir === "rtl";
            if (event.key === "ArrowRight") step(rtl ? -1 : 1);
            if (event.key === "ArrowLeft") step(rtl ? 1 : -1);
          }}
          data-hints-card=""
          data-slot="hints-card"
        >
          <div
            key={activeHint.step.anchor}
            aria-live="polite"
            className="p-4 pb-3"
          >
            <div className="flex items-center gap-2.5 pe-8">
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--hint-tint) font-semibold text-(--hint-strong) text-xs tabular-nums"
              >
                {activeIndex + 1}
              </span>
              <h2
                id={`${id}-title`}
                className="min-w-0 truncate font-semibold text-[15px] leading-6"
              >
                {title(activeHint)}
              </h2>
            </div>
            <p
              id={`${id}-text`}
              className="mt-2 text-muted-foreground text-sm leading-relaxed"
            >
              <Trans
                i18nKey={activeHint.step.text}
                components={{
                  b: <strong className="font-semibold text-foreground" />,
                }}
              />
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("tips:card.close")}
            title={t("tips:card.close")}
            onClick={close}
            className="absolute end-3 top-4 text-muted-foreground pointer-coarse:end-1 pointer-coarse:top-1.5 pointer-coarse:size-11"
          >
            <X aria-hidden />
          </Button>
          <div className="flex items-center gap-1.5 px-4 pb-4">
            <span className="me-auto text-muted-foreground text-xs tabular-nums">
              {t("tips:card.counter", {
                current: activeIndex + 1,
                total: hints.length,
              })}
            </span>
            {activeIndex > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="pointer-coarse:min-h-11"
                onClick={() => step(-1)}
              >
                <ArrowLeft aria-hidden className="rtl:rotate-180" />
                {t("tips:card.back")}
              </Button>
            )}
            <Button
              ref={next}
              type="button"
              variant="outline"
              size="sm"
              className="pointer-coarse:min-h-11"
              onClick={() => (last ? close() : step(1))}
            >
              {last ? t("tips:card.done") : t("tips:card.next")}
              {!last && <ArrowRight aria-hidden className="rtl:rotate-180" />}
            </Button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
