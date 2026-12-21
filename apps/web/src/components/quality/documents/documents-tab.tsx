import { useNavigate } from "@tanstack/react-router";
import { FileCheck2, Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  DocumentKind,
  DocumentListQuery,
} from "@/fetchers/quality/documents";
import { useCreateDocument } from "@/hooks/mutations/quality/use-documents-mutations";
import { useDocuments } from "@/hooks/queries/quality/use-documents";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import {
  FilterSelect,
  ListRow,
  ListToolbar,
  ToolbarSearch,
} from "../quality-list";
import {
  errorText,
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality-states";
import { MetaLine } from "../quality-ui";
import {
  DOCUMENT_KINDS,
  DocumentStateChip,
  RevisionStatusChip,
  useDocumentLabels,
} from "./document-ui";

const SEARCH_DEBOUNCE_MS = 250;
type StateFilter = "all" | "draft" | "effective" | "in_review" | "retired";

/**
 * Controlled documents: numbered procedures, instructions, forms and
 * specifications with revisions, approval, readers and links. "To read"
 * lists what the caller is asked to read and hasn't.
 */
export function DocumentsTab({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useDocumentLabels();
  const { canCreateControlledDocuments, isCheckingPermissions } =
    useWorkspacePermission();
  const mayCreate = !isCheckingPermissions && canCreateControlledDocuments();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [state, setState] = useState<StateFilter>("all");
  const [kind, setKind] = useState<DocumentKind | "all">("all");
  const [toRead, setToRead] = useState<"all" | "mine">("all");
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const timeout = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);

  const query: DocumentListQuery = {
    ...(q ? { q } : {}),
    ...(state !== "all" ? { state } : {}),
    ...(kind !== "all" ? { kind } : {}),
    ...(toRead === "mine" ? { toRead: "true" as const } : {}),
  };
  const documents = useDocuments(workspaceId, query);
  const rows = documents.data?.documents ?? [];
  const filtered = Boolean(
    q || state !== "all" || kind !== "all" || toRead !== "all",
  );
  const open = (documentId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/documents/$documentId",
      params: { workspaceId, documentId },
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("quality:documents.search")}
        />
        <FilterSelect<StateFilter>
          label={t("quality:documents.stateFilter")}
          value={state}
          onChange={setState}
          options={[
            { value: "all", label: t("quality:documents.filter.allStates") },
            { value: "effective", label: labels.state.effective },
            { value: "in_review", label: labels.status.in_review },
            { value: "draft", label: labels.state.draft },
            { value: "retired", label: labels.state.retired },
          ]}
        />
        <FilterSelect<DocumentKind | "all">
          label={t("quality:documents.kindFilter")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: t("quality:documents.filter.allKinds") },
            ...DOCUMENT_KINDS.map((value) => ({
              value,
              label: labels.kind[value],
            })),
          ]}
        />
        <FilterSelect<"all" | "mine">
          label={t("quality:documents.readFilter")}
          value={toRead}
          onChange={setToRead}
          options={[
            { value: "all", label: t("quality:documents.filter.everyone") },
            { value: "mine", label: t("quality:documents.filter.toRead") },
          ]}
        />
        {mayCreate && (
          <Button
            size="xs"
            className="ms-auto gap-1"
            data-tip="quality.documents.new"
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden className="size-3" />
            {t("quality:documents.new")}
          </Button>
        )}
      </ListToolbar>
      <div>
        {documents.isPending ? (
          <QualityRowsSkeleton />
        ) : documents.isError ? (
          documents.error instanceof HttpError &&
          documents.error.status === 403 ? (
            <QualityEmpty
              icon={<FileCheck2 aria-hidden />}
              title={t("quality:noAccess.title")}
              description={t("quality:noAccess.description")}
            />
          ) : (
            <QualityLoadError onRetry={() => void documents.refetch()} />
          )
        ) : rows.length === 0 ? (
          <QualityEmpty
            icon={<FileCheck2 aria-hidden />}
            title={
              filtered
                ? t("quality:documents.emptyFilteredTitle")
                : t("quality:documents.emptyTitle")
            }
            description={
              filtered
                ? t("quality:documents.emptyFilteredDescription")
                : t("quality:documents.emptyDescription")
            }
            action={
              !filtered && mayCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("quality:documents.new")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul aria-label={t("quality:tabs.documents")}>
            {rows.map((row) => (
              <li key={row.id}>
                <ListRow
                  onClick={() => open(row.id)}
                  number={row.number}
                  muted={row.state === "retired"}
                  title={row.title}
                  meta={
                    <>
                      <DocumentStateChip state={row.state} />
                      {row.pending && (
                        <RevisionStatusChip status={row.pending.status} />
                      )}
                      <MetaLine
                        parts={[
                          labels.kind[row.kind],
                          row.effective
                            ? t("quality:documents.revisionShort", {
                                revision: row.effective.revision,
                              })
                            : null,
                          row.readers.assigned > 0
                            ? t("quality:documents.readCount", {
                                read: row.readers.acknowledged,
                                total: row.readers.assigned,
                              })
                            : null,
                          row.mustRead ? (
                            <span
                              key="toRead"
                              className="font-medium text-foreground"
                            >
                              {t("quality:documents.toRead")}
                            </span>
                          ) : null,
                          row.owner?.name,
                          shortDate(row.updatedAt, i18n.language),
                        ]}
                      />
                    </>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {mayCreate && (
        <NewDocumentDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
          onCreated={open}
        />
      )}
    </div>
  );
}

function NewDocumentDialog({
  workspaceId,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (documentId: string) => void;
}) {
  const { t } = useTranslation();
  const labels = useDocumentLabels();
  const titleId = useId();
  const kindId = useId();
  const create = useCreateDocument(workspaceId);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<DocumentKind>("procedure");
  useEffect(() => {
    if (open) {
      setTitle("");
      setKind("procedure");
    }
  }, [open]);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    create.mutate(
      { title: title.trim(), kind },
      {
        onSuccess: (created) => {
          onOpenChange(false);
          onCreated(created.id);
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("quality:toast.saveError"))),
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:documents.newTitle")}</DialogTitle>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            <p className="text-muted-foreground text-sm">
              {t("quality:documents.newDescription")}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor={titleId}>
                {t("quality:documents.fields.title")}
              </Label>
              <Input
                id={titleId}
                value={title}
                maxLength={200}
                autoFocus
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={kindId}>
                {t("quality:documents.fields.kind")}
              </Label>
              <Select
                value={kind}
                onValueChange={(next) => next && setKind(next as DocumentKind)}
              >
                <SelectTrigger id={kindId}>
                  <SelectValue>{labels.kind[kind]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DOCUMENT_KINDS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {labels.kind[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("quality:documents.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!title.trim()}
              loading={create.isPending}
            >
              {t("quality:documents.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
