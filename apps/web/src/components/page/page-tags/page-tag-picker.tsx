import { Plus, Search, Settings2 } from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { PageTag } from "@/fetchers/page/page-tags";
import { useCreatePageTag } from "@/hooks/mutations/page/use-page-tag-mutations";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import { PageTagDot } from "./page-tag-chip";

type PageTagPickerProps = {
  workspaceId: string;
  tags: readonly PageTag[];
  selectedIds: readonly string[];
  onToggle: (tagId: string, present: boolean) => void;
  /** Offers "Create" for a new name (page:update). */
  canCreate: boolean;
  /** Opens the tag manager. */
  onManage?: () => void;
  trigger: ReactElement;
  /** Accessible name of the list. */
  label: string;
};

/**
 * A searchable checklist of the workspace's tags. Typing a name nobody uses
 * yet offers to create it, which also selects it.
 */
export default function PageTagPicker({
  workspaceId,
  tags,
  selectedIds,
  onToggle,
  canCreate,
  onManage,
  trigger,
  label,
}: PageTagPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const createTag = useCreatePageTag(workspaceId);
  const needle = query.trim();
  const lower = needle.toLowerCase();
  const visible = useMemo(
    () => tags.filter((tag) => tag.name.toLowerCase().includes(lower)),
    [lower, tags],
  );
  const exists = tags.some((tag) => tag.name.toLowerCase() === lower);
  const selected = new Set(selectedIds);

  const create = () => {
    if (!needle || exists || createTag.isPending) return;
    createTag.mutate(
      { name: needle },
      {
        onSuccess: (tag) => {
          setQuery("");
          onToggle(tag.id, true);
        },
        onError: (error) =>
          toast.error(pageErrorMessage(error) ?? t("pages:tags.createError")),
      },
    );
  };

  return (
    <Popover onOpenChange={(open) => !open && setQuery("")}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="start" className="w-64 p-1">
        <div className="relative p-1">
          <Search className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3.5 z-10 size-3.5 text-muted-foreground" />
          <Input
            size="sm"
            value={query}
            maxLength={50}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              const only = visible.length === 1 ? visible[0] : undefined;
              if (only && only.name.toLowerCase() === lower) {
                onToggle(only.id, !selected.has(only.id));
              } else if (canCreate) {
                create();
              }
            }}
            placeholder={
              canCreate
                ? t("pages:tags.searchOrCreate")
                : t("pages:tags.search")
            }
            aria-label={
              canCreate
                ? t("pages:tags.searchOrCreate")
                : t("pages:tags.search")
            }
            className="[&_[data-slot=input]]:pl-8"
          />
        </div>
        <fieldset
          aria-label={label}
          className="m-0 max-h-64 min-w-0 overflow-y-auto border-0 p-0"
        >
          {visible.map((tag) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox inside is the control
            <label
              key={tag.id}
              className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent pointer-coarse:min-h-11"
            >
              <Checkbox
                checked={selected.has(tag.id)}
                onCheckedChange={(checked) =>
                  onToggle(tag.id, Boolean(checked))
                }
              />
              <PageTagDot color={tag.color} />
              <span className="truncate">{tag.name}</span>
            </label>
          ))}
          {visible.length === 0 && !needle && (
            <p className="px-2 py-3 text-center text-muted-foreground text-xs">
              {t("pages:tags.none")}
            </p>
          )}
        </fieldset>
        {canCreate && needle && !exists && (
          <button
            type="button"
            onClick={create}
            disabled={createTag.isPending}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 pointer-coarse:min-h-11"
          >
            <Plus className="size-3.5 text-muted-foreground" />
            <span className="truncate">
              {t("pages:tags.create", { name: needle })}
            </span>
          </button>
        )}
        {onManage && (
          <div className="mt-1 border-t pt-1">
            <button
              type="button"
              onClick={onManage}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-muted-foreground text-sm outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
            >
              <Settings2 className="size-3.5" />
              {t("pages:tags.manage")}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
