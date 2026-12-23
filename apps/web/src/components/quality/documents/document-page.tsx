import { useNavigate } from "@tanstack/react-router";
import {
  BookOpenCheck,
  CalendarCheck,
  Copy,
  Ellipsis,
  FileInput,
  FilePlus2,
  Plus,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import {
  MemberChecklist,
  MemberPicker,
} from "@/components/people/person-picker";
import { RecordFiles } from "@/components/record-page";
import { RecordSignatures } from "@/components/signatures/record-signatures";
import { useSignatureStep } from "@/components/signatures/use-signature-step";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  DocumentDetail,
  DocumentKind,
  RevisionStatus,
} from "@/fetchers/quality/documents";
import {
  useAcknowledgeDocument,
  useDeleteDocument,
  useRetireDocument,
  useSetDocumentReaders,
  useStartRevision,
  useUnlinkDocument,
  useUpdateDocument,
  useUpdateRevision,
} from "@/hooks/mutations/quality/use-documents-mutations";
import { useDocument } from "@/hooks/queries/quality/use-documents";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { errorText, shortDate } from "../quality-states";
import {
  MetaLine,
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "../quality-ui";
import {
  EditableTitle,
  QualityBack,
  QualityRecordBody,
  QualityRecordFrame,
  QualityRecordHeader,
} from "../record-frame";
import { CopyDocumentDialog } from "./copy-document-dialog";
import { DocumentLinkForm, DocumentLinkTarget } from "./document-links";
import {
  ReviewDialog,
  ReviewDueAlert,
  ReviewProperties,
} from "./document-review";
import { PendingRevision, RevisionRow } from "./document-revisions";
import {
  DOCUMENT_KINDS,
  DocumentStateChip,
  useDocumentLabels,
} from "./document-ui";

const RECORD = "controlled_document";

const isPending = (status: RevisionStatus) =>
  status === "draft" || status === "in_review" || status === "approved";

/** A controlled document: its revisions, readers, links and files. */
export default function DocumentPage({
  workspaceId,
  documentId,
}: {
  workspaceId: string;
  documentId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <DocumentContent workspaceId={workspaceId} documentId={documentId} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Quality is off. */
function DocumentContent(props: { workspaceId: string; documentId: string }) {
  const { t } = useTranslation();
  const query = useDocument(props.workspaceId, props.documentId);
  const back = (
    <QualityBack
      workspaceId={props.workspaceId}
      tab="documents"
      label={t("quality:tabs.documents")}
    />
  );
  return (
    <QualityRecordFrame query={query} back={back}>
      {(document) => (
        <DocumentView
          workspaceId={props.workspaceId}
          document={document}
          back={back}
        />
      )}
    </QualityRecordFrame>
  );
}

function DocumentView({
  workspaceId,
  document,
  back,
}: {
  workspaceId: string;
  document: DocumentDetail;
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useDocumentLabels();
  const can = useWorkspacePermission();
  const known = !can.isCheckingPermissions;
  const canEdit = known && can.canUpdateControlledDocuments();
  const canApprove = known && can.canApproveControlledDocuments();
  const canDelete = known && can.canDeleteControlledDocuments();
  const canCopy = known && can.canCreateControlledDocuments();

  const update = useUpdateDocument(workspaceId, document.id);
  const start = useStartRevision(workspaceId, document.id);
  const retire = useRetireDocument(workspaceId, document.id);
  const remove = useDeleteDocument(workspaceId, document.id);
  const acknowledge = useAcknowledgeDocument(workspaceId, document.id);
  const updateRevision = useUpdateRevision(workspaceId, document.id);
  const signing = useSignatureStep(workspaceId, "controlled_document");
  const [deleting, setDeleting] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [copying, setCopying] = useState(false);

  const pending = document.revisions.find((row) => isPending(row.status));
  const past = document.revisions.filter((row) => row !== pending);
  const draft = pending?.status === "draft" ? pending : null;
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));

  const confirmRetire = async () => {
    setRetiring(false);
    try {
      const done = await signing.run(["approved"], (signature) =>
        retire.mutateAsync(signature ? { signature } : {}),
      );
      if (done) toast.success(t("quality:documents.retired"));
    } catch (caught) {
      failed(caught);
    }
  };
  // A draft's text may be one of the document's own files.
  const pickFileAsBody = (fileId: string) => {
    if (!draft) return;
    updateRevision.mutate(
      { revisionId: draft.id, bodyFileId: fileId },
      {
        onSuccess: () => toast.success(t("quality:documents.body.fileSet")),
        onError: failed,
      },
    );
  };

  const mayRetire = canApprove && document.state === "effective" && !pending;
  const mayReview = canApprove && document.state === "effective";
  const mayDelete = canDelete && document.mayDelete;
  const headerActions = (
    <>
      {canEdit && !pending && (
        <Button
          size="xs"
          className="gap-1"
          data-tip="page.primary"
          aria-label={t("quality:documents.newRevision")}
          loading={start.isPending}
          onClick={() => start.mutate(undefined, { onError: failed })}
        >
          <FilePlus2 aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:documents.newRevision")}
          </TopBarLabel>
        </Button>
      )}
      {(mayRetire || mayDelete || mayReview || canCopy) && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("common:actions.moreActions")}
                title={t("common:actions.moreActions")}
              />
            }
          >
            <Ellipsis aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {canCopy && (
              <DropdownMenuItem onClick={() => setCopying(true)}>
                <Copy aria-hidden />
                {t("quality:documents.copy.action")}
              </DropdownMenuItem>
            )}
            {mayReview && (
              <DropdownMenuItem onClick={() => setReviewing(true)}>
                <CalendarCheck aria-hidden />
                {t("quality:documents.review.action")}
              </DropdownMenuItem>
            )}
            {mayRetire && (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setRetiring(true)}
              >
                <Undo2 aria-hidden />
                {t("quality:documents.retire")}
              </DropdownMenuItem>
            )}
            {mayDelete && (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(true)}
              >
                <Trash2 aria-hidden />
                {t("quality:documents.delete")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );

  return (
    <>
      <PageTitle title={`${document.number} · ${document.title}`} />
      <WorkspaceLayout
        title={document.number}
        back={back}
        headerActions={headerActions}
      >
        <QualityRecordBody
          header={
            <QualityRecordHeader
              number={document.number}
              chips={
                <>
                  <DocumentStateChip state={document.state} />
                  <span className="text-muted-foreground text-xs">
                    {labels.kind[document.kind]}
                  </span>
                </>
              }
              title={
                <EditableTitle
                  value={document.title}
                  canEdit={canEdit}
                  label={t("quality:documents.fields.title")}
                  onSave={(title) =>
                    update.mutate({ title }, { onError: failed })
                  }
                />
              }
            />
          }
          properties={
            <DocumentProperties
              workspaceId={workspaceId}
              document={document}
              canEdit={canEdit}
              onChange={(patch) => update.mutate(patch, { onError: failed })}
            />
          }
        >
          {document.mustRead && document.effective && (
            <Alert variant="info">
              <BookOpenCheck aria-hidden />
              <AlertTitle>{t("quality:documents.mustReadTitle")}</AlertTitle>
              <AlertDescription>
                <p>
                  {t("quality:documents.mustReadDescription", {
                    revision: document.effective.revision,
                  })}
                </p>
                <Button
                  size="sm"
                  className="mt-1 self-start"
                  loading={acknowledge.isPending}
                  onClick={() =>
                    document.effective &&
                    acknowledge.mutate(document.effective.revisionId, {
                      onSuccess: () =>
                        toast.success(t("quality:documents.readSaved")),
                      onError: failed,
                    })
                  }
                >
                  {t("quality:documents.markRead")}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {mayReview && (
            <ReviewDueAlert
              document={document}
              onReview={() => setReviewing(true)}
            />
          )}

          {pending && (
            <PendingRevision
              key={pending.id}
              workspaceId={workspaceId}
              documentId={document.id}
              revision={pending}
              canEdit={canEdit}
              canApprove={canApprove}
              only={document.revisions.length === 1}
              signing={signing}
            />
          )}

          {past.length > 0 && (
            <QualitySection
              id="document-revisions"
              title={t("quality:documents.revisions")}
            >
              <SectionList>
                {past.map((revision) => (
                  <RevisionRow
                    key={revision.id}
                    workspaceId={workspaceId}
                    documentId={document.id}
                    revision={revision}
                  />
                ))}
              </SectionList>
            </QualitySection>
          )}

          <ReadersSection
            workspaceId={workspaceId}
            document={document}
            canEdit={canEdit}
          />
          <LinksSection
            workspaceId={workspaceId}
            document={document}
            canEdit={canEdit}
          />

          <RecordFiles
            workspaceId={workspaceId}
            recordType={RECORD}
            recordId={document.id}
            canEdit={canEdit}
            compact
            extraOf={(file) =>
              draft && canEdit && draft.body?.id !== file.id
                ? {
                    action: {
                      label: t("quality:documents.body.useFile"),
                      icon: FileInput,
                      onSelect: () => pickFileAsBody(file.id),
                    },
                  }
                : null
            }
          />

          <RecordSignatures
            workspaceId={workspaceId}
            recordType={RECORD}
            recordId={document.id}
          />
          <DocumentHistory workspaceId={workspaceId} documentId={document.id} />
        </QualityRecordBody>
      </WorkspaceLayout>

      {signing.dialog}
      {canCopy && (
        <CopyDocumentDialog
          workspaceId={workspaceId}
          document={document}
          canCreatePages={can.canCreatePages()}
          open={copying}
          onOpenChange={setCopying}
        />
      )}
      {mayReview && (
        <ReviewDialog
          workspaceId={workspaceId}
          document={document}
          open={reviewing}
          onOpenChange={setReviewing}
        />
      )}
      <ConfirmDelete
        name={document.number}
        title={t("quality:documents.retireTitle", { number: document.number })}
        action={t("quality:documents.retire")}
        description={t("quality:documents.retireDescription")}
        open={retiring}
        onOpenChange={setRetiring}
        onConfirm={() => void confirmRetire()}
      />
      <ConfirmDelete
        name={document.number}
        description={t("quality:documents.deleteDescription")}
        open={deleting}
        onOpenChange={setDeleting}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality",
                params: { workspaceId },
                search: { tab: "documents" },
              }),
            onError: failed,
          })
        }
      />
    </>
  );
}

