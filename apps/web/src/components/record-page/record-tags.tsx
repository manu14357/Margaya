import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  RecordSection,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useSetRecordTags } from "@/hooks/mutations/record-file/use-record-service-mutations";
import {
  useRecordTagSuggestions,
  useRecordTags,
} from "@/hooks/queries/record-file/use-record-services";
import { toast } from "@/lib/toast";

// Free tags on an app record, suggested from the tags other records of the
// same type use. Each add or remove saves the whole list.

export const MAX_TAGS = 30;
export const MAX_TAG_LENGTH = 40;

export type RecordTagsProps = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  canEdit?: boolean;
  /** The section's heading; "Tags" when left out. */
  title?: string;
};

/** `tags` plus `input` (comma separated), trimmed, case-insensitively unique. */
export function addTags(tags: readonly string[], input: string): string[] {
  const next = [...tags];
  for (const raw of input.split(",")) {
    const tag = raw.trim().replace(/\s+/g, " ").slice(0, MAX_TAG_LENGTH);
    if (!tag) continue;
    if (next.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      continue;
    }
    if (next.length >= MAX_TAGS) break;
    next.push(tag);
  }
  return next;
}

export function RecordTags({
  workspaceId,
  recordType,
  recordId,
  canEdit = true,
  title,
}: RecordTagsProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const listId = useId();
  const ref = { workspaceId, recordType, recordId };
  const { data, isLoading, isError } = useRecordTags(ref);
  const editable = canEdit && Boolean(data?.canEdit);
  const { data: suggestions } = useRecordTagSuggestions(
    workspaceId,
    recordType,
    editable,
  );
  const save = useSetRecordTags(ref);
  const [draft, setDraft] = useState("");

  if (isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-6 w-48" />
      </div>
    );
  }
  if (isError || !data) return null;
  const tags = data.tags;
  if (tags.length === 0 && !editable) return null;

  const commit = (next: string[]) =>
    save.mutate(next, {
      onError: (caught) =>
        toast.error(errorText(caught, t("records:tags.saveFailed"))),
    });

  const add = () => {
    const next = addTags(tags, draft);
    setDraft("");
    if (next.length !== tags.length) commit(next);
  };

  const unused = (suggestions?.tags ?? []).filter(
    (tag) =>
      !tags.some((existing) => existing.toLowerCase() === tag.toLowerCase()),
  );
  const full = tags.length >= MAX_TAGS;
  const addLabel = t("records:tags.add");

  return (
    <RecordSection id={headingId} title={title ?? t("records:tags.title")}>
      <ul
        aria-labelledby={headingId}
        className="flex flex-wrap items-center gap-1.5"
      >
        {tags.map((tag) => (
          <li key={tag}>
            <Badge variant="secondary" size="lg" className="gap-1 ps-2">
              {tag}
              {editable && (
                <button
                  type="button"
                  className="-me-0.5 inline-flex cursor-pointer items-center rounded-sm p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t("records:tags.remove", { tag })}
                  disabled={save.isPending}
                  onClick={() => commit(tags.filter((entry) => entry !== tag))}
                >
                  <X aria-hidden className="size-3" />
                </button>
              )}
            </Badge>
          </li>
        ))}
        {tags.length === 0 && (
          <li className="text-muted-foreground text-sm">
            {t("records:tags.empty")}
          </li>
        )}
      </ul>
      {editable && !full && (
        <form
          className="flex max-w-sm items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <Input
            value={draft}
            maxLength={MAX_TAG_LENGTH * 4}
            list={listId}
            placeholder={t("records:tags.placeholder")}
            aria-label={addLabel}
            className="h-7.5 [&_[data-slot=input]]:h-7 [&_[data-slot=input]]:text-xs"
            onChange={(event) => setDraft(event.target.value)}
          />
          <datalist id={listId}>
            {unused.map((tag) => (
              <option key={tag} value={tag} />
            ))}
          </datalist>
          <Button
            type="submit"
            size="icon-sm"
            variant="outline"
            aria-label={addLabel}
            title={addLabel}
            disabled={!draft.trim() || save.isPending}
          >
            <Plus aria-hidden />
          </Button>
        </form>
      )}
    </RecordSection>
  );
}

export default RecordTags;
