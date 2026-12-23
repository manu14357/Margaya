import { useNavigate } from "@tanstack/react-router";
import { Download, FileMinus, Plus, ReceiptText, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReadDocumentButton } from "@/components/ai-extract/read-document";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  BILLS_PAGE,
  type BillListQuery,
  type BillSummary,
} from "@/fetchers/finance/bills";
import { useExportBills } from "@/hooks/mutations/finance/use-bill-mutations";
import { useBills } from "@/hooks/queries/finance/use-bills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { formatAmount, Money } from "../price";
import { ListPager, useDay } from "../quote-ui";
import { SupplierPicker } from "../supplier-picker";
import { BillCreateDialog } from "./bill-create-dialog";
import { BillTieOut } from "./bill-tie-out";
import {
  BILL_STATUSES,
  BillStatusBadge,
  billLink,
  owedAmount,
  useBillStatusLabels,
} from "./bill-ui";
import { CreditCreateDialog } from "./credit-create-dialog";

const UNPAID = "unpaid";
const CREDITS = "credit";

const pageOf = (search: ModuleSearch) =>
  Math.max(1, Math.floor(Number(search.page)) || 1);

/** The address as the API's filters. */
export function billFilters(search: ModuleSearch): BillListQuery {
  const status = BILL_STATUSES.find((value) => value === search.status);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.status === UNPAID ? { unpaid: "true" as const } : {}),
    ...(search.status === CREDITS ? { kind: CREDITS } : {}),
    ...(search.supplierId ? { supplierId: search.supplierId } : {}),
  };
}

/**
 * Purchasing → Bills: the supplier bills, and the tie-out of receipts
 * against bills (view=tie-out).
 */
export function BillsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const tieOut = search.view === "tie-out";
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });
  return (
    <>
      <ListToolbar>
        <ToggleGroup
          variant="outline"
          size="sm"
          aria-label={t("purchasing:bills.view.label")}
          value={[tieOut ? "tie-out" : "list"]}
          onValueChange={(next) => {
            const value = next[0];
            if (!value) return;
            change({
              view: value === "tie-out" ? "tie-out" : "",
              status: "",
              q: "",
            });
          }}
        >
          <ToggleGroupItem value="list">
            {t("purchasing:bills.view.list")}
          </ToggleGroupItem>
          <ToggleGroupItem value="tie-out">
            {t("purchasing:bills.view.tieOut")}
          </ToggleGroupItem>
        </ToggleGroup>
      </ListToolbar>
      {tieOut ? (
        <BillTieOut
          workspaceId={workspaceId}
          supplierId={search.supplierId}
          onSupplierChange={(supplierId) =>
            change({ supplierId: supplierId ?? "" })
          }
        />
      ) : (
        <BillList
          workspaceId={workspaceId}
          search={search}
          onSearchChange={onSearchChange}
        />
      )}
    </>
  );
}

