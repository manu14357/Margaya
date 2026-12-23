import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  Boxes,
  ClipboardList,
  Plus,
  SearchX,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReadDocumentButton } from "@/components/ai-extract/read-document";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  type MoreAction,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CompactDate } from "@/components/ui/compact-date";
import type {
  StockDocumentKind,
  StockDocumentQuery,
  StockDocumentSummary,
} from "@/fetchers/inventory/documents";
import { useStockDocuments } from "@/hooks/queries/inventory/use-documents";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { DocumentFormDialog } from "./document-form-dialog";
import {
  DocumentStatusBadge,
  KIND_ICONS,
  useDocumentLabels,
} from "./document-labels";
import { AdjustStockDialog, MoveStockDialog } from "./stock-dialogs";
import { TransferBuilderDialog } from "./transfer-builder";

const SEARCH_DEBOUNCE_MS = 250;
const KINDS: readonly StockDocumentKind[] = [
  "receipt",
  "shipment",
  "transfer",
  "adjustment",
  "issue",
];
const STATUSES = [
  "open",
  "draft",
  "in_approval",
  "in_transit",
  "posted",
  "voided",
] as const satisfies readonly NonNullable<StockDocumentQuery["status"]>[];

/** Receipts, shipments, transfers and adjustments, newest first. */
export function DocumentsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useDocumentLabels();
  const { canReadStock, canMoveStock, canAdjustStock } =
    useWorkspacePermission();
  const mayMove = canReadStock() && canMoveStock();
  const mayAdjust = canReadStock() && canAdjustStock();
  const [dialog, setDialog] = useState<
    "new" | "move" | "adjust" | "builder" | null
  >(null);
  const [text, setText] = useState(search.q ?? "");

  const kind = KINDS.find((known) => known === search.kind);
  const status = STATUSES.find((known) => known === search.status);
  const waiting = search.view === "inspection" ? "inspection" : undefined;

  // The address follows the typing after a pause.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the text starts the timer
  useEffect(() => {
    if (text.trim() === (search.q ?? "")) return;
    const timer = setTimeout(
      () => onSearchChange({ q: text.trim() }),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [text]);

  const sites = useSites(workspaceId);
  const filters = {
    q: search.q,
    kind,
    status,
    siteId: search.siteId,
    itemId: search.itemId,
    waiting,
  } as const;
  const documents = useStockDocuments(workspaceId, filters);
  const rows = documents.data?.pages.flatMap((page) => page.documents) ?? [];
  const filtered = Object.values(filters).some(Boolean);

  const more: MoreAction[] = [
    ...(mayMove
      ? [
          {
            id: "move",
            label: t("inventory:documents.move.title"),
            icon: ArrowLeftRight,
            onSelect: () => setDialog("move"),
          },
          {
            id: "builder",
            label: t("inventory:builder.title"),
            icon: Boxes,
            onSelect: () => setDialog("builder"),
          },
        ]
      : []),
    ...(mayAdjust
      ? [
          {
            id: "adjust",
            label: t("inventory:documents.adjust.title"),
            icon: SlidersHorizontal,
            onSelect: () => setDialog("adjust"),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageActions>
        <ReadDocumentButton workspaceId={workspaceId} kind="packing_slip" />
        {(mayMove || mayAdjust) && (
          <HeaderAction
            icon={Plus}
            label={t("inventory:documents.new")}
            onClick={() => setDialog("new")}
          />
        )}
        <MoreActions actions={more} />
      </PageActions>
      <ListToolbar
        trailing={
          rows.length > 0 ? (
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType="inventory_document"
              query={filters}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("inventory:documents.search")}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:documents.filterKind")}
          value={kind ?? null}
          noneLabel={t("inventory:documents.kindAll")}
          options={KINDS.map((value) => ({ value, label: labels.kind[value] }))}
          onChange={(next) => onSearchChange({ kind: next ?? "" })}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:documents.filterStatus")}
          value={waiting ?? status ?? null}
          noneLabel={t("inventory:documents.statusAll")}
          options={[
            ...STATUSES.map((value) => ({
              value: value as string,
              label:
                value === "open"
                  ? t("inventory:documents.statusOpen")
                  : labels.status[value],
            })),
            {
              value: "inspection",
              label: t("inventory:documents.statusInspection"),
            },
          ]}
          onChange={(next) =>
            onSearchChange(
              next === "inspection"
                ? { status: "", view: "inspection" }
                : { status: next ?? "", view: "" },
            )
          }
        />
        {((sites.data?.length ?? 0) > 1 || search.siteId) && (
          <OptionSelect
            size="sm"
            label={t("inventory:documents.filterSite")}
            value={search.siteId ?? null}
            noneLabel={t("inventory:documents.siteAll")}
            options={(sites.data ?? []).map((site) => ({
              value: site.id,
              label: site.name,
            }))}
            onChange={(next) => onSearchChange({ siteId: next ?? "" })}
          />
        )}
      </ListToolbar>
      {documents.isPending ? (
        <RowsSkeleton />
      ) : documents.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void documents.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("inventory:documents.noMatchTitle")}
            description={t("inventory:documents.noMatchDescription")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText("");
                  onSearchChange({
                    q: "",
                    kind: "",
                    status: "",
                    siteId: "",
                    itemId: "",
                    view: "",
                  });
                }}
              >
                {t("inventory:documents.clearFilters")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ClipboardList aria-hidden />}
            title={t("inventory:documents.emptyTitle")}
            description={t("inventory:documents.emptyDescription")}
            action={
              (mayMove || mayAdjust) && (
                <Button size="sm" onClick={() => setDialog("new")}>
                  <Plus aria-hidden />
                  {t("inventory:documents.new")}
                </Button>
              )
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("inventory:tabs.documents")}>
            {rows.map((document) => (
              <DocumentRow
                key={document.id}
                workspaceId={workspaceId}
                document={document}
              />
            ))}
          </ListRows>
          {documents.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={documents.isFetchingNextPage}
                onClick={() => void documents.fetchNextPage()}
              >
                {t("inventory:documents.more")}
              </Button>
            </div>
          )}
        </>
      )}
      <TransferBuilderDialog
        workspaceId={workspaceId}
        open={dialog === "builder"}
        onOpenChange={(open) => setDialog(open ? "builder" : null)}
      />
      <DocumentFormDialog
        workspaceId={workspaceId}
        open={dialog === "new"}
        onOpenChange={(open) => setDialog(open ? "new" : null)}
        defaultKind={kind}
        defaultSiteId={search.siteId}
        onSaved={(document) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/inventory/documents/$documentId",
            params: { workspaceId, documentId: document.id },
          })
        }
      />
      <MoveStockDialog
        workspaceId={workspaceId}
        open={dialog === "move"}
        onOpenChange={(open) => setDialog(open ? "move" : null)}
        defaults={{ siteId: search.siteId, itemId: search.itemId }}
      />
      <AdjustStockDialog
        workspaceId={workspaceId}
        open={dialog === "adjust"}
        onOpenChange={(open) => setDialog(open ? "adjust" : null)}
        defaults={{ siteId: search.siteId, itemId: search.itemId }}
      />
    </>
  );
}

