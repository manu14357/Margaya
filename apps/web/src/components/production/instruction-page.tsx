import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  Copy,
  FileDown,
  FilePlus2,
  GitCompare,
  History,
  Link2,
  ListChecks,
  type LucideIcon,
  Paperclip,
  Pencil,
  Send,
  Trash2,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  LoadError,
  OptionSelect,
  PropertyPanel,
  PropertyRow,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { LinkedDocumentsSection } from "@/components/quality/documents/documents-in-force";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { RecordSignatures } from "@/components/signatures/record-signatures";
import { useInlineSignature } from "@/components/signatures/signature-fields";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { Instruction } from "@/fetchers/production/instructions";
import type { SignatureInput } from "@/fetchers/signature/signature";
import {
  useInstruction,
  useInstructionMutations,
} from "@/hooks/queries/production/use-instructions";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { InstructionFormDialog } from "./instruction-form-dialog";
import { InstructionSteps } from "./instruction-steps";
import { InstructionStatusBadge, useInstructionLabels } from "./instruction-ui";
import {
  InstructionRunList,
  InstructionUseLists,
} from "./instruction-use-lists";
import { InstructionVersions } from "./instruction-versions";
import { useWhen } from "./use-when";

type InstructionPageProps = {
  workspaceId: string;
  instructionId: string;
  search: ModuleSearch;
};

const TABS = ["steps", "use", "versions", "files", "history"] as const;
type Tab = (typeof TABS)[number];
const TAB_ICONS: Record<Tab, LucideIcon> = {
  steps: ListChecks,
  use: Link2,
  versions: GitCompare,
  files: Paperclip,
  history: History,
};

/** One work instruction: its steps, its versions and where it is used. */
export function InstructionPage(props: InstructionPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="production">
      <InstructionDetail {...props} />
    </AppGate>
  );
}

