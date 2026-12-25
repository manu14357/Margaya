import { Link } from "@tanstack/react-router";
import { Undo2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import type { useSignatureStep } from "@/components/signatures/use-signature-step";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { DocumentRevision } from "@/fetchers/quality/documents";
import {
  useApproveRevision,
  useDeleteRevision,
  useSendBackRevision,
  useSubmitRevision,
  useUpdateRevision,
} from "@/hooks/mutations/quality/use-documents-mutations";
import { toast } from "@/lib/toast";
import { errorText, localDay, shortDate } from "../quality-states";
import { MetaLine, QualitySection } from "../quality-ui";
import { ApprovedTextDialog } from "./approved-text-dialog";
import { RevisionStatusChip } from "./document-ui";
import { PageBodyDialog } from "./page-body-dialog";

type SigningStep = ReturnType<typeof useSignatureStep>;

const bodyLink =
  "min-w-0 break-words rounded-sm text-start font-medium text-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The document's text: a Margaya page, or one of its files below. Once
 * approved, a page shows as it was then, not as it is now.
 */
function BodyLink({
  workspaceId,
  documentId,
  revision: { id: revisionId, body },
}: {
  workspaceId: string;
  documentId: string;
  revision: DocumentRevision;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!body) return null;
  if (body.name === null) {
    return (
      <span className="text-muted-foreground text-sm">
        {t("quality:documents.body.hidden")}
      </span>
    );
  }
  if (body.copied) {
    return (
      <>
        <button
          type="button"
          className={bodyLink}
          onClick={() => setOpen(true)}
        >
          {body.name || t("quality:documents.body.untitled")}
        </button>
        <ApprovedTextDialog
          workspaceId={workspaceId}
          documentId={documentId}
          revisionId={revisionId}
          name={body.name || t("quality:documents.body.untitled")}
          open={open}
          onOpenChange={setOpen}
        />
      </>
    );
  }
  if (body.kind === "page" && body.projectId && body.id) {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId"
        params={{ workspaceId, projectId: body.projectId, pageId: body.id }}
        className={bodyLink}
      >
        {body.name}
      </Link>
    );
  }
  return (
    <span className="min-w-0 break-words text-sm">
      {t("quality:documents.body.file", { name: body.name })}
    </span>
  );
}

