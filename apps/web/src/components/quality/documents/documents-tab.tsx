import { useNavigate } from "@tanstack/react-router";
import { FileCheck2, Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import { PageActions } from "@/components/common/page-actions";
import {
  type BulkFieldOption,
  BulkUpdateDialog,
} from "@/components/list-toolkit/bulk-update-dialog";
import {
  ListToolkitMenus,
  SelectionBar,
  ToolkitRow,
  useListToolkit,
  useRowSelection,
} from "@/components/list-toolkit/list-toolkit";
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
import {
  documentKeys,
  useDocuments,
} from "@/hooks/queries/quality/use-documents";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleTabProps } from "@/lib/module-search";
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
const STATE_FILTERS = [
  "draft",
  "effective",
  "in_review",
  "review_due",
  "retired",
] as const;
type StateFilter = "all" | (typeof STATE_FILTERS)[number];
// "For me to read" in the address.
const TO_READ = "to-read";
// What a saved view keeps: the filters and search in the address.
const VIEW_KEYS = ["q", "status", "kind", "view"];

/** The address as the API's filters; made-up values are left out. */
export function documentQuery(search: ModuleTabProps["search"]) {
  const state = STATE_FILTERS.find((value) => value === search.status);
  const kind = DOCUMENT_KINDS.find((value) => value === search.kind);
  const query: DocumentListQuery = {
    ...(search.q ? { q: search.q } : {}),
    ...(state ? { state } : {}),
    ...(kind ? { kind } : {}),
    ...(search.view === TO_READ ? { toRead: "true" as const } : {}),
  };
  return query;
}

/**
 * Controlled documents: numbered procedures, instructions, forms and
 * specifications with revisions, approval, readers and links. "To read"
 * lists what the caller is asked to read and hasn't.
 */
export function DocumentsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useDocumentLabels();
  const {
    canCreateControlledDocuments,
    canUpdateControlledDocuments,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const mayCreate = !isCheckingPermissions && canCreateControlledDocuments();
  const canBulk = !isCheckingPermissions && canUpdateControlledDocuments();
  const [text, setText] = useState(search.q ?? "");
  const [creating, setCreating] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  // Back, Forward or an applied view change the address under the field.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timeout = setTimeout(() => onSearchChange({ q }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [text, search.q, onSearchChange]);

  const query = documentQuery(search);
  const state: StateFilter = query.state ?? "all";
  const kind: DocumentKind | "all" = query.kind ?? "all";
  const toRead = query.toRead ? "mine" : "all";
  const documents = useDocuments(workspaceId, query);
  const rows = documents.data?.documents ?? [];
  const filtered = Object.keys(query).length > 0;
  const toolkit = useListToolkit({
    workspaceId,
    list: "controlled-documents",
    keys: VIEW_KEYS,
    address: search,
    onApply: onSearchChange,
    columns: [
      { id: "kind", label: t("records:listTools.col.kind") },
      { id: "revision", label: t("records:listTools.col.revision") },
      { id: "readers", label: t("records:listTools.col.readers") },
      { id: "owner", label: t("records:listTools.col.owner") },
      { id: "updated", label: t("records:listTools.col.updated") },
    ],
  });
  const show = toolkit.visible;
  const selection = useRowSelection(
    rows.map((row) => row.id),
    JSON.stringify(query),
  );
  const bulkFields: BulkFieldOption[] = [
    {
      name: "ownerId",
      label: t("records:listTools.col.owner"),
      kind: "member",
      clearable: true,
    },
    {
      name: "kind",
      label: t("quality:documents.fields.kind"),
      kind: "choice",
      options: DOCUMENT_KINDS.map((value) => ({
        value,
        label: labels.kind[value],
      })),
    },
  ];
  const open = (documentId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/documents/$documentId",
      params: { workspaceId, documentId },
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("quality:documents.search")}
        />
        <FilterSelect<StateFilter>
          label={t("quality:documents.stateFilter")}
          value={state}
          onChange={(next) =>
            onSearchChange({ status: next === "all" ? "" : next })
          }
          options={[
            { value: "all", label: t("quality:documents.filter.allStates") },
            { value: "effective", label: labels.state.effective },
            { value: "in_review", label: labels.status.in_review },
            {
              value: "review_due",
              label: t("quality:documents.review.filter"),
            },
            { value: "draft", label: labels.state.draft },
            { value: "retired", label: labels.state.retired },
          ]}
        />
        <FilterSelect<DocumentKind | "all">
          label={t("quality:documents.kindFilter")}
          value={kind}
          onChange={(next) =>
            onSearchChange({ kind: next === "all" ? "" : next })
          }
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
          onChange={(next) =>
            onSearchChange({ view: next === "mine" ? TO_READ : "" })
          }
          options={[
            { value: "all", label: t("quality:documents.filter.everyone") },
            { value: "mine", label: t("quality:documents.filter.toRead") },
          ]}
        />
        <div className="ms-auto flex items-center gap-1.5">
          <ListToolkitMenus toolkit={toolkit} />
        </div>
      </ListToolbar>
      {mayCreate && (
        <PageActions>
          <Button
            size="xs"
            className="gap-1"
            aria-label={t("quality:documents.new")}
            data-tip="quality.documents.new"
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden className="size-3" />
            <TopBarLabel className="hidden sm:inline">
              {t("quality:documents.new")}
            </TopBarLabel>
          </Button>
        </PageActions>
      )}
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
          <>
            {canBulk && (
              <SelectionBar
                selection={selection}
                rowCount={rows.length}
                onBulk={() => setBulkOpen(true)}
              />
            )}
            <ul aria-label={t("quality:tabs.documents")}>
              {rows.map((row) => (
                <ToolkitRow
                  key={row.id}
                  selection={canBulk ? selection : null}
                  id={row.id}
                  label={t("records:listTools.selectRow", { name: row.number })}
                >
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
                            show("kind") ? labels.kind[row.kind] : null,
                            show("revision") && row.effective
                              ? t("quality:documents.revisionShort", {
                                  revision: row.effective.revision,
                                })
                              : null,
                            show("readers") && row.readers.assigned > 0
                              ? t("quality:documents.readCount", {
                                  read: row.readers.acknowledged,
                                  total: row.readers.assigned,
                                })
                              : null,
                            row.review.due ? (
                              <span
                                key="reviewDue"
                                className="font-medium text-warning-foreground"
                              >
                                {t("quality:documents.review.dueBadge")}
                              </span>
                            ) : null,
                            row.mustRead ? (
                              <span
                                key="toRead"
                                className="font-medium text-foreground"
                              >
                                {t("quality:documents.toRead")}
                              </span>
                            ) : null,
                            show("owner") ? row.owner?.name : null,
                            show("updated")
                              ? shortDate(row.updatedAt, i18n.language)
                              : null,
                          ]}
                        />
                      </>
                    }
                  />
                </ToolkitRow>
              ))}
            </ul>
          </>
        )}
      </div>
      {bulkOpen && (
        <BulkUpdateDialog
          workspaceId={workspaceId}
          list="controlled-documents"
          fields={bulkFields}
          rows={rows
            .filter((row) => selection.isChosen(row.id))
            .map((row) => ({
              id: row.id,
              label: `${row.number} · ${row.title}`,
            }))}
          invalidate={documentKeys.all(workspaceId)}
          onOpenChange={setBulkOpen}
          onDone={selection.clear}
        />
      )}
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
