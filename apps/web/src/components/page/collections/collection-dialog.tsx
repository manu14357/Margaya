import { type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { isProjectFeatureEnabled } from "@/constants/project-features";
import type {
  PageCollection,
  PageCollectionRules,
} from "@/fetchers/page/page-collections";
import {
  useCreatePageCollection,
  useUpdatePageCollection,
} from "@/hooks/mutations/page/use-page-collection-mutations";
import { usePageTags } from "@/hooks/queries/page/use-page-tags";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import MemberAvatar from "../member-avatar";
import { PageTagDot } from "../page-tags/page-tag-chip";
import { usePageMembers } from "../use-page-members";

export const UPDATED_WITHIN_OPTIONS = [0, 7, 30, 90] as const;

const UPDATED_KEYS: Record<number, string> = {
  0: "pages:collections.updated.any",
  7: "pages:collections.updated.last7",
  30: "pages:collections.updated.last30",
  90: "pages:collections.updated.last90",
};

type Option = { id: string; label: string; leading?: ReactNode };

function CheckList({
  label,
  options,
  selected,
  onChange,
  empty,
}: {
  label: string;
  options: Option[];
  selected: string[];
  onChange: (ids: string[]) => void;
  empty: string;
}) {
  const set = new Set(selected);
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 font-medium text-sm">{label}</legend>
      {options.length === 0 ? (
        <p className="text-muted-foreground text-xs">{empty}</p>
      ) : (
        <div className="max-h-36 overflow-y-auto rounded-md border p-1">
          {options.map((option) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox inside is the control
            <label
              key={option.id}
              className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-sm hover:bg-accent pointer-coarse:min-h-11"
            >
              <Checkbox
                checked={set.has(option.id)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...selected, option.id]
                      : selected.filter((id) => id !== option.id),
                  )
                }
              />
              {option.leading}
              <span className="truncate">{option.label}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

type CollectionDialogProps = {
  workspaceId: string;
  /** Edits this collection; omitted creates one. */
  collection?: PageCollection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (collection: PageCollection) => void;
};

/**
 * Creates or edits a collection: a name and rules (tags, owner, project,
 * updated date). Every rule set must match; pages added by hand always
 * count.
 */
export default function CollectionDialog({
  workspaceId,
  collection,
  open,
  onOpenChange,
  onSaved,
}: CollectionDialogProps) {
  const { t } = useTranslation();
  const ids = useId();
  const create = useCreatePageCollection(workspaceId);
  const update = useUpdatePageCollection();
  const pending = create.isPending || update.isPending;
  const { data: tags } = usePageTags(workspaceId, open);
  const { data: projects } = useGetProjects({ workspaceId });
  const { members, isLoaded: membersLoaded } = usePageMembers(workspaceId);

  const [name, setName] = useState("");
  const [rules, setRules] = useState<PageCollectionRules>({});
  // Filled in once per opening: a live update of the collection must not take
  // away what is being chosen.
  const [filledIn, setFilledIn] = useState(false);
  if (open !== filledIn) {
    setFilledIn(open);
    if (open) {
      setName(collection?.name ?? "");
      setRules(collection?.rules ?? {});
    }
  }

  const tagOptions = useMemo<Option[]>(
    () =>
      (tags ?? []).map((tag) => ({
        id: tag.id,
        label: tag.name,
        leading: <PageTagDot color={tag.color} />,
      })),
    [tags],
  );
  const peopleOptions = useMemo<Option[]>(
    () =>
      [...members.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((member) => ({
          id: member.id,
          label: member.name,
          leading: <MemberAvatar name={member.name} image={member.image} />,
        })),
    [members],
  );
  const projectOptions = useMemo<Option[]>(
    () =>
      (projects ?? [])
        .filter((project) => isProjectFeatureEnabled(project, "pages"))
        .map((project) => ({ id: project.id, label: project.name })),
    [projects],
  );

  // A rule can name a project that was deleted or a person who left. Unseen, it
  // would keep the collection empty with nothing here to take off.
  const withGone = (options: Option[], chosen?: string[], loaded = true) => {
    if (!loaded || !collection) return options;
    const known = new Set(options.map((option) => option.id));
    const gone = (chosen ?? []).filter((id) => !known.has(id));
    return [
      ...options,
      ...gone.map((id) => ({
        id,
        label: t("pages:collections.rules.gone"),
      })),
    ];
  };

  const trimmed = name.trim();
  const submit = () => {
    if (!trimmed || pending) return;
    const json = { name: trimmed, rules };
    const handlers = {
      onSuccess: (saved: PageCollection) => {
        toast.success(
          collection
            ? t("pages:collections.savedToast")
            : t("pages:collections.createdToast"),
        );
        onOpenChange(false);
        onSaved?.(saved);
      },
      onError: (error: Error) =>
        toast.error(
          pageErrorMessage(error) ?? t("pages:collections.saveError"),
        ),
    };
    if (collection) {
      update.mutate({ collectionId: collection.id, json }, handlers);
    } else {
      create.mutate(json, handlers);
    }
  };

  const updatedWithin = rules.updatedWithinDays ?? 0;

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {collection
                ? t("pages:collections.editTitle")
                : t("pages:collections.newTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("pages:collections.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto px-6 pb-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-name`}>
                {t("pages:collections.name")}
              </Label>
              <Input
                id={`${ids}-name`}
                autoFocus
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <CheckList
              label={t("pages:collections.rules.tags")}
              options={withGone(
                tagOptions,
                collection?.rules.tagIds,
                Boolean(tags),
              )}
              selected={rules.tagIds ?? []}
              onChange={(tagIds) => setRules({ ...rules, tagIds })}
              empty={t("pages:collections.rules.noTags")}
            />
            {(rules.tagIds?.length ?? 0) > 1 && (
              <RadioGroup
                aria-label={t("pages:collections.rules.tagMode")}
                value={rules.tagMode ?? "any"}
                onValueChange={(value) =>
                  setRules({ ...rules, tagMode: value as "any" | "all" })
                }
                className="flex flex-wrap gap-4"
              >
                {(["any", "all"] as const).map((mode) => (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the radio inside is the control
                  <label key={mode} className="flex items-center gap-2 text-sm">
                    <Radio value={mode} />
                    {mode === "any"
                      ? t("pages:collections.rules.anyTag")
                      : t("pages:collections.rules.allTags")}
                  </label>
                ))}
              </RadioGroup>
            )}
            <CheckList
              label={t("pages:collections.rules.createdBy")}
              options={withGone(
                peopleOptions,
                collection?.rules.createdByIds,
                membersLoaded,
              )}
              selected={rules.createdByIds ?? []}
              onChange={(createdByIds) => setRules({ ...rules, createdByIds })}
              empty={t("pages:collections.rules.noPeople")}
            />
            <CheckList
              label={t("pages:collections.rules.projects")}
              options={withGone(
                projectOptions,
                collection?.rules.projectIds,
                Boolean(projects),
              )}
              selected={rules.projectIds ?? []}
              onChange={(projectIds) => setRules({ ...rules, projectIds })}
              empty={t("pages:collections.rules.noProjects")}
            />
            <fieldset className="min-w-0">
              <legend className="mb-1 font-medium text-sm">
                {t("pages:collections.rules.updated")}
              </legend>
              <RadioGroup
                aria-label={t("pages:collections.rules.updated")}
                value={String(updatedWithin)}
                onValueChange={(value) => {
                  const days = Number(value);
                  setRules({
                    ...rules,
                    updatedWithinDays: days > 0 ? days : undefined,
                  });
                }}
                className="flex flex-wrap gap-x-4 gap-y-2"
              >
                {UPDATED_WITHIN_OPTIONS.map((days) => (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the radio inside is the control
                  <label key={days} className="flex items-center gap-2 text-sm">
                    <Radio value={String(days)} />
                    {t(UPDATED_KEYS[days] ?? UPDATED_KEYS[0])}
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
            <p className="text-muted-foreground text-xs">
              {t("pages:collections.rulesHint")}
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={!trimmed} loading={pending}>
              {collection
                ? t("pages:collections.save")
                : t("pages:collections.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