/** The revision being worked on: its text, what changed, and the next step. */
export function PendingRevision({
  workspaceId,
  documentId,
  revision,
  canEdit,
  canApprove,
  only,
  signing,
}: {
  workspaceId: string;
  documentId: string;
  revision: DocumentRevision;
  canEdit: boolean;
  canApprove: boolean;
  /** The document's only revision: it goes with the document, not alone. */
  only: boolean;
  signing: SigningStep;
}) {
  const { t, i18n } = useTranslation();
  const summaryId = useId();
  const update = useUpdateRevision(workspaceId, documentId);
  const submit = useSubmitRevision(workspaceId, documentId);
  const remove = useDeleteRevision(workspaceId, documentId);
  const [summary, setSummary] = useState(revision.changeSummary ?? "");
  const summaryInput = useRef<HTMLTextAreaElement>(null);
  const [dialog, setDialog] = useState<
    "page" | "approve" | "sendBack" | "delete" | null
  >(null);
  const toggle = (name: typeof dialog) => (open: boolean) =>
    setDialog(open ? name : null);
  // A live change never overwrites what is being typed.
  useEffect(() => {
    if (document.activeElement !== summaryInput.current) {
      setSummary(revision.changeSummary ?? "");
    }
  }, [revision.changeSummary]);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));
  const isDraft = revision.status === "draft";
  const editable = isDraft && canEdit;
  // The summary on its way to the server, with what it says.
  const sending = useRef<{
    text: string | null;
    done: Promise<boolean>;
  } | null>(null);
  /** Whether the typed summary is saved, once it is. */
  const saveSummary = (): Promise<boolean> => {
    const text = summary.trim() || null;
    const before = sending.current;
    if (before?.text === text) return before.done;
    if (!before && text === revision.changeSummary) {
      return Promise.resolve(true);
    }
    const done = (before?.done ?? Promise.resolve(true))
      .then(() =>
        update.mutateAsync({ revisionId: revision.id, changeSummary: text }),
      )
      .then(
        () => true,
        (caught) => {
          failed(caught);
          return false;
        },
      )
      .finally(() => {
        if (sending.current?.done === done) sending.current = null;
      });
    sending.current = { text, done };
    return done;
  };
  const [submitting, setSubmitting] = useState(false);
  // The revision locks when it is sent, so its summary is saved first.
  const submitRevision = async () => {
    setSubmitting(true);
    try {
      if (!(await saveSummary())) return;
      await submit.mutateAsync(revision.id);
      toast.success(t("quality:documents.submitted"));
    } catch (caught) {
      failed(caught);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <QualitySection
      id="document-pending"
      title={t("quality:documents.revisionTitle", {
        revision: revision.revision,
      })}
      badge={<RevisionStatusChip status={revision.status} />}
    >
      <div
        className="flex flex-col gap-4 rounded-md border border-border bg-card p-3 sm:p-4"
        data-tip="quality.document.revision"
      >
        {revision.reviewNote && isDraft && (
          <Alert variant="warning">
            <Undo2 aria-hidden />
            <AlertTitle>{t("quality:documents.sentBackTitle")}</AlertTitle>
            <AlertDescription className="whitespace-pre-wrap">
              {revision.reviewNote}
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col gap-1.5">
          <p className="font-medium text-sm">
            {t("quality:documents.body.title")}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {revision.body ? (
              <BodyLink
                workspaceId={workspaceId}
                documentId={documentId}
                revision={revision}
              />
            ) : (
              <span className="text-muted-foreground text-sm">
                {t("quality:documents.body.none")}
              </span>
            )}
            {editable && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => setDialog("page")}
              >
                {t("quality:documents.body.choosePage")}
              </Button>
            )}
          </div>
          {editable && (
            <p className="text-muted-foreground text-xs">
              {t("quality:documents.body.hint")}
            </p>
          )}
        </div>
        {(editable || revision.changeSummary) && (
          <div className="flex flex-col gap-1.5">
            {editable ? (
              <>
                <Label htmlFor={summaryId}>
                  {t("quality:documents.fields.changeSummary")}
                </Label>
                <Textarea
                  ref={summaryInput}
                  id={summaryId}
                  value={summary}
                  maxLength={2000}
                  rows={2}
                  placeholder={t("quality:documents.changeSummaryPlaceholder")}
                  onChange={(event) => setSummary(event.target.value)}
                  onBlur={() => void saveSummary()}
                />
              </>
            ) : (
              <>
                <p className="font-medium text-sm">
                  {t("quality:documents.fields.changeSummary")}
                </p>
                <p className="whitespace-pre-wrap text-sm">
                  {revision.changeSummary}
                </p>
              </>
            )}
          </div>
        )}
        {!isDraft && (
          <MetaLine
            parts={[
              revision.submittedAt &&
                t("quality:documents.submittedBy", {
                  name: revision.submittedBy?.name ?? t("quality:someone"),
                  date: shortDate(revision.submittedAt, i18n.language),
                }),
              revision.status === "approved" &&
                revision.effectiveFrom &&
                t("quality:documents.takesEffect", {
                  date: shortDate(
                    `${revision.effectiveFrom}T00:00:00`,
                    i18n.language,
                  ),
                }),
            ]}
          />
        )}
        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={!revision.body}
              loading={submitting}
              onClick={() => void submitRevision()}
            >
              {t("quality:documents.submit")}
            </Button>
            {!only && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("delete")}
              >
                {t("quality:documents.deleteRevision")}
              </Button>
            )}
          </div>
        )}
        {revision.status === "in_review" &&
          (canApprove ? (
            <div className="flex flex-wrap items-center gap-2">
              {revision.own && revision.selfApproval !== "only_you" ? (
                <p className="text-muted-foreground text-sm">
                  {revision.selfApproval === "signature"
                    ? t("quality:documents.ownRevisionSignature")
                    : t("quality:documents.ownRevision")}
                </p>
              ) : (
                <Button size="sm" onClick={() => setDialog("approve")}>
                  {t("quality:documents.approve")}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDialog("sendBack")}
              >
                {t("quality:documents.sendBack")}
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              {t("quality:documents.waitsForApproval")}
            </p>
          ))}
      </div>

      {editable && (
        <PageBodyDialog
          workspaceId={workspaceId}
          open={dialog === "page"}
          onOpenChange={toggle("page")}
          pending={update.isPending}
          onChoose={(pageId) =>
            update.mutate(
              { revisionId: revision.id, bodyPageId: pageId },
              { onSuccess: () => setDialog(null), onError: failed },
            )
          }
        />
      )}
      <ApproveDialog
        workspaceId={workspaceId}
        documentId={documentId}
        revision={revision}
        open={dialog === "approve"}
        onOpenChange={toggle("approve")}
        signing={signing}
      />
      <SendBackDialog
        workspaceId={workspaceId}
        documentId={documentId}
        revisionId={revision.id}
        open={dialog === "sendBack"}
        onOpenChange={toggle("sendBack")}
      />
      <ConfirmDelete
        name={t("quality:documents.revisionShort", {
          revision: revision.revision,
        })}
        description={t("quality:documents.deleteRevisionDescription")}
        open={dialog === "delete"}
        onOpenChange={toggle("delete")}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(revision.id, {
            onSuccess: () => setDialog(null),
            onError: failed,
          })
        }
      />
    </QualitySection>
  );
}

