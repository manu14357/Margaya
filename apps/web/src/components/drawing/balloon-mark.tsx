import type { Balloon } from "@/fetchers/quality/drawing";
import { cn } from "@/lib/cn";

export type BalloonTone = "kept" | "open" | "gone";

export const balloonTone = (
  balloon: Pick<Balloon, "state" | "change">,
): BalloonTone =>
  balloon.state === "kept"
    ? "kept"
    : balloon.state === "proposed" && balloon.change !== "removed"
      ? "open"
      : "gone";

/** A balloon's number in its ring, the same on a sheet, in a list and a plan. */
export function BalloonMark({
  number,
  tone = "kept",
  active = false,
  className,
}: {
  number: number;
  tone?: BalloonTone;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        // Paper is white in both themes, so the ring is too.
        "inline-flex h-5.5 min-w-5.5 shrink-0 items-center justify-center rounded-full border-[1.5px] bg-white px-1 font-semibold text-[11px] tabular-nums leading-none",
        tone === "kept" && "border-red-700 text-red-700",
        tone === "open" && "border-amber-700 border-dashed text-amber-800",
        tone === "gone" &&
          "border-neutral-500 border-dashed text-neutral-600 line-through",
        active &&
          "border-primary border-solid bg-primary text-primary-foreground",
        className,
      )}
    >
      {number}
    </span>
  );
}
