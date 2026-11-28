import { MessageSquare } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import TrashConfirmDialog from "@/components/trash/trash-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import {
  useCreateCommentThread,
  useDeleteCommentThread,
  useDeleteThreadComment,
} from "@/hooks/mutations/comment-thread/use-comment-thread-mutations";
import { useCommentThreads } from "@/hooks/queries/comment-thread/use-comment-threads";
import {
  useActiveThreadId,
  useCommentUi,
} from "@/lib/comment-threads/comment-ui-store";
import { filterThreads } from "@/lib/comment-threads/filter-threads";
import { toast } from "@/lib/toast";
import type {
  CommentTarget,
  CommentThread,
  ThreadFilter,
} from "@/types/comment-thread";
import CommentThreadCard, { type DeleteRequest } from "./comment-thread-card";
import ThreadComposer from "./thread-composer";

const FILTERS: { value: ThreadFilter; key: string }[] = [
  { value: "open", key: "common:commentThreads.filters.open" },
  { value: "resolved", key: "common:commentThreads.filters.resolved" },
  { value: "mine", key: "common:commentThreads.filters.mine" },
  { value: "all", key: "common:commentThreads.filters.all" },
];

type CommentThreadPanelProps = {
  target: CommentTarget;
  /** Scroll or zoom to the thread's text, block, element or pin. */
  onFocusThread?: (thread: CommentThread) => void;
  /** A line about where the thread sits, or null for the whole target. */
  anchorLabel: (thread: CommentThread) => string | null;
  /** The composer's placeholder for a thread on the whole page or board. */
  wholePlaceholder: string;
  /** Shown instead of the composer when commenting is off (archived...). */
  closedNote?: ReactNode;
  /** Extra actions beside the filters (a board's "Drop a pin"). */
  actions?: ReactNode;
};

/**
 * Comment threads of one page or board: filters, the thread being started
 * from a selection or pin, every thread with replies, reactions and resolve,
 * and a composer for a thread on the whole target.
 */
export default function CommentThreadPanel({
  target,
  onFocusThread,
  anchorLabel,
  wholePlaceholder,
  closedNote,
  actions,
}: CommentThreadPanelProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const query = useCommentThreads(target);
  const create = useCreateCommentThread(target);
  const removeThread = useDeleteCommentThread(target);
  const removeComment = useDeleteThreadComment(target);
  const draft = useCommentUi((state) =>
    state.draft?.target.id === target.id ? state.draft : null,
  );
  const clearDraft = useCommentUi((state) => state.clearDraft);
  const activate = useCommentUi((state) => state.activate);
  const activeId = useActiveThreadId(target.id);
  const [filter, setFilter] = useState<ThreadFilter>("open");
  const [deleting, setDeleting] = useState<DeleteRequest | null>(null);

  const threads = query.data?.threads;
  const canComment = query.data?.canComment ?? false;
  const shown = useMemo(
    () => filterThreads(threads ?? [], filter, user?.id ?? null),
    [threads, filter, user?.id],
  );

  // A thread focused from the text or canvas shows even when filtered out.
  const activeThread = threads?.find((thread) => thread.id === activeId);
  useEffect(() => {
    if (!activeThread) return;
    if (!shown.some((thread) => thread.id === activeThread.id)) {
      setFilter(activeThread.resolvedAt ? "resolved" : "open");
    }
    const element = document.querySelector(
      `[data-slot="comment-thread"][data-thread-id="${CSS.escape(activeThread.id)}"]`,
    );
    element?.scrollIntoView({ block: "nearest" });
  }, [activeThread, shown]);

  const submitDraft = async (content: string) => {
    try {
      const thread = await create.mutateAsync({
        content,
        anchor: draft?.anchor,
      });
      clearDraft();
      setFilter("open");
      activate(target.id, thread.id);
      return true;
    } catch {
      toast.error(t("common:commentThreads.toasts.addError"));
      return false;
    }
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const done = {
      onError: () => toast.error(t("common:commentThreads.toasts.deleteError")),
      onSettled: () => setDeleting(null),
    };
    if (deleting.kind === "thread") {
      removeThread.mutate(deleting.threadId, done);
    } else {
      removeComment.mutate(
        { threadId: deleting.threadId, commentId: deleting.commentId },
        done,
      );
    }
  };

  let list: ReactNode;
  if (query.isPending) {
    list = (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  } else if (query.isError) {
    list = (
      <div className="flex items-center gap-2 text-muted-foreground text-sm">
        <span>{t("common:commentThreads.loadError")}</span>
        <Button variant="outline" size="xs" onClick={() => query.refetch()}>
          {t("common:commentThreads.retry")}
        </Button>
      </div>
    );
  } else if (shown.length === 0) {
    list = (
      <Empty className="py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageSquare />
          </EmptyMedia>
          <EmptyTitle>
            {threads?.length
              ? t("common:commentThreads.emptyFiltered")
              : t("common:commentThreads.emptyTitle")}
          </EmptyTitle>
          <EmptyDescription>
            {t("common:commentThreads.emptyDescription")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else {
    list = (
      <div className="space-y-3">
        {shown.map((thread) => (
          <CommentThreadCard
            key={thread.id}
            target={target}
            thread={thread}
            canComment={canComment}
            active={thread.id === activeId}
            anchorLabel={anchorLabel(thread)}
            onFocus={() => {
              activate(target.id, thread.id);
              onFocusThread?.(thread);
            }}
            onDelete={setDeleting}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-slot="comment-thread-panel">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("common:commentThreads.filters.label")}
          value={[filter]}
          onValueChange={(values) => {
            const next = FILTERS.find((item) => item.value === values[0]);
            if (next) setFilter(next.value);
          }}
        >
          {FILTERS.map((item) => (
            <Toggle
              key={item.value}
              value={item.value}
              className="pointer-coarse:min-w-11"
            >
              {t(item.key)}
            </Toggle>
          ))}
        </ToggleGroup>
        {actions}
      </div>
      {draft && canComment && (
        <div className="space-y-2" data-slot="thread-draft">
          {draft.anchor?.quote && (
            <p className="line-clamp-3 border-warning border-s-2 ps-2 text-muted-foreground text-xs italic">
              {draft.anchor.quote}
            </p>
          )}
          <ThreadComposer
            placeholder={t("common:commentThreads.placeholder")}
            submitLabel={t("common:commentThreads.add")}
            pending={create.isPending}
            autoFocus
            onCancel={clearDraft}
            onSubmit={submitDraft}
          />
        </div>
      )}
      {list}
      {canComment && !draft ? (
        <ThreadComposer
          placeholder={wholePlaceholder}
          submitLabel={t("common:commentThreads.add")}
          pending={create.isPending}
          onSubmit={async (content) => {
            try {
              await create.mutateAsync({ content });
              setFilter("open");
              return true;
            } catch {
              toast.error(t("common:commentThreads.toasts.addError"));
              return false;
            }
          }}
        />
      ) : (
        !canComment && query.isSuccess && closedNote
      )}
      <TrashConfirmDialog
        open={deleting !== null}
        title={
          deleting?.kind === "thread"
            ? t("common:commentThreads.deleteThreadTitle")
            : t("common:commentThreads.deleteTitle")
        }
        description={
          deleting?.kind === "thread"
            ? t("common:commentThreads.deleteThreadDescription")
            : t("common:commentThreads.deleteDescription")
        }
        action={t("common:commentThreads.delete")}
        pending={removeThread.isPending || removeComment.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