/** A revision in force or retired: who approved it, when, and its text. */
export function RevisionRow({
  workspaceId,
  documentId,
  revision,
}: {
  workspaceId: string;
  documentId: string;
  revision: DocumentRevision;
}) {
  const { t, i18n } = useTranslation();
  return (
    <li className="flex flex-col gap-1 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-[13px]">
          {t("quality:documents.revisionShort", {
            revision: revision.revision,
          })}
        </span>
        <RevisionStatusChip status={revision.status} />
        <BodyLink
          workspaceId={workspaceId}
          documentId={documentId}
          revision={revision}
        />
      </div>
      {revision.changeSummary && (
        <p className="whitespace-pre-wrap text-muted-foreground text-sm">
          {revision.changeSummary}
        </p>
      )}
      <MetaLine
        parts={[
          revision.approvedAt &&
            t("quality:documents.approvedBy", {
              name: revision.approvedBy?.name ?? t("quality:someone"),
              date: shortDate(revision.approvedAt, i18n.language),
            }),
          revision.effectiveFrom &&
            t("quality:documents.from", {
              date: shortDate(
                `${revision.effectiveFrom}T00:00:00`,
                i18n.language,
              ),
            }),
          revision.retiredAt &&
            t("quality:documents.retiredOn", {
              date: shortDate(revision.retiredAt, i18n.language),
            }),
        ]}
      />
    </li>
  );
}

function ApproveDialog({
  workspaceId,
  documentId,
  revision,
  open,
  onOpenChange,
  signing,
}: {
  workspaceId: string;
  documentId: string;
  revision: DocumentRevision;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  signing: SigningStep;
}) {
  const { t } = useTranslation();
  const dayId = useId();
  const approve = useApproveRevision(workspaceId, documentId);
  const [day, setDay] = useState(localDay());
  useEffect(() => {
    if (open) setDay(localDay());
  }, [open]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    onOpenChange(false);
    try {
      const done = await signing.run(["approved"], (signature) =>
        approve.mutateAsync({
          revisionId: revision.id,
          effectiveFrom: day || null,
          ...(signature ? { signature } : {}),
        }),
      );
      if (done) toast.success(t("quality:documents.approved"));
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(event) => void submit(event)} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("quality:documents.approveTitle", {
                revision: revision.revision,
              })}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            <p className="text-muted-foreground text-sm">
              {t("quality:documents.approveDescription")}
            </p>
            {revision.own && (
              <Alert variant="info">
                <AlertDescription>
                  {t("quality:documents.approveAlone")}
                </AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={dayId}>
                {t("quality:documents.fields.effectiveFrom")}
              </Label>
              <Input
                id={dayId}
                type="date"
                min={localDay()}
                value={day}
                onChange={(event) => setDay(event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={approve.isPending}>
              {t("quality:documents.approve")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SendBackDialog({
  workspaceId,
  documentId,
  revisionId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  documentId: string;
  revisionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const sendBack = useSendBackRevision(workspaceId, documentId);
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!note.trim()) return;
            sendBack.mutate(
              { revisionId, note: note.trim() },
              {
                onSuccess: () => {
                  setNote("");
                  onOpenChange(false);
                },
                onError: (caught) =>
                  toast.error(errorText(caught, t("quality:toast.saveError"))),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("quality:documents.sendBackTitle")}</DialogTitle>
          </DialogHeader>
          <DialogPanel className="space-y-1.5">
            <Label htmlFor={noteId}>
              {t("quality:documents.fields.sendBackNote")}
            </Label>
            <Textarea
              id={noteId}
              value={note}
              maxLength={2000}
              rows={3}
              onChange={(event) => setNote(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!note.trim()}
              loading={sendBack.isPending}
            >
              {t("quality:documents.sendBack")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