function BillList({ workspaceId, search, onSearchChange }: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useBillStatusLabels();
  const { canCreateSupplierBills, canReadSuppliers, canReadPurchaseOrders } =
    useWorkspacePermission();
  // A new bill looks up the supplier and its orders.
  const canCreate =
    canCreateSupplierBills() && canReadSuppliers() && canReadPurchaseOrders();
  const [creating, setCreating] = useState<"bill" | "credit" | null>(null);
  const exportList = useExportBills(workspaceId);
  const { i18n } = useTranslation();
  const [text, setText] = useState(search.q ?? "");

  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q, page: "" }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const filters = billFilters(search);
  const page = pageOf(search);
  const list = useBills(workspaceId, {
    ...filters,
    offset: String((page - 1) * BILLS_PAGE),
  });
  const bills = list.data?.bills ?? [];
  // The API says whether more follow, not how many.
  const total = list.data?.nextOffset
    ? page * BILLS_PAGE + 1
    : (page - 1) * BILLS_PAGE + bills.length;
  const filtered = Object.keys(filters).length > 0;
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });
  const opened = (bill: { id: string }) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/purchasing/bills/$billId",
      params: { workspaceId, billId: bill.id },
    });
  const owed = list.data?.owed ?? [];
  const clear = () => {
    setText("");
    change({ q: "", status: "", supplierId: "" });
  };

  return (
    <>
      <PageActions>
        <ReadDocumentButton workspaceId={workspaceId} kind="supplier_bill" />
        {canCreate && (
          <>
            <HeaderAction
              variant="outline"
              icon={FileMinus}
              label={t("purchasing:bills.credit.new")}
              onClick={() => setCreating("credit")}
            />
            <HeaderAction
              icon={Plus}
              label={t("purchasing:bills.new")}
              onClick={() => setCreating("bill")}
            />
          </>
        )}
      </PageActions>
      <ListToolbar
        trailing={
          bills.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
              title={t("purchasing:bills.list.export")}
              loading={exportList.isPending}
              onClick={() =>
                exportList.mutate(filters, {
                  onSuccess: ({ truncated }) => {
                    if (truncated)
                      toast.warning(t("purchasing:orders.toast.exportCut"));
                  },
                  onError: () =>
                    toast.error(t("purchasing:orders.toast.exportFailed")),
                })
              }
            >
              <Download aria-hidden />
              <span className="max-sm:sr-only">
                {t("purchasing:bills.list.export")}
              </span>
            </Button>
          )
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("purchasing:bills.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("purchasing:bills.fields.status")}
          noneLabel={t("purchasing:bills.list.anyStatus")}
          value={search.status ?? null}
          onChange={(value) => change({ status: value ?? "" })}
          options={[
            ...BILL_STATUSES.map((value) => ({ value, label: labels[value] })),
            { value: UNPAID, label: t("purchasing:bills.list.unpaid") },
            { value: CREDITS, label: t("purchasing:bills.credit.filter") },
          ]}
        />
        {canReadSuppliers() && (
          <SupplierPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("purchasing:bills.fields.supplier")}
            noneLabel={t("purchasing:bills.list.anySupplier")}
            value={search.supplierId ?? null}
            onChange={(supplierId) => change({ supplierId: supplierId ?? "" })}
          />
        )}
      </ListToolbar>

      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : bills.length === 0 ? (
        filtered || page > 1 ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("purchasing:bills.list.noMatchTitle")}
            description={t("purchasing:bills.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("purchasing:bills.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ReceiptText aria-hidden />}
            title={t("purchasing:bills.list.emptyTitle")}
            description={t("purchasing:bills.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating("bill")}>
                  <Plus aria-hidden />
                  {t("purchasing:bills.new")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          {owed.length > 0 && (
            <p className="border-border/60 border-b px-3 py-2 text-sm sm:px-4">
              <span className="text-muted-foreground">
                {t("purchasing:bills.list.toPay")}
              </span>{" "}
              <span className="font-medium">
                {owed
                  .map((row) =>
                    formatAmount(row.total, row.currency, i18n.language),
                  )
                  .join(" · ")}
              </span>
              {owed.some((row) => Number(row.credits) !== 0) && (
                <span className="text-muted-foreground">
                  {" "}
                  {t("purchasing:bills.list.afterCredits", {
                    credits: owed
                      .filter((row) => Number(row.credits) !== 0)
                      .map((row) =>
                        formatAmount(row.credits, row.currency, i18n.language),
                      )
                      .join(" · "),
                  })}
                </span>
              )}
            </p>
          )}
          <ListRows label={t("purchasing:tabs.bills")}>
            {bills.map((bill) => (
              <li key={bill.id}>
                <BillRow workspaceId={workspaceId} bill={bill} />
              </li>
            ))}
          </ListRows>
          <ListPager
            page={page}
            total={total}
            pageSize={BILLS_PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {canCreate && (
        <BillCreateDialog
          workspaceId={workspaceId}
          supplierId={search.supplierId}
          open={creating === "bill"}
          onOpenChange={(open) => setCreating(open ? "bill" : null)}
          onCreated={opened}
        />
      )}
      {canCreate && (
        <CreditCreateDialog
          workspaceId={workspaceId}
          open={creating === "credit"}
          onOpenChange={(open) => setCreating(open ? "credit" : null)}
          onCreated={opened}
        />
      )}
    </>
  );
}

function BillRow({
  workspaceId,
  bill,
}: {
  workspaceId: string;
  bill: BillSummary;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const muted = bill.status === "void" || Boolean(bill.paidOn);
  return (
    <ListRowLink
      link={billLink(workspaceId, bill.id)}
      number={bill.number}
      title={bill.supplierName}
      muted={muted}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              bill.supplierReference &&
                (bill.kind === "credit"
                  ? t("purchasing:bills.credit.listReference", {
                      reference: bill.supplierReference,
                    })
                  : t("purchasing:bills.list.reference", {
                      reference: bill.supplierReference,
                    })),
              day(bill.billDate),
              bill.dueDate &&
                bill.status !== "void" &&
                !bill.paidOn &&
                t("purchasing:bills.list.due", { date: day(bill.dueDate) }),
            ]}
          />
          <Money
            value={owedAmount(bill.kind, bill.total)}
            currency={bill.currency}
            className="font-medium text-xs max-sm:order-1 sm:w-28 sm:text-end"
          />
          <BillStatusBadge bill={bill} />
        </>
      }
    />
  );
}
