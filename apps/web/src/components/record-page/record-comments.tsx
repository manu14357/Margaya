import { MessageSquare, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  LoadError,
  RecordSection,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { MemberAvatar } from "@/components/task-filters/subjects/member-avatar";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Textarea } from "@/components/ui/textarea";
import type { RecordComment } from "@/fetchers/record-comment/record-comments";
import { useRecordCommentMutations } from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useRecordComments } from "@/hooks/queries/record-file/use-record-services";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";

// Plain-text comments on an app record, oldest first. People who may update
// the record write; authors edit their own; deleting needs authorship or
// the record's update right. The API checks all of it.

export const MAX_COMMENT_LENGTH = 10_000;

export type RecordCommentsProps = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  /** The section's heading; "Comments" when left out. */
  title?: string;
};

function Composer({
  initial = "",
  label,
  submitLabel,
  pending,
  onSubmit,
  onCancel,
}: {
  initial?: string;
  label: string;
  submitLabel: string;
  pending: boolean;
  onSubmit: (content: string) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [content, setContent] = useState(initial);
  const trimmed = content.trim();
  const submit = useSingleFlight(async () => {
    if (!trimmed) return;
    try {
      await onSubmit(trimmed);
      setContent("");
    } catch {
      // The caller's toast says why; the text stays for another try.
    }
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Textarea
        value={content}
        rows={onCancel ? 3 : 2}
        maxLength={MAX_COMMENT_LENGTH}
        placeholder={label}
        aria-label={label}
        onChange={(event) => setContent(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="flex justify-end gap-1.5">
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            {t("common:actions.cancel")}
          </Button>
        )}
        <Button type="submit" size="sm" loading={pending} disabled={!trimmed}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function CommentItem({
  comment,
  editing,
  onEdit,
  onCancelEdit,
  onSave,
  onDelete,
  saving,
}: {
  comment: RecordComment;
  editing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSave: (content: string) => Promise<unknown>;
  onDelete: () => void;
  saving: boolean;
}) {
  const { t } = useTranslation();
  const name = comment.author?.name ?? t("records:comments.formerMember");
  const actionsLabel = t("records:comments.actions");
  return (
    <li className="flex gap-3 px-3 py-3 sm:px-4">
      <MemberAvatar
        name={name}
        image={comment.author?.image}
        className="mt-0.5 size-6"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-sm">{name}</span>
          <time
            dateTime={String(comment.createdAt)}
            title={formatDateTime(comment.createdAt)}
            className="shrink-0 text-muted-foreground text-xs"
          >
            {formatRelativeTime(comment.createdAt)}
          </time>
          {comment.editedAt && (
            <span className="shrink-0 text-muted-foreground text-xs">
              {t("records:comments.edited")}
            </span>
          )}
          {(comment.canEdit || comment.canDelete) && !editing && (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ms-auto"
                    aria-label={actionsLabel}
                    title={actionsLabel}
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </MenuTrigger>
              <MenuPopup align="end">
                {comment.canEdit && (
                  <MenuItem onClick={onEdit}>
                    <Pencil aria-hidden />
                    {t("records:comments.edit")}
                  </MenuItem>
                )}
                {comment.canEdit && comment.canDelete && <MenuSeparator />}
                {comment.canDelete && (
                  <MenuItem variant="destructive" onClick={onDelete}>
                    <Trash2 aria-hidden />
                    {t("records:comments.delete")}
                  </MenuItem>
                )}
              </MenuPopup>
            </Menu>
          )}
        </div>
        {editing ? (
          <Composer
            initial={comment.content}
            label={t("records:comments.editLabel")}
            submitLabel={t("records:actions.save")}
            pending={saving}
            onSubmit={onSave}
            onCancel={onCancelEdit}
          />
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm">
            {comment.content}
          </p>
        )}
      </div>
    </li>
  );
}

export function RecordComments({
  workspaceId,
  recordType,
  recordId,
  title,
}: RecordCommentsProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const ref = { workspaceId, recordType, recordId };
  const { data, isLoading, isError, refetch } = useRecordComments(ref);
  const { add, edit, remove } = useRecordCommentMutations(ref);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<RecordComment | null>(null);
  const comments = data?.comments ?? [];

  const failed = (fallback: string) => (caught: unknown) => {
    toast.error(errorText(caught, fallback));
    throw caught;
  };

  return (
    <RecordSection
      id={headingId}
      title={
        <span className="inline-flex items-center gap-2">
          {title ?? t("records:comments.title")}
          {comments.length > 0 && (
            <span className="font-normal text-muted-foreground tabular-nums">
              {comments.length}
            </span>
          )}
        </span>
      }
    >
      <div className="overflow-hidden rounded-md border border-border bg-card">
        {isLoading ? (
          <RowsSkeleton rows={2} />
        ) : isError ? (
          <LoadError onRetry={() => void refetch()} />
        ) : comments.length === 0 ? (
          <EmptyState
            className="py-8"
            icon={<MessageSquare aria-hidden />}
            title={t("records:comments.emptyTitle")}
            description={
              data?.canComment
                ? t("records:comments.emptyDescriptionCanComment")
                : t("records:comments.emptyDescription")
            }
          />
        ) : (
          <ul aria-labelledby={headingId} className="divide-y divide-border/60">
            {comments.map((comment) => (
              <CommentItem
                key={comment.id}
                comment={comment}
                editing={editingId === comment.id}
                saving={edit.isPending}
                onEdit={() => setEditingId(comment.id)}
                onCancelEdit={() => setEditingId(null)}
                onDelete={() => setDeleting(comment)}
                onSave={(content) =>
                  edit
                    .mutateAsync({ commentId: comment.id, content })
                    .then(() => setEditingId(null))
                    .catch(failed(t("records:comments.saveFailed")))
                }
              />
            ))}
          </ul>
        )}
      </div>
      {data?.canComment && (
        <Composer
          label={t("records:comments.placeholder")}
          submitLabel={t("records:comments.send")}
          pending={add.isPending}
          onSubmit={(content) =>
            add
              .mutateAsync(content)
              .catch(failed(t("records:comments.saveFailed")))
          }
        />
      )}
      <ConfirmDelete
        name={t("records:comments.thisComment")}
        description={t("records:comments.deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        pending={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => setDeleting(null),
            onError: (caught) =>
              toast.error(
                errorText(caught, t("records:comments.deleteFailed")),
              ),
          });
        }}
      />
    </RecordSection>
  );
}

export default RecordComments;
