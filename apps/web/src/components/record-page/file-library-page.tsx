import { FileTypeIcon, fileTypeLabel } from "@margaya/file-preview";
import { Link } from "@tanstack/react-router";
import { Files, Lock } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import { useFilePreview } from "@/components/file-preview/file-preview-dialog";
import {
  EmptyState,
  FILTER_SELECT,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  FileLibraryEntry,
  FileLibraryFilters,
} from "@/fetchers/record-file/record-files";
import { useFileLibrary } from "@/hooks/queries/record-file/use-record-services";
import { formatRelativeTime } from "@/lib/format";
import { formatBytes } from "@/lib/format-bytes";
import { recordPreviewFile } from "@/lib/record-files/preview";
import {
  FILE_LIBRARY_TYPES,
  type FileLibraryType,
  useRecordFileLabels,
} from "./record-file-labels";

// Every file on the app records this person may open (items' drawings and
// models, PDFs on records), newest first, each linking back to its record.
// Uploads happen on the records; this is the place to find a file again.

const SEARCH_DEBOUNCE_MS = 250;

export function useRecordTypeLabel() {
  const { t } = useTranslation();
  const labels: Record<string, string> = {
    item: t("fileLibrary:recordTypes.item"),
    change_request: t("fileLibrary:recordTypes.change_request"),
    quality_issue: t("fileLibrary:recordTypes.quality_issue"),
    gauge: t("fileLibrary:recordTypes.gauge"),
    maintenance_order: t("fileLibrary:recordTypes.maintenance_order"),
    maintenance_plan: t("fileLibrary:recordTypes.maintenance_plan"),
    work_center: t("fileLibrary:recordTypes.work_center"),
    inventory_document: t("inventory:documents.fileLibrary"),
    rfq: t("purchasing:quotes.fileLibrary.rfq"),
    supplier_quote: t("purchasing:quotes.fileLibrary.quote"),
    work_instruction: t("production:instructions.fileLibrary.instruction"),
    work_instruction_run: t("production:instructions.fileLibrary.run"),
    service_unit: t("service:units.fileLibrary"),
    service_return: t("service:returns.fileLibrary"),
    // These have a name elsewhere already.
    drawing: t("quality:audit.targets.drawing"),
    controlled_document: t("quality:documents.audit.target"),
    inspection_plan: t("quality:audit.targets.inspectionPlan"),
    inspection_lot: t("quality:recordType.inspection_lot"),
    supplier_car: t("quality:audit.targets.scar"),
    risk: t("quality:risks.audit.target"),
    fmea: t("quality:fmea.audit.target"),
    inventory_lot: t("quality:recordType.inventory_lot"),
    work_order: t("quality:recordType.work_order"),
    work_order_operation: t("quality:recordType.work_order_operation"),
    purchase_order: t("quality:recordType.purchase_order"),
    supplier: t("quality:recordType.supplier"),
    supplier_return: t("quality:recordType.supplier_return"),
    supplier_bill: t("purchasing:bills.views.bill"),
    customer: t("quality:recordType.customer"),
    sales_order: t("quality:recordType.sales_order"),
    sales_quote: t("ai:agents.change.records.sales_quote"),
    sales_invoice: t("sales:invoices.views.invoice"),
    service_job: t("ai:agents.change.records.service_job"),
    service_contract: t("service:contracts.page.views.contract"),
    tool: t("printing:kinds.tool"),
    expense: t("costing:kinds.expense"),
  };
  return (recordType: string) =>
    labels[recordType] ?? recordType.replace(/_/g, " ");
}

function LibraryRow({
  workspaceId,
  entry,
  onPreview,
}: {
  workspaceId: string;
  entry: FileLibraryEntry;
  onPreview: () => void;
}) {
  const { t } = useTranslation();
  const labels = useRecordFileLabels();
  const typeLabel = useRecordTypeLabel();
  const { file, record } = entry;
  const kind = fileTypeLabel({ name: file.fileName, mimeType: file.mimeType });
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-3 py-2 hover:bg-accent/40 sm:flex-row sm:items-center sm:gap-3 sm:px-4">
      <button
        type="button"
        className="flex min-w-0 cursor-pointer items-center gap-3 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-1"
        aria-label={t("common:filePreview.previewFile", {
          name: file.fileName,
        })}
        onClick={onPreview}
      >
        <FileTypeIcon name={file.fileName} mimeType={file.mimeType} size={28} />
        <span className="line-clamp-2 min-w-0 break-words font-medium [overflow-wrap:anywhere] text-[13px] text-foreground leading-[18px] sm:line-clamp-1">
          {file.fileName}
        </span>
      </button>
      <span className="flex min-w-0 flex-nowrap items-center gap-1.5 ps-10 text-muted-foreground text-xs sm:max-w-[55%] sm:ps-0">
        <Link
          to={`/dashboard/workspace/${workspaceId}/${record.path}`}
          className="inline-flex min-w-0 flex-1 items-center gap-1 rounded-sm text-foreground/80 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-initial"
          title={t("fileLibrary:openRecord", { name: record.title })}
        >
          <span className="hidden shrink-0 sm:inline">
            {typeLabel(record.recordType)}
          </span>
          {record.number && (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {record.number}
            </span>
          )}
          <span
            // Muted, not struck through: a released change is closed too, and
            // its PDF is good evidence.
            className={
              record.archived ? "truncate text-muted-foreground" : "truncate"
            }
          >
            {record.title}
          </span>
        </Link>
        <Badge variant="outline" size="sm" className="hidden sm:inline-flex">
          {labels.role(file.role)}
        </Badge>
        {file.revisionLabel && (
          <Badge variant="secondary" size="sm" className="shrink-0">
            {t("recordFiles:row.revision", { label: file.revisionLabel })}
          </Badge>
        )}
        {file.released && (
          <Badge variant="success" size="sm" className="shrink-0">
            <Lock aria-hidden />
            {t("recordFiles:row.released")}
          </Badge>
        )}
        <span className="hidden shrink-0 tabular-nums min-[480px]:inline">
          {[kind, formatBytes(file.size)].filter(Boolean).join(" · ")}
        </span>
        <time
          dateTime={String(file.createdAt)}
          className="hidden shrink-0 sm:inline"
        >
          {formatRelativeTime(file.createdAt)}
        </time>
      </span>
    </li>
  );
}