function InstructionDetail({
  workspaceId,
  instructionId,
  search,
}: InstructionPageProps) {
  const { t } = useTranslation();
  const instruction = useInstruction(workspaceId, instructionId);
  const back = (
    <TopBarBack
      label={t("production:instructions.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/production"
          params={{ workspaceId }}
          search={{ tab: "instructions" }}
        />
      }
    />
  );
  const status =
    instruction.error instanceof HttpError ? instruction.error.status : 0;
  if (instruction.data && status !== 404 && status !== 403) {
    return (
      <InstructionView
        // Another instruction never inherits an open dialog.
        key={instructionId}
        workspaceId={workspaceId}
        instruction={instruction.data}
        search={search}
        back={back}
      />
    );
  }
  return (
    <WorkspaceLayout title={t("production:title")} back={back}>
      {instruction.isPending ? (
        <RecordSkeleton />
      ) : status === 404 ? (
        <EmptyState
          title={t("production:instructions.missingTitle")}
          description={t("production:instructions.missingDescription")}
        />
      ) : status === 403 ? (
        <EmptyState
          title={t("production:instructions.noAccessTitle")}
          description={t("production:instructions.noAccessDescription")}
        />
      ) : (
        <LoadError onRetry={() => void instruction.refetch()} />
      )}
    </WorkspaceLayout>
  );
}

type OpenDialog = "edit" | "publish" | "archive" | "delete" | "discard";

function InstructionView({
  workspaceId,
  instruction,
  search,
  back,
}: {
  workspaceId: string;
  instruction: Instruction;
  search: ModuleSearch;
  back: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useInstructionLabels();
  const { canManageWorkInstructions } = useWorkspacePermission();
  const ref = { workspaceId, instructionId: instruction.id };
  const mutate = useInstructionMutations(ref);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const pdf = {
    workspaceId,
    recordType: "work_instruction",
    recordId: instruction.id,
  };
  const print = useRecordPdfDownload({ ...pdf, document: "instruction" });
  const printDraft = useRecordPdfDownload({ ...pdf, document: "draft" });

  const { published, draft, versions } = instruction;
  const archived = instruction.status === "archived";
  const canManage = canManageWorkInstructions();
  const canWrite = canManage && !archived;
  // Writers open the draft, everyone else what is in use: the API keeps the
  // steps of a draft to the people who write them.
  const standard = (canManage && draft) || published;
  const shown =
    versions.find(
      (version) =>
        version.id === search.status &&
        (canManage || version.status !== "draft"),
    ) ??
    versions.find((version) => version.id === standard?.id) ??
    null;
  const tab: Tab = TABS.find((known) => known === search.view) ?? "steps";

  const onError = (caught: unknown) =>
    toast.error(errorText(caught, t("production:instructions.actions.failed")));
  const go = (patch: ModuleSearch) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/production/instructions/$instructionId",
      params: ref,
      search: patchModuleSearch(search, patch),
      replace: true,
    });
  const openVersion = (versionId: string) =>
    go({ status: versionId, view: "" });

  const startVersion = (fromVersionId?: string) =>
    mutate.newVersion.mutate(fromVersionId, {
      onSuccess: (version) => {
        toast.success(
          t("production:instructions.actions.versionMade", {
            version: version.version,
          }),
        );
        openVersion(version.id);
      },
      onError,
    });

  const draftStepCount = draft?.stepCount ?? 0;
  const actions: RecordPageAction[] = [];
  if (canWrite) {
    actions.push({
      id: "edit",
      label: t("production:instructions.actions.edit"),
      icon: Pencil,
      onSelect: () => setDialog("edit"),
    });
  }
  if (published) {
    actions.push({
      id: "print",
      label: t("production:instructions.actions.print"),
      icon: FileDown,
      disabled: print.busy,
      onSelect: () => void print.download(),
    });
  }
  if (draft && canManage) {
    actions.push({
      id: "print-draft",
      label: t("production:instructions.actions.printDraft"),
      icon: FileDown,
      disabled: printDraft.busy,
      onSelect: () => void printDraft.download(),
    });
  }
  if (canManage) {
    actions.push({
      id: "duplicate",
      label: t("production:instructions.actions.duplicate"),
      icon: Copy,
      onSelect: () =>
        mutate.duplicate.mutate(undefined, {
          onSuccess: (copy) => {
            toast.success(
              t("production:instructions.actions.duplicated", {
                number: copy.number,
              }),
            );
            void navigate({
              to: "/dashboard/workspace/$workspaceId/production/instructions/$instructionId",
              params: { workspaceId, instructionId: copy.id },
            });
          },
          onError,
        }),
    });
    if (archived) {
      actions.push({
        id: "restore",
        label: t("production:instructions.actions.restore"),
        icon: ArchiveRestore,
        onSelect: () =>
          mutate.restore.mutate(undefined, {
            onSuccess: () =>
              toast.success(t("production:instructions.actions.restored")),
            onError,
          }),
      });
    } else if (published) {
      actions.push({
        id: "archive",
        label: t("production:instructions.actions.archive"),
        icon: Archive,
        onSelect: () => setDialog("archive"),
      });
    }
    if (draft && versions.length > 1 && !archived) {
      actions.push({
        id: "discard",
        label: t("production:instructions.actions.deleteDraft"),
        icon: Trash2,
        destructive: true,
        onSelect: () => setDialog("discard"),
      });
    }
    if (instruction.deletable) {
      actions.push({
        id: "delete",
        label: t("production:instructions.actions.delete"),
        icon: Trash2,
        destructive: true,
        onSelect: () => setDialog("delete"),
      });
    }
  }

  const when = (value: string) => formatDateTime(value, i18n.language);
  const describeAction = (action: string, changes: Record<string, unknown>) => {
    const version = { version: String(changes.version ?? "") };
    switch (action) {
      case "version_published":
        return t("production:instructions.historyActions.published", version);
      case "version_created":
        return t(
          "production:instructions.historyActions.versionCreated",
          version,
        );
      case "version_discarded":
        return t(
          "production:instructions.historyActions.versionDeleted",
          version,
        );
      case "archived":
        return t("production:instructions.historyActions.archived");
      case "restored":
        return t("production:instructions.historyActions.restored");
      default:
        return null;
    }
  };

  return (
    <>
      <RecordPageShell
        title={instruction.name}
        number={instruction.number}
        place={t("production:title")}
        back={back}
        status={<InstructionStatusBadge status={instruction.status} />}
        revision={
          versions.length > 1 && shown ? (
            <OptionSelect
              size="sm"
              className="w-auto min-w-40"
              label={t("production:instructions.chooseVersion")}
              value={shown.id}
              options={versions
                .filter((version) => canManage || version.status !== "draft")
                .map((version) => ({
                  value: version.id,
                  label: t("production:instructions.versionStatus", {
                    version: version.version,
                    status: labels.version[version.status],
                  }),
                }))}
              onChange={(next) => next && openVersion(next)}
            />
          ) : undefined
        }
        meta={
          instruction.description ? (
            <span className="max-w-prose whitespace-pre-line text-sm">
              {instruction.description}
            </span>
          ) : undefined
        }
        primaryAction={
          !canWrite ? undefined : draft ? (
            <RecordPrimaryAction
              icon={Send}
              label={t("production:instructions.actions.publish")}
              disabled={draftStepCount === 0}
              onClick={() => setDialog("publish")}
            />
          ) : (
            <RecordPrimaryAction
              icon={FilePlus2}
              label={t("production:instructions.actions.newVersion")}
              loading={mutate.newVersion.isPending}
              onClick={() => startVersion()}
            />
          )
        }
        moreActions={actions}
        tabs={TABS.map((value) => ({
          value,
          label: {
            steps: t("production:instructions.tabs.steps"),
            use: t("production:instructions.tabs.use"),
            versions: t("production:instructions.tabs.versions"),
            files: t("production:instructions.tabs.files"),
            history: t("production:instructions.tabs.history"),
          }[value],
          icon: TAB_ICONS[value],
        }))}
        tab={tab}
        onTabChange={(view) => go({ view: view === "steps" ? "" : view })}
        properties={
          <PropertyPanel title={t("production:instructions.properties.title")}>
            <PropertyRow label={t("production:instructions.properties.item")}>
              {instruction.item ? (
                <Link
                  to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                  params={{ workspaceId, itemId: instruction.item.id }}
                  className="min-w-0 truncate underline-offset-2 hover:underline"
                >
                  {instruction.item.number} · {instruction.item.name}
                </Link>
              ) : (
                <span className="text-muted-foreground">
                  {t("production:instructions.properties.none")}
                </span>
              )}
            </PropertyRow>
            <PropertyRow label={t("production:instructions.properties.inUse")}>
              {published ? (
                t("production:instructions.versionShort", {
                  version: published.version,
                })
              ) : (
                <span className="text-muted-foreground">
                  {t("production:instructions.properties.none")}
                </span>
              )}
            </PropertyRow>
            {draft && canManage && (
              <PropertyRow
                label={t("production:instructions.properties.draft")}
              >
                {t("production:instructions.versionShort", {
                  version: draft.version,
                })}
              </PropertyRow>
            )}
            {instruction.createdBy && (
              <PropertyRow
                label={t("production:instructions.properties.createdBy")}
              >
                {instruction.createdBy}
              </PropertyRow>
            )}
            <PropertyRow
              label={t("production:instructions.properties.created")}
            >
              {when(instruction.createdAt)}
            </PropertyRow>
            <PropertyRow
              label={t("production:instructions.properties.updated")}
            >
              {when(instruction.updatedAt)}
            </PropertyRow>
          </PropertyPanel>
        }
      >
        {tab === "steps" && (
          <div className="flex flex-col gap-3">
            {shown ? (
              <>
                <VersionNotice
                  status={shown.status}
                  published={published?.version ?? null}
                  archived={archived}
                  canManage={canManage}
                />
                <InstructionSteps
                  key={shown.id}
                  workspaceId={workspaceId}
                  instructionId={instruction.id}
                  versionId={shown.id}
                  item={instruction.item}
                  editable={canWrite && shown.status === "draft"}
                />
              </>
            ) : (
              <p className="rounded-md bg-muted/60 px-3 py-2 text-muted-foreground text-sm">
                {archived
                  ? t("production:instructions.steps.archivedNotice")
                  : t("production:instructions.steps.noneInUse")}
              </p>
            )}
            <LinkedDocumentsSection
              workspaceId={workspaceId}
              query={{ workInstructionId: instruction.id }}
            />
          </div>
        )}
        {tab === "use" && (
          <div className="flex flex-col gap-6">
            <InstructionUseLists {...ref} />
            <InstructionRunList {...ref} />
          </div>
        )}
        {tab === "versions" && (
          <RecordSignatures
            workspaceId={workspaceId}
            recordType="work_instruction"
            recordId={instruction.id}
            className="mb-4"
          />
        )}
        {tab === "versions" && (
          <InstructionVersions
            workspaceId={workspaceId}
            instruction={instruction}
            canManage={canManage}
            onOpen={openVersion}
            onStartFrom={
              canWrite && !draft ? (versionId) => startVersion(versionId) : null
            }
          />
        )}
        {tab === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType="work_instruction"
            recordId={instruction.id}
            canEdit={canWrite}
          />
        )}
        {tab === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType="work_instruction"
            recordId={instruction.id}
            describeAction={describeAction}
          />
        )}
      </RecordPageShell>

      <InstructionFormDialog
        workspaceId={workspaceId}
        instruction={instruction}
        open={dialog === "edit"}
        onOpenChange={(open) => setDialog(open ? "edit" : null)}
        pending={mutate.update.isPending}
        onSubmit={(input) => mutate.update.mutateAsync(input)}
      />
      {draft && (
        <PublishDialog
          workspaceId={workspaceId}
          version={draft.version}
          open={dialog === "publish"}
          onOpenChange={(open) => setDialog(open ? "publish" : null)}
          pending={mutate.publish.isPending}
          onPublish={(note, signature, signatureError) =>
            mutate.publish.mutate(
              { versionId: draft.id, note, signature },
              {
                onSuccess: () => {
                  setDialog(null);
                  go({ status: "" });
                  toast.success(
                    t("production:instructions.actions.published", {
                      version: draft.version,
                    }),
                  );
                },
                onError: (caught) => {
                  if (!signatureError(caught)) onError(caught);
                },
              },
            )
          }
        />
      )}
      <AlertDialog
        open={dialog === "archive"}
        onOpenChange={(open) => setDialog(open ? "archive" : null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("production:instructions.archiveDialog.title", {
                name: instruction.name,
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("production:instructions.archiveDialog.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("production:instructions.form.cancel")}
            </AlertDialogClose>
            <Button
              loading={mutate.archive.isPending}
              onClick={() =>
                mutate.archive.mutate(undefined, {
                  onSuccess: () => {
                    setDialog(null);
                    toast.success(
                      t("production:instructions.actions.archived"),
                    );
                  },
                  onError,
                })
              }
            >
              {t("production:instructions.archiveDialog.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={dialog === "discard"}
        onOpenChange={(open) => setDialog(open ? "discard" : null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("production:instructions.deleteDraftTitle", {
                version: draft?.version ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("production:instructions.deleteDraftDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("production:instructions.form.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={mutate.discardDraft.isPending}
              onClick={() =>
                draft &&
                mutate.discardDraft.mutate(draft.id, {
                  onSuccess: () => {
                    setDialog(null);
                    go({ status: "" });
                  },
                  onError,
                })
              }
            >
              {t("production:instructions.deleteDraftConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ConfirmDelete
        name={instruction.name}
        description={t("production:instructions.deleteDescription")}
        open={dialog === "delete"}
        onOpenChange={(open) => setDialog(open ? "delete" : null)}
        pending={mutate.remove.isPending}
        onConfirm={() =>
          mutate.remove.mutate(undefined, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/production",
                params: { workspaceId },
                search: { tab: "instructions" },
              }),
            onError,
          })
        }
      />
    </>
  );
}

/** Says when the steps shown are not the ones people follow. */
function VersionNotice({
  status,
  published,
  archived,
  canManage,
}: {
  status: "draft" | "published" | "archived";
  published: number | null;
  /** The whole instruction, whatever version is shown. */
  archived: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const text = archived
    ? t("production:instructions.steps.archivedNotice")
    : status === "draft" && canManage
      ? published === null
        ? t("production:instructions.steps.notPublishedYet")
        : t("production:instructions.steps.notPublished", {
            version: published,
          })
      : status === "archived" && published !== null
        ? t("production:instructions.steps.oldVersion", { version: published })
        : null;
  return text ? (
    <p className="rounded-md bg-muted/60 px-3 py-2 text-muted-foreground text-sm">
      {text}
    </p>
  ) : null;
}

export function PublishDialog({
  workspaceId,
  version,
  open,
  onOpenChange,
  pending,
  onPublish,
}: {
  workspaceId: string;
  version: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onPublish: (
    note: string | null,
    signature: SignatureInput | undefined,
    /** Shows a signature refusal in the dialog; false: another error. */
    signatureError: (error: unknown) => boolean,
  ) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [note, setNote] = useState("");
  const signing = useInlineSignature(workspaceId, "work_instruction", [
    "approved",
    "released",
  ]);
  // Closed in any way, it keeps neither the password nor the note.
  useWhen(!open, () => {
    setNote("");
    signing.reset();
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            onPublish(
              note.trim() || null,
              signing.signature,
              signing.showError,
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("production:instructions.publishDialog.title", { version })}
            </DialogTitle>
            <DialogDescription>
              {t("production:instructions.publishDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-1.5">
            <Label htmlFor={id}>
              {t("production:instructions.publishDialog.note")}
            </Label>
            <Textarea
              id={id}
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              {t("production:instructions.publishDialog.noteHint")}
            </p>
            {signing.fields && <div className="pt-3">{signing.fields}</div>}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("production:instructions.form.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!signing.ready}>
              {t("production:instructions.publishDialog.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