function DocumentProperties({
  workspaceId,
  document,
  canEdit,
  onChange,
}: {
  workspaceId: string;
  document: DocumentDetail;
  canEdit: boolean;
  onChange: (patch: {
    kind?: DocumentKind;
    ownerId?: string | null;
    reviewIntervalMonths?: number | null;
  }) => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useDocumentLabels();
  const ids = { kind: useId(), owner: useId() };
  return (
    <PropertyPanel title={t("quality:record.details")}>
      <PropertyRow
        label={t("quality:documents.fields.kind")}
        htmlFor={ids.kind}
      >
        {canEdit ? (
          <Select
            value={document.kind}
            onValueChange={(next) =>
              next && onChange({ kind: next as DocumentKind })
            }
          >
            <SelectTrigger
              id={ids.kind}
              size="sm"
              className="h-8 w-full min-w-0 text-sm sm:h-7"
            >
              <SelectValue>{labels.kind[document.kind]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {DOCUMENT_KINDS.map((value) => (
                <SelectItem key={value} value={value}>
                  {labels.kind[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-[13px]">{labels.kind[document.kind]}</span>
        )}
      </PropertyRow>
      <PropertyRow label={t("quality:record.owner")} htmlFor={ids.owner}>
        {canEdit ? (
          <MemberPicker
            id={ids.owner}
            size="sm"
            className="w-full"
            workspaceId={workspaceId}
            value={document.owner?.id ?? null}
            noneLabel={t("quality:record.noOwner")}
            onChange={(ownerId) => onChange({ ownerId })}
          />
        ) : (
          <span className="text-[13px]">
            {document.owner?.name ?? t("quality:record.noOwner")}
          </span>
        )}
      </PropertyRow>
      <PropertyRow label={t("quality:documents.inForce")}>
        <span className="text-[13px]">
          {document.effective
            ? t("quality:documents.revisionShort", {
                revision: document.effective.revision,
              })
            : "–"}
        </span>
      </PropertyRow>
      {document.effective?.effectiveFrom && (
        <PropertyRow label={t("quality:documents.inForceSince")}>
          <span className="text-[13px]">
            {shortDate(
              `${document.effective.effectiveFrom}T00:00:00`,
              i18n.language,
            )}
          </span>
        </PropertyRow>
      )}
      <ReviewProperties
        document={document}
        canEdit={canEdit}
        onInterval={(reviewIntervalMonths) =>
          onChange({ reviewIntervalMonths })
        }
      />
    </PropertyPanel>
  );
}

/** Who is asked to read the revision in force, and who has. */
function ReadersSection({
  workspaceId,
  document,
  canEdit,
}: {
  workspaceId: string;
  document: DocumentDetail;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  return (
    <QualitySection
      id="document-readers"
      title={t("quality:documents.readers")}
      badge={
        document.assignees.length > 0 ? (
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("quality:documents.readCount", {
              read: document.readers.acknowledged,
              total: document.readers.assigned,
            })}
          </span>
        ) : undefined
      }
      actions={
        canEdit ? (
          <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
            {t("quality:documents.chooseReaders")}
          </Button>
        ) : undefined
      }
    >
      {document.assignees.length + document.formerReaders.length === 0 ? (
        <SectionEmpty>{t("quality:documents.noReaders")}</SectionEmpty>
      ) : (
        <SectionList>
          {document.assignees.map((person) => (
            <li
              key={person.id}
              className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-1.5"
            >
              <span className="min-w-0 truncate text-sm">{person.name}</span>
              <span className="text-muted-foreground text-xs">
                {person.acknowledgedAt
                  ? t("quality:documents.readOn", {
                      date: shortDate(person.acknowledgedAt, i18n.language),
                    })
                  : t("quality:documents.notRead")}
              </span>
            </li>
          ))}
          {document.formerReaders.map((person) => (
            <li
              key={`${person.name}|${person.acknowledgedAt}`}
              className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-1.5"
            >
              <span className="min-w-0 truncate text-sm">
                {person.name || t("quality:someone")}
              </span>
              <MetaLine
                parts={[
                  t("quality:documents.formerReader"),
                  t("quality:documents.readOn", {
                    date: shortDate(person.acknowledgedAt, i18n.language),
                  }),
                ]}
              />
            </li>
          ))}
        </SectionList>
      )}
      {canEdit && (
        <ReadersDialog
          workspaceId={workspaceId}
          document={document}
          open={editing}
          onOpenChange={setEditing}
        />
      )}
    </QualitySection>
  );
}

function ReadersDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  document: DocumentDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const save = useSetDocumentReaders(workspaceId, document.id);
  const [ids, setIds] = useState<string[]>([]);
  const read = new Set(
    document.assignees
      .filter((person) => person.acknowledgedAt)
      .map((person) => person.id),
  );
  // Starts from the saved readers each time it opens.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setIds(document.assignees.map((person) => person.id));
    }
    wasOpen.current = open;
  }, [open, document.assignees]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("quality:documents.chooseReaders")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <MemberChecklist
            workspaceId={workspaceId}
            value={ids}
            onChange={setIds}
            label={t("quality:documents.readersLabel")}
            mark={(id) =>
              read.has(id) ? t("quality:documents.readMark") : null
            }
          />
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() =>
              save.mutate(ids, {
                onSuccess: () => onOpenChange(false),
                onError: (caught) =>
                  toast.error(errorText(caught, t("quality:toast.saveError"))),
              })
            }
          >
            {t("quality:record.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What the document is for: items, operations and work instructions. */
function LinksSection({
  workspaceId,
  document,
  canEdit,
}: {
  workspaceId: string;
  document: DocumentDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const unlink = useUnlinkDocument(workspaceId, document.id);
  const [linking, setLinking] = useState(false);
  const types = {
    item: t("quality:documents.linkTypes.item"),
    operation: t("quality:documents.linkTypes.operation"),
    work_instruction: t("quality:documents.linkTypes.workInstruction"),
  };
  return (
    <QualitySection
      id="document-links"
      title={t("quality:documents.links")}
      actions={
        canEdit && !linking ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setLinking(true)}
          >
            <Plus aria-hidden className="size-3" />
            {t("quality:documents.addLink")}
          </Button>
        ) : undefined
      }
    >
      {document.links.length === 0
        ? !linking && (
            <SectionEmpty>{t("quality:documents.noLinks")}</SectionEmpty>
          )
        : document.links.length > 0 && (
            <SectionList>
              {document.links.map((link) => (
                <li
                  key={link.id}
                  className="flex min-h-10 items-center gap-2 px-3 py-1.5"
                >
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {types[link.targetType]}
                  </span>
                  <DocumentLinkTarget workspaceId={workspaceId} link={link} />
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="ms-auto shrink-0"
                      aria-label={t("quality:documents.removeLink", {
                        name: link.label ?? t("quality:links.hidden"),
                      })}
                      disabled={unlink.isPending}
                      onClick={() =>
                        unlink.mutate(link.id, {
                          onError: (caught) =>
                            toast.error(
                              errorText(caught, t("quality:toast.saveError")),
                            ),
                        })
                      }
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </li>
              ))}
            </SectionList>
          )}
      {linking && (
        <DocumentLinkForm
          workspaceId={workspaceId}
          documentId={document.id}
          onDone={() => setLinking(false)}
        />
      )}
    </QualitySection>
  );
}

function DocumentHistory({
  workspaceId,
  documentId,
}: {
  workspaceId: string;
  documentId: string;
}) {
  const { t } = useTranslation();
  const labels = useDocumentLabels();
  const actions: Record<string, string> = {
    revision_started: t("quality:documents.history.revisionStarted"),
    revision_updated: t("records:history.actions.updated"),
    revision_submitted: t("quality:documents.history.revisionSubmitted"),
    revision_sent_back: t("quality:documents.history.revisionSentBack"),
    revision_approved: t("quality:documents.history.revisionApproved"),
    revision_effective: t("quality:documents.history.revisionEffective"),
    revision_deleted: t("quality:documents.history.revisionDeleted"),
    retired: t("quality:documents.history.retired"),
    periodic_review: t("quality:documents.history.periodicReview"),
    readers_changed: t("quality:documents.history.readersChanged"),
    link_added: t("quality:history.linkAdded"),
    link_removed: t("quality:history.linkRemoved"),
  };
  const fields: Record<string, string> = {
    kind: t("quality:documents.fields.kind"),
    owner: t("quality:record.owner"),
    ownerId: t("quality:record.owner"),
    title: t("quality:documents.fields.title"),
    reviewIntervalMonths: t("quality:documents.review.interval"),
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={RECORD}
      recordId={documentId}
      describeAction={(action, changes) =>
        action === "copied"
          ? t("quality:documents.history.copied", {
              number: String(changes.fromNumber ?? ""),
            })
          : (actions[action] ?? null)
      }
      describeField={(field) => fields[field] ?? null}
      describeValue={(field, value) => {
        if (field === "kind") return labels.kind[value as DocumentKind] ?? null;
        if (field === "reviewIntervalMonths") {
          return t("quality:documents.review.every", { count: Number(value) });
        }
        return null;
      }}
    />
  );
}