export default function FileLibraryPage({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const labels = useRecordFileLabels();
  const typeLabel = useRecordTypeLabel();
  const preview = useFilePreview();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FileLibraryFilters>({});

  useEffect(() => {
    const timeout = setTimeout(() => {
      const q = search.trim();
      setFilters((current) =>
        (current.q ?? "") === q ? current : { ...current, q: q || undefined },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);

  const library = useFileLibrary(workspaceId, filters);
  const pages = library.data?.pages ?? [];
  const entries = pages.flatMap((page) => page.entries);
  const recordTypes = pages[0]?.recordTypes ?? [];
  const filtered = Boolean(filters.q || filters.recordType || filters.type);

  const openPreview = (entry: FileLibraryEntry) => {
    const files = entries.flatMap((item) => {
      const file = recordPreviewFile(item.file);
      return file ? [{ id: item.file.id, file }] : [];
    });
    const index = files.findIndex((item) => item.id === entry.file.id);
    if (index >= 0)
      preview.open(
        files.map((item) => item.file),
        index,
      );
  };

  let body: ReactNode;
  if (library.isLoading) {
    body = <RowsSkeleton />;
  } else if (library.isError) {
    body = <LoadError onRetry={() => void library.refetch()} />;
  } else if (entries.length === 0) {
    body = filtered ? (
      <EmptyState
        icon={<Files aria-hidden />}
        title={t("fileLibrary:noMatch.title")}
        description={t("fileLibrary:noMatch.description")}
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSearch("");
              setFilters({});
            }}
          >
            {t("fileLibrary:noMatch.clear")}
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={<Files aria-hidden />}
        title={t("fileLibrary:empty.title")}
        description={t("fileLibrary:empty.description")}
      />
    );
  } else {
    body = (
      <>
        <ul
          aria-label={t("fileLibrary:title")}
          className="divide-y divide-border/50 border-border/50 border-b"
          data-testid="file-library-list"
        >
          {entries.map((entry) => (
            <LibraryRow
              key={entry.file.id}
              workspaceId={workspaceId}
              entry={entry}
              onPreview={() => openPreview(entry)}
            />
          ))}
        </ul>
        {library.hasNextPage && (
          <div className="flex justify-center p-3">
            <Button
              size="sm"
              variant="outline"
              loading={library.isFetchingNextPage}
              onClick={() => void library.fetchNextPage()}
            >
              {t("fileLibrary:loadMore")}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <PageTitle title={t("fileLibrary:title")} />
      <Layout>
        <Layout.TopBar title={t("fileLibrary:title")} />
        <Layout.Content>
          <div className="flex min-h-0 flex-1 flex-col">
            <ListToolbar>
              <ToolbarSearch
                value={search}
                onChange={setSearch}
                label={t("fileLibrary:search")}
              />
              {recordTypes.length > 1 && (
                <OptionSelect
                  size="sm"
                  className={FILTER_SELECT}
                  label={t("fileLibrary:filters.recordType")}
                  value={filters.recordType ?? null}
                  noneLabel={t("fileLibrary:filters.allRecords")}
                  onChange={(value) =>
                    setFilters((current) => ({
                      ...current,
                      recordType: value ?? undefined,
                    }))
                  }
                  options={recordTypes.map((recordType) => ({
                    value: recordType,
                    label: typeLabel(recordType),
                  }))}
                />
              )}
              <OptionSelect
                size="sm"
                className={FILTER_SELECT}
                label={t("fileLibrary:filters.type")}
                value={filters.type ?? null}
                noneLabel={t("fileLibrary:filters.allTypes")}
                onChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    type: (value ?? undefined) as FileLibraryType | undefined,
                  }))
                }
                options={FILE_LIBRARY_TYPES.map((type) => ({
                  value: type,
                  label: labels.type(type),
                }))}
              />
            </ListToolbar>
            <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
          </div>
        </Layout.Content>
      </Layout>
      {preview.dialog}
    </>
  );
}
