import {
  CheckCircle2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import CommentEditor from "@/components/activity/comment-editor";
import MemberAvatar from "@/components/page/member-avatar";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import ReactionChip from "@/components/reaction/reaction-chip";
import ReactionPicker from "@/components/reaction/reaction-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  useReplyToCommentThread,
  useResolveCommentThread,
  useToggleThreadReaction,
  useUpdateThreadComment,
} from "@/hooks/mutations/comment-thread/use-comment-thread-mutations";
import { useIsOnline } from "@/hooks/use-is-online";
import { cn } from "@/lib/cn";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import type {
  CommentTarget,
  CommentThread,
  ThreadComment,
} from "@/types/comment-thread";
import type { ReactionGroup } from "@/types/reaction";
import ThreadComposer from "./thread-composer";

const VIEWER_CLASS =
  "margaya-comment-viewer [&_.margaya-comment-editor-content_.ProseMirror]:px-0 [&_.margaya-comment-editor-content_.ProseMirror]:pt-0.5 [&_.margaya-comment-editor-content_.ProseMirror]:pb-1";

export type DeleteRequest =
  | { kind: "thread"; threadId: string }
  | { kind: "comment"; threadId: string; commentId: string };

function CommentRow({
  target,
  thread,
  comment,
  canComment,
  onDelete,
}: {
  target: CommentTarget;
  thread: CommentThread;
  comment: ThreadComment;
  canComment: boolean;
  onDelete: (request: DeleteRequest) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const update = useUpdateThreadComment(target);
  const react = useToggleThreadReaction(target);
  const online = useIsOnline();
  const [editing, setEditing] = useState(false);
  const name = comment.user?.name ?? t("common:commentThreads.deletedUser");
  const isFirst = thread.comments[0]?.id === comment.id;
  const groups = comment.reactions as readonly ReactionGroup[];
  const toggle = (emoji: string, reacted: boolean) => {
    if (!online) {
      toast.error(t("pages:comments.offline"));
      return;
    }
    react.mutate(
      { threadId: thread.id, commentId: comment.id, emoji, reacted },
      {
        onError: () =>
          toast.error(t("common:commentThreads.toasts.reactError")),
      },
    );
  };
  const canDelete = isFirst ? thread.canDelete : comment.canDelete;

  return (
    <li className="group/comment space-y-1" data-slot="thread-comment">
      {/* A long name wraps onto more lines rather than being cut. */}
      <div className="flex min-h-6 items-center gap-2">
        <MemberAvatar
          name={name}
          image={comment.user?.image}
          className="size-5 shrink-0"
        />
        <span className="min-w-0 break-words font-medium text-[13px] [overflow-wrap:anywhere]">
          {name}
        </span>
        <span
          className="shrink-0 text-muted-foreground text-xs tabular-nums"
          title={formatDateTime(comment.createdAt)}
        >
          {formatRelativeTime(comment.createdAt)}
        </span>
        {comment.updatedAt !== comment.createdAt && (
          <span className="shrink-0 text-muted-foreground text-xs">
            {t("common:commentThreads.edited")}
          </span>
        )}
        {(comment.canEdit || canDelete) && !editing && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("common:commentThreads.commentMenu")}
                  className="ms-auto text-muted-foreground"
                />
              }
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {comment.canEdit && (
                <DropdownMenuItem onClick={() => setEditing(true)}>
                  <Pencil />
                  {t("common:commentThreads.edit")}
                </DropdownMenuItem>
              )}
              {canDelete && (
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() =>
                    onDelete(
                      isFirst
                        ? { kind: "thread", threadId: thread.id }
                        : {
                            kind: "comment",
                            threadId: thread.id,
                            commentId: comment.id,
                          },
                    )
                  }
                >
                  <Trash2 />
                  {isFirst
                    ? t("common:commentThreads.deleteThread")
                    : t("common:commentThreads.delete")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="ps-7">
        {editing ? (
          <ThreadComposer
            initial={comment.content}
            placeholder={t("common:commentThreads.replyPlaceholder")}
            submitLabel={t("common:commentThreads.save")}
            pending={update.isPending}
            autoFocus
            onCancel={() => setEditing(false)}
            onSubmit={async (content) => {
              try {
                await update.mutateAsync({
                  threadId: thread.id,
                  commentId: comment.id,
                  content,
                });
                setEditing(false);
                return true;
              } catch {
                toast.error(t("common:commentThreads.toasts.saveError"));
                return false;
              }
            }}
          />
        ) : (
          <CommentEditor
            value={comment.content}
            className={VIEWER_CLASS}
            readOnly
          />
        )}
        {!editing && (groups.length > 0 || canComment) && (
          <TooltipProvider>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {groups.map((group) => (
                <ReactionChip
                  key={group.emoji}
                  group={group}
                  meId={user?.id}
                  onToggle={() => {
                    if (canComment || group.reacted) {
                      toggle(group.emoji, group.reacted);
                    }
                  }}
                />
              ))}
              {canComment && (
                <ReactionPicker
                  groups={groups}
                  onPick={(emoji, reacted) => toggle(emoji, reacted)}
                  triggerClassName={cn(
                    "rounded-md",
                    groups.length === 0 &&
                      "pointer-fine:opacity-0 pointer-fine:group-hover/comment:opacity-100 pointer-fine:focus-visible:opacity-100 pointer-fine:has-[[data-popup-open]]:opacity-100",
                  )}
                />
              )}
            </div>
          </TooltipProvider>
        )}
      </div>
    </li>
  );
}

type CommentThreadCardProps = {
  target: CommentTarget;
  thread: CommentThread;
  canComment: boolean;
  active: boolean;
  /** "Detached" when the anchored text or element is gone. */
  anchorLabel: string | null;
  onFocus: () => void;
  onDelete: (request: DeleteRequest) => void;
};

/** One thread: what it is about, its comments, a reply box, resolve. */
export default function CommentThreadCard({
  target,
  thread,
  canComment,
  active,
  anchorLabel,
  onFocus,
  onDelete,
}: CommentThreadCardProps) {
  const { t } = useTranslation();
  const reply = useReplyToCommentThread(target);
  const resolve = useResolveCommentThread(target);
  const online = useIsOnline();
  const [replying, setReplying] = useState(false);
  const resolved = Boolean(thread.resolvedAt);

  const toggleResolved = () =>
    resolve.mutate(
      { threadId: thread.id, resolved: !resolved },
      {
        onError: () =>
          toast.error(t("common:commentThreads.toasts.resolveError")),
      },
    );

  return (
    <article
      aria-label={t("common:commentThreads.threadLabel", {
        name: thread.createdBy?.name ?? t("common:commentThreads.deletedUser"),
      })}
      aria-current={active || undefined}
      data-slot="comment-thread"
      data-thread-id={thread.id}
      className={cn(
        "space-y-2 rounded-lg border border-border/80 bg-card/60 p-3 transition-colors",
        active && "border-ring/70 bg-card",
        resolved && !active && "opacity-80",
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={onFocus}
          className="min-w-0 flex-1 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {thread.quote ? (
            <span className="line-clamp-2 border-warning border-s-2 ps-2 text-muted-foreground text-xs italic">
              {thread.quote}
            </span>
          ) : (
            <span className="text-muted-foreground text-xs">
              {anchorLabel ?? t("common:commentThreads.anchors.whole")}
            </span>
          )}
          {thread.quote && anchorLabel && (
            <span className="mt-0.5 block text-muted-foreground text-xs">
              {anchorLabel}
            </span>
          )}
        </button>
        {resolved && (
          <Badge variant="outline" className="shrink-0">
            {t("common:commentThreads.resolvedBadge")}
          </Badge>
        )}
        {canComment && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="shrink-0 text-muted-foreground"
            aria-label={
              resolved
                ? t("common:commentThreads.reopen")
                : t("common:commentThreads.resolve")
            }
            title={
              resolved
                ? t("common:commentThreads.reopen")
                : t("common:commentThreads.resolve")
            }
            loading={resolve.isPending}
            disabled={!online}
            onClick={toggleResolved}
          >
            {resolved ? (
              <RotateCcw className="size-4" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
          </Button>
        )}
      </div>
      <ul className="space-y-3">
        {thread.comments.map((comment) => (
          <CommentRow
            key={comment.id}
            target={target}
            thread={thread}
            comment={comment}
            canComment={canComment}
            onDelete={onDelete}
          />
        ))}
      </ul>
      {resolved && thread.resolvedBy && (
        <p className="text-muted-foreground text-xs">
          {t("common:commentThreads.resolvedBy", {
            name: thread.resolvedBy.name,
          })}
        </p>
      )}
      {canComment &&
        (replying ? (
          <ThreadComposer
            placeholder={t("common:commentThreads.replyPlaceholder")}
            submitLabel={t("common:commentThreads.reply")}
            pending={reply.isPending}
            autoFocus
            onCancel={() => setReplying(false)}
            onSubmit={async (content) => {
              try {
                await reply.mutateAsync({ threadId: thread.id, content });
                setReplying(false);
                return true;
              } catch {
                toast.error(t("common:commentThreads.toasts.replyError"));
                return false;
              }
            }}
          />
        ) : (
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => setReplying(true)}
          >
            {t("common:commentThreads.reply")}
          </Button>
        ))}
    </article>
  );
}
