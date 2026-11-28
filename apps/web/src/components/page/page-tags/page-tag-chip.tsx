import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import labelColors from "@/constants/label-colors";
import type { PageTag } from "@/fetchers/page/page-tags";
import { cn } from "@/lib/cn";

/** The theme color of a tag color name (the label palette). */
export function pageTagColor(color: string | undefined): string {
  return (
    labelColors.find((option) => option.value === color)?.color ??
    "var(--color-stone-500)"
  );
}

/** The tags of `tagIds` that still exist, in the page's order. */
export function resolvePageTags(
  tagIds: readonly string[] | undefined,
  tags: readonly PageTag[] | undefined,
): PageTag[] {
  if (!tagIds?.length || !tags?.length) return [];
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  return tagIds
    .map((id) => byId.get(id))
    .filter((tag): tag is PageTag => tag !== undefined);
}

export function PageTagDot({
  color,
  className,
}: {
  color: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("size-2 shrink-0 rounded-full", className)}
      style={{ backgroundColor: pageTagColor(color) }}
    />
  );
}

type PageTagChipProps = {
  tag: Pick<PageTag, "name" | "color">;
  size?: "sm" | "md";
  /** Shows a remove button with this handler. */
  onRemove?: () => void;
  trailing?: ReactNode;
  className?: string;
};

/**
 * A tag: a colored dot and the name (color is never the only signal). The
 * tint follows the tag color through color-mix, so it reads in light and
 * dark themes.
 */
export default function PageTagChip({
  tag,
  size = "md",
  onRemove,
  trailing,
  className,
}: PageTagChipProps) {
  const { t } = useTranslation();
  const color = pageTagColor(tag.color);
  return (
    <span
      data-slot="page-tag"
      className={cn(
        "inline-flex max-w-48 items-center gap-1.5 rounded-full border text-foreground",
        size === "sm" ? "h-5 px-1.5 text-[11px]" : "h-6 px-2 text-xs",
        onRemove && "pe-0.5",
        className,
      )}
      style={{
        backgroundColor: `color-mix(in oklab, ${color} 12%, var(--background))`,
        borderColor: `color-mix(in oklab, ${color} 32%, transparent)`,
      }}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
      />
      <span className="truncate">{tag.name}</span>
      {trailing}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("pages:tags.remove", { tag: tag.name })}
          className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-6"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}
