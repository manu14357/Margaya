import { Check, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Balloon } from "@/fetchers/quality/drawing";
import { cn } from "@/lib/cn";
import { BalloonMark, balloonTone } from "./balloon-mark";
import { isUnsure, useDrawingLabels } from "./drawing-labels";

/**
 * The balloons of a drawing as rows: the keyboard's way through them (up and
 * down), and where findings are kept or dismissed.
 */
export function BalloonList({
  balloons,
  selected,
  onSelect,
  onDecide,
}: {
  balloons: Balloon[];
  selected: readonly string[];
  onSelect: (id: string, add: boolean) => void;
  /** Left out for readers and older revisions. */
  onDecide?: (id: string, keep: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useDrawingLabels();
  const list = useRef<HTMLUListElement>(null);
  const lead = selected.at(-1);
  // Chosen on the sheet: its row comes into view here.
  useEffect(() => {
    if (!lead) return;
    list.current
      ?.querySelector(`[data-balloon="${CSS.escape(lead)}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [lead]);

  const onKey = (event: KeyboardEvent, index: number) => {
    const step =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const next = balloons[index + step];
    if (!step || !next) return;
    event.preventDefault();
    onSelect(next.id, false);
    list.current
      ?.querySelector<HTMLButtonElement>(
        `[data-balloon="${CSS.escape(next.id)}"] button`,
      )
      ?.focus();
  };

  return (
    <ul
      ref={list}
      aria-label={t("quality:drawings.characteristics")}
      className="divide-y divide-border"
    >
      {balloons.map((balloon, index) => {
        const active = selected.includes(balloon.id);
        const open = balloon.state === "proposed";
        const gone = balloon.change === "removed";
        return (
          <li
            key={balloon.id}
            data-balloon={balloon.id}
            className={cn(
              "flex items-start gap-1 pe-1.5",
              active && "bg-accent/60",
            )}
          >
            <button
              type="button"
              aria-pressed={active}
              onClick={(event) =>
                onSelect(
                  balloon.id,
                  event.shiftKey || event.ctrlKey || event.metaKey,
                )
              }
              onKeyDown={(event) => onKey(event, index)}
              className="flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset pointer-coarse:min-h-11"
            >
              <BalloonMark
                number={balloon.number}
                tone={balloonTone(balloon)}
                className="mt-px"
              />
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block break-words font-medium text-sm leading-5",
                    gone && open && "line-through",
                  )}
                >
                  {balloon.name || balloon.text || (
                    <span className="font-normal text-muted-foreground">
                      {t("quality:drawings.empty")}
                    </span>
                  )}
                </span>
                <span className="block break-words text-muted-foreground text-xs">
                  {balloon.name && balloon.text
                    ? `${balloon.text} · ${labels.checkText(balloon)}`
                    : labels.checkText(balloon)}
                </span>
                {balloon.change === "changed" && balloon.previous && (
                  <span className="block break-words text-muted-foreground text-xs">
                    {balloon.previous.restored
                      ? t("quality:drawings.now", {
                          text: balloon.previous.text,
                        })
                      : t("quality:drawings.was", {
                          text: balloon.previous.text,
                        })}
                  </span>
                )}
                {(balloon.change || isUnsure(balloon)) && (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {balloon.change && (
                      <Badge
                        variant={open ? "warning" : "outline"}
                        className="px-1 text-[10px]"
                      >
                        {labels.change[balloon.change]}
                      </Badge>
                    )}
                    {isUnsure(balloon) && (
                      <Badge variant="warning" className="px-1 text-[10px]">
                        {t("quality:drawings.unsure")}
                      </Badge>
                    )}
                  </span>
                )}
              </span>
            </button>
            {open && onDecide && (
              <span className="mt-1.5 flex shrink-0 gap-0.5 pointer-coarse:gap-1.5">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={
                    gone
                      ? t("quality:drawings.takeOffNumber", {
                          number: balloon.number,
                        })
                      : t("quality:drawings.keepNumber", {
                          number: balloon.number,
                        })
                  }
                  onClick={() => onDecide(balloon.id, true)}
                >
                  <Check aria-hidden />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={
                    gone
                      ? t("quality:drawings.keepNumber", {
                          number: balloon.number,
                        })
                      : balloon.change === "changed"
                        ? t("quality:drawings.keepOldNumber", {
                            number: balloon.number,
                          })
                        : t("quality:drawings.dismissNumber", {
                            number: balloon.number,
                          })
                  }
                  onClick={() => onDecide(balloon.id, false)}
                >
                  <X aria-hidden />
                </Button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
