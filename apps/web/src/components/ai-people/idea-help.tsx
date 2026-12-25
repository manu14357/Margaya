import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { groupIdeas, streamIdeaAnswer } from "@/fetchers/ai/people";
import type { Suggestion } from "@/fetchers/people/suggestions";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { aiErrorKey } from "@/lib/ai/format";
import { toUiLocale } from "@/lib/ai/locale";
import { toast } from "@/lib/toast";

/** Fewer ideas than this need no sorting. */
const MIN_IDEAS = 3;

/** Sorts the open ideas into groups to look through; nothing is changed. */
export function GroupIdeasButton({
  workspaceId,
  ideas,
  onOpen,
}: {
  workspaceId: string;
  /** The open ideas on the page; the groups name them by id. */
  ideas: readonly Suggestion[];
  onOpen: (ideaId: string) => void;
}) {
  const { t } = useTranslation();
  const { available } = useAiAvailability(null, "people");
  const locale = useAiLocale();
  const [open, setOpen] = useState(false);
  const group = useMutation({
    networkMode: "always",
    mutationFn: () => groupIdeas(workspaceId, locale),
    onSuccess: () => setOpen(true),
    onError: (error) => toast.error(t(aiErrorKey(error))),
  });
  if (!available || ideas.length < MIN_IDEAS) return null;
  const byId = new Map(ideas.map((idea) => [idea.id, idea]));
  const groups = (group.data?.groups ?? [])
    .map((one) => ({
      ...one,
      ideas: one.ideaIds.flatMap((id) => byId.get(id) ?? []),
    }))
    // An idea closed meanwhile is gone from the page.
    .filter((one) => one.ideas.length > 1);

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="text-muted-foreground"
        loading={group.isPending}
        onClick={() => group.mutate()}
      >
        <Sparkles aria-hidden />
        {t("ai:people.ideas.group")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("ai:people.ideas.title")}</DialogTitle>
            <DialogDescription>
              {t("ai:people.ideas.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {groups.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t("ai:people.ideas.none")}
              </p>
            ) : (
              <ul className="space-y-3">
                {groups.map((one) => (
                  <li
                    key={one.ideaIds.join(" ")}
                    className="space-y-2 rounded-md border bg-card px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="min-w-0 break-words font-medium text-sm">
                        {one.title}
                      </h3>
                      {!one.sure && (
                        <Badge variant="warning">{t("ai:people.check")}</Badge>
                      )}
                    </div>
                    {one.summary && (
                      <p className="text-muted-foreground text-sm">
                        {one.summary}
                      </p>
                    )}
                    <ul className="space-y-0.5">
                      {one.ideas.map((idea) => (
                        <li key={idea.id}>
                          <button
                            type="button"
                            className="w-full rounded-sm px-1.5 py-1 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => {
                              setOpen(false);
                              onOpen(idea.id);
                            }}
                          >
                            {idea.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
            {(group.data?.leftOut ?? 0) > 0 && (
              <p className="text-muted-foreground text-xs">
                {t("ai:people.ideas.leftOut", {
                  count: group.data?.leftOut ?? 0,
                })}
              </p>
            )}
          </DialogPanel>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A first answer to an idea; what is typed already says what it should say. */
export function DraftIdeaAnswer({
  workspaceId,
  suggestionId,
  points,
  onUse,
}: {
  workspaceId: string;
  suggestionId: string;
  points: string;
  onUse: (text: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <AiWords
      workspaceId={workspaceId}
      app="people"
      label={t("ai:people.ideas.draft")}
      onUse={onUse}
      topic={{
        kind: "own",
        key: suggestionId,
        run: (locale, handlers) =>
          streamIdeaAnswer(
            {
              workspaceId,
              suggestionId,
              locale: toUiLocale(locale),
              ...(points.trim()
                ? { points: points.trim().slice(0, 1000) }
                : {}),
            },
            handlers,
          ),
      }}
    />
  );
}