function DocumentRow({
  workspaceId,
  document,
}: {
  workspaceId: string;
  document: StockDocumentSummary;
}) {
  const { t } = useTranslation();
  const labels = useDocumentLabels();
  const Icon = KIND_ICONS[document.kind];
  const kind =
    document.purpose === "put_away"
      ? labels.purpose.put_away
      : labels.kind[document.kind];
  return (
    <li>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
            params={{ workspaceId, documentId: document.id }}
          />
        }
        number={document.number}
        title={
          <>
            <Icon
              aria-hidden
              className="me-1.5 inline size-3.5 align-[-2px] text-muted-foreground"
            />
            {document.partnerName
              ? t("inventory:documents.titleWithPartner", {
                  kind,
                  partner: document.partnerName,
                })
              : kind}
            {document.firstItem && (
              <span className="font-normal text-muted-foreground">
                {" "}
                {document.lines > 1
                  ? t("inventory:documents.firstItemMore", {
                      item: document.firstItem,
                      count: document.lines - 1,
                    })
                  : document.firstItem}
              </span>
            )}
          </>
        }
        muted={document.status === "voided"}
        meta={
          <>
            {document.waiting > 0 && (
              <Badge variant="warning">
                {t("inventory:documents.inspection.pending")}
              </Badge>
            )}
            <MetaLine
              className="max-sm:order-1"
              parts={[
                document.site &&
                  (document.toSite
                    ? t("inventory:documents.fromTo", {
                        from: document.site.code,
                        to: document.toSite.code,
                      })
                    : document.site.code),
                document.source?.number ?? document.reference,
                <CompactDate key="date" value={document.createdAt} />,
              ]}
            />
            <DocumentStatusBadge document={document} />
          </>
        }
      />
    </li>
  );
}
