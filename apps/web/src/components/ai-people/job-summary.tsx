import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type JobNote,
  listJobNotes,
  streamJobSummary,
} from "@/fetchers/ai/people";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { aiErrorKey } from "@/lib/ai/format";
import { toUiLocale } from "@/lib/ai/locale";
import { formatDateTime } from "@/lib/format";

/**
 * Drafts the customer's message from the notes ticked here. Only a comment
 * that is public already starts ticked: what the customer may know is the
 * technician's decision, note by note.
 */
export function JobSummaryDraft({
  workspaceId,
  jobId,
  projectId,
  onUse,
}: {
  workspaceId: string;
  jobId: string;
  projectId?: string | null;
  onUse: (text: string) => void;
}) {
  const { t } = useTranslation();
  const { available } = useAiAvailability(projectId, "service");
  const [open, setOpen] = useState(false);
  if (!available) return null;
  if (!open) {
    return (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="w-fit text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Sparkles aria-hidden className="size-3" />
        {t("ai:people.job.draft")}
      </Button>
    );
  }
  return (
    <NotePicker
      workspaceId={workspaceId}
      jobId={jobId}
      projectId={projectId}
      onUse={(text) => {
        onUse(text);
        setOpen(false);
      }}
      onClose={() => setOpen(false)}
    />
  );
}

function NotePicker({
  workspaceId,
  jobId,
  projectId,
  onUse,
  onClose,
}: {
  workspaceId: string;
  jobId: string;
  projectId?: string | null;
  onUse: (text: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const notes = useQuery({
    queryKey: ["service", workspaceId, "job-notes", jobId],
    queryFn: () => listJobNotes(workspaceId, jobId),
    // Written a moment ago in another tab or on the floor: read again.
    staleTime: 0,
  });
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const ticked = (note: JobNote) => changed[note.id] ?? note.shared;
  const kinds: Record<JobNote["kind"], string> = {
    problem: t("ai:people.job.kinds.problem"),
    findings: t("ai:people.job.kinds.findings"),
    resolution: t("ai:people.job.kinds.resolution"),
    comment: t("ai:people.job.kinds.comment"),
  };
  const noteIds = (notes.data ?? []).filter(ticked).map((note) => note.id);

  return (
    <section
      aria-label={t("ai:people.job.draft")}
      className="space-y-2 rounded-md border bg-muted/30 px-3 py-2.5 text-sm"
    >
      <p className="text-muted-foreground text-xs">{t("ai:people.job.hint")}</p>
      {notes.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : notes.isError ? (
        <p role="alert" className="text-destructive-foreground text-xs">
          {t(aiErrorKey(notes.error))}
        </p>
      ) : notes.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("ai:people.job.none")}
        </p>
      ) : (
        <ul className="max-h-60 space-y-2 overflow-y-auto">
          {notes.data.map((note) => (
            <li key={note.id}>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
              <label className="flex items-start gap-2">
                <Checkbox
                  className="mt-0.5"
                  checked={ticked(note)}
                  onCheckedChange={(on) =>
                    setChanged((list) => ({ ...list, [note.id]: on === true }))
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
                    {[
                      kinds[note.kind],
                      note.author,
                      note.createdAt &&
                        formatDateTime(note.createdAt, i18n.language),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {note.shared && (
                      <Badge variant="outline">
                        {t("ai:people.job.public")}
                      </Badge>
                    )}
                  </span>
                  <span className="line-clamp-3 whitespace-pre-line break-words">
                    {note.text}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-start gap-1">
        {noteIds.length > 0 ? (
          <AiWords
            workspaceId={workspaceId}
            app="service"
            projectId={projectId}
            label={t("ai:people.job.write")}
            onUse={onUse}
            topic={{
              kind: "own",
              // Other notes, another text.
              key: noteIds.join(" "),
              run: (locale, handlers) =>
                streamJobSummary(
                  { workspaceId, jobId, noteIds, locale: toUiLocale(locale) },
                  handlers,
                ),
            }}
          />
        ) : (
          (notes.data?.length ?? 0) > 0 && (
            <p className="py-1 text-muted-foreground text-xs">
              {t("ai:people.job.pick")}
            </p>
          )
        )}
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>
          {t("ai:commercial.close")}
        </Button>
      </div>
    </section>
  );
}
