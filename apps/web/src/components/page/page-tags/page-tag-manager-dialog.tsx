import { Check, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import labelColors from "@/constants/label-colors";
import type { PageTag, PageTagColor } from "@/fetchers/page/page-tags";
import {
  useCreatePageTag,
  useDeletePageTag,
  useUpdatePageTag,
} from "@/hooks/mutations/page/use-page-tag-mutations";
import { usePageTags } from "@/hooks/queries/page/use-page-tags";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import { PageTagDot } from "./page-tag-chip";

const COLOR_KEYS: Record<string, string> = {
  gray: "pages:tags.colors.gray",
  "dark-gray": "pages:tags.colors.darkGray",
  purple: "pages:tags.colors.purple",
  teal: "pages:tags.colors.teal",
  green: "pages:tags.colors.green",
  yellow: "pages:tags.colors.yellow",
  orange: "pages:tags.colors.orange",
  pink: "pages:tags.colors.pink",
  red: "pages:tags.colors.red",
};

function ColorPicker({
  value,
  onChange,
  disabled,
  tagName,
}: {
  value: string;
  onChange: (color: PageTagColor) => void;
  disabled?: boolean;
  tagName: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("pages:tags.changeColor", { tag: tagName })}
            title={t(COLOR_KEYS[value] ?? COLOR_KEYS.gray)}
          />
        }
      >
        <PageTagDot color={value} className="size-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div
          role="radiogroup"
          aria-label={t("pages:tags.color")}
          className="grid grid-cols-5 gap-1"
        >
          {labelColors.map((option) => {
            const checked = option.value === value;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a swatch grid of radio buttons
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={checked}
                aria-label={t(COLOR_KEYS[option.value] ?? COLOR_KEYS.gray)}
                title={t(COLOR_KEYS[option.value] ?? COLOR_KEYS.gray)}
                onClick={() => {
                  onChange(option.value as PageTagColor);
                  setOpen(false);
                }}
                className="flex size-7 items-center justify-center rounded-md outline-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
              >
                <span
                  className="flex size-4.5 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: option.color }}
                >
                  {checked && <Check className="size-3" aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function TagRow({
  tag,
  workspaceId,
  canEdit,
  canDelete,
}: {
  tag: PageTag;
  workspaceId: string;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const { t } = useTranslation();
  const update = useUpdatePageTag(workspaceId);
  const remove = useDeletePageTag(workspaceId);
  const [name, setName] = useState(tag.name);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setName(tag.name), [tag.name]);

  const save = (json: { name?: string; color?: PageTagColor }) =>
    update.mutate(
      { tagId: tag.id, json },
      {
        onError: (error) => {
          setName(tag.name);
          toast.error(pageErrorMessage(error) ?? t("pages:tags.updateError"));
        },
      },
    );

  const commitName = () => {
    const trimmed = name.trim();
    if (!trimmed) return setName(tag.name);
    if (trimmed !== tag.name) save({ name: trimmed });
  };

  return (
    <li className="flex items-center gap-1.5 py-1">
      <ColorPicker
        value={tag.color}
        tagName={tag.name}
        disabled={!canEdit}
        onChange={(color) => save({ color })}
      />
      <Input
        size="sm"
        value={name}
        maxLength={50}
        disabled={!canEdit}
        aria-label={t("pages:tags.rename", { tag: tag.name })}
        onChange={(event) => setName(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitName();
          } else if (event.key === "Escape") {
            setName(tag.name);
          }
        }}
        className="min-w-0 flex-1"
      />
      {canDelete &&
        (confirming ? (
          <Button
            variant="destructive-outline"
            size="sm"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(tag.id, {
                onSuccess: () => toast.success(t("pages:tags.deleted")),
                onError: (error) =>
                  toast.error(
                    pageErrorMessage(error) ?? t("pages:tags.deleteError"),
                  ),
              })
            }
            onBlur={() => !remove.isPending && setConfirming(false)}
          >
            {t("pages:tags.confirmDelete")}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("pages:tags.delete", { tag: tag.name })}
            title={t("pages:tags.delete", { tag: tag.name })}
            className="text-muted-foreground"
            onClick={() => setConfirming(true)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        ))}
    </li>
  );
}

type PageTagManagerDialogProps = {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * The workspace's page tags: create, rename, recolor and (page:delete)
 * delete. Changes show on every page at once.
 */
export default function PageTagManagerDialog({
  workspaceId,
  open,
  onOpenChange,
}: PageTagManagerDialogProps) {
  const { t } = useTranslation();
  const tagsQuery = usePageTags(workspaceId, open);
  const { canUpdatePages, canDeletePages, isCheckingPermissions } =
    useWorkspacePermission();
  const canEdit = !isCheckingPermissions && canUpdatePages();
  const canDelete = !isCheckingPermissions && canDeletePages();
  const createTag = useCreatePageTag(workspaceId);
  const [newName, setNewName] = useState("");
  const tags = tagsQuery.data ?? [];

  const create = () => {
    const name = newName.trim();
    if (!name || createTag.isPending) return;
    createTag.mutate(
      { name },
      {
        onSuccess: () => setNewName(""),
        onError: (error) =>
          toast.error(pageErrorMessage(error) ?? t("pages:tags.createError")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("pages:tags.managerTitle")}</DialogTitle>
          <DialogDescription>
            {t("pages:tags.managerDescription")}
          </DialogDescription>
        </DialogHeader>
        <div className="px-6 pb-2">
          {canEdit && (
            <form
              className="mb-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                create();
              }}
            >
              <Input
                size="sm"
                value={newName}
                maxLength={50}
                placeholder={t("pages:tags.newPlaceholder")}
                aria-label={t("pages:tags.newPlaceholder")}
                onChange={(event) => setNewName(event.target.value)}
                className="flex-1"
              />
              <Button
                type="submit"
                size="sm"
                disabled={!newName.trim()}
                loading={createTag.isPending}
              >
                <Plus className="size-3.5" />
                {t("pages:tags.add")}
              </Button>
            </form>
          )}
          {tagsQuery.isLoading ? (
            <div className="space-y-2" aria-hidden="true">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : tagsQuery.isError ? (
            <p className="py-6 text-center text-muted-foreground text-sm">
              {t("pages:tags.loadError")}
            </p>
          ) : tags.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground text-sm">
              {t("pages:tags.emptyManager")}
            </p>
          ) : (
            <ul
              aria-label={t("pages:tags.managerTitle")}
              className={cn("max-h-80 overflow-y-auto")}
            >
              {tags.map((tag) => (
                <TagRow
                  key={tag.id}
                  tag={tag}
                  workspaceId={workspaceId}
                  canEdit={canEdit}
                  canDelete={canDelete}
                />
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:actions.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
