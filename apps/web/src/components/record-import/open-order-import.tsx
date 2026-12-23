import { Upload } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type {
  OpenOrderKind,
  OrderImportReport,
} from "@/fetchers/record-import/open-orders";
import { useOpenOrderImport } from "@/hooks/mutations/record-import/use-open-order-import";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { RecordImportDialog } from "./record-import-dialog";

// As the API spells them; the template has the same ones.
const COLUMNS: Record<OpenOrderKind, string> = {
  sales:
    "order, customer_number or customer, customer_po, order_date, site, currency, notes, item or description, quantity, unit, unit_price, discount_percent, promised_date, note",
  purchase:
    "order, supplier_number or supplier, supplier_reference, order_date, site, currency, notes, item or description, supplier_part_number, quantity, unit, unit_price, required_date, promised_date, note",
  work: "order, item, quantity, start_date, due_date, priority, site, reference, customer, notes",
};

const TEMPLATES: Record<OpenOrderKind, { fileName: string; csv: string }> = {
  sales: {
    fileName: "open-sales-orders.csv",
    csv: "order,customer,customer_po,item,description,quantity,unit_price,promised_date\n10234,Harrow Valley Foods,PO-77,P-100,,10,12.50,2027-01-15\n10234,,,P-200,,4,,2027-01-20\n",
  },
  purchase: {
    fileName: "open-purchase-orders.csv",
    csv: "order,supplier,supplier_reference,item,quantity,unit_price,required_date\n4501,Stonebridge Metals,AC-9921,STEEL-2MM,250,1.80,2027-01-12\n4501,,,BOLT-M8,1000,,2027-01-12\n",
  },
  work: {
    fileName: "open-work-orders.csv",
    csv: "order,item,quantity,start_date,due_date,priority,reference\nJ-778,P-100,25,2027-01-05,2027-01-14,high,SO 10234\n",
  },
};

/** Orders a check lists by name; the rest are counted. */
const LISTED = 8;

const TITLE_KEYS = {
  sales: "setupChecklist:import.orders.sales.title",
  purchase: "setupChecklist:import.orders.purchase.title",
  work: "setupChecklist:import.orders.work.title",
} as const;
const DESCRIPTION_KEYS = {
  sales: "setupChecklist:import.orders.sales.description",
  purchase: "setupChecklist:import.orders.purchase.description",
  work: "setupChecklist:import.orders.work.description",
} as const;

/** What a check found, order by order: the number each gets, or got. */
function OrderList({ report }: { report: OrderImportReport }) {
  const { t } = useTranslation();
  const shown = report.orders.slice(0, LISTED);
  const more =
    report.orderCounts.create + report.orderCounts.skip - shown.length;
  if (shown.length === 0) return null;
  return (
    <ul className="max-h-40 space-y-0.5 overflow-y-auto text-muted-foreground text-xs">
      {shown.map((order) => (
        <li key={`${order.row}`} className="break-words">
          {order.action === "skip"
            ? t("setupChecklist:import.orders.importedAs", {
                source: order.source,
                number: order.number ?? "",
              })
            : order.number
              ? t("setupChecklist:import.orders.becomes", {
                  source: order.source,
                  number: order.number,
                  count: order.lines,
                })
              : null}
        </li>
      ))}
      {more > 0 && (
        <li>{t("setupChecklist:import.orders.more", { count: more })}</li>
      )}
    </ul>
  );
}

/**
 * The toolbar button that imports open orders from another system, for
 * people who may create that kind of order.
 */
export function ImportOpenOrdersButton({
  workspaceId,
  kind,
}: {
  workspaceId: string;
  kind: OpenOrderKind;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const permission = useWorkspacePermission();
  const run = useOpenOrderImport(workspaceId, kind);
  const allowed =
    kind === "sales"
      ? permission.canCreateSalesOrders()
      : kind === "purchase"
        ? permission.canCreatePurchaseOrders()
        : permission.canCreateWorkOrders();
  if (!allowed) return null;
  const label = t("setupChecklist:import.orders.button");
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
        title={label}
        onClick={() => setOpen(true)}
      >
        <Upload aria-hidden />
        <span className="max-sm:sr-only">{label}</span>
      </Button>
      <RecordImportDialog<OrderImportReport>
        open={open}
        onOpenChange={setOpen}
        title={t(TITLE_KEYS[kind])}
        description={t(DESCRIPTION_KEYS[kind])}
        columns={COLUMNS[kind]}
        template={TEMPLATES[kind]}
        send={run.mutateAsync}
        pending={run.isPending}
        summary={(report) =>
          t("setupChecklist:import.orders.summary", {
            create: report.orderCounts.create,
            skip: report.orderCounts.skip,
          })
        }
        details={(report) => <OrderList report={report} />}
      />
    </>
  );
}
