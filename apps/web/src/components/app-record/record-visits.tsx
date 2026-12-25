import { useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useRecordVisit } from "@/hooks/mutations/recent-visit/use-record-visit";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

/**
 * The record pages below /dashboard/workspace/{id}/ and the record type each
 * shows, as the API names them (the `path` of every app record type). People
 * are left out: recents also show in the system's taskbar and tray.
 */
const RECORD_PAGES: Record<string, string> = {
  "inventory/counts": "inventory_count",
  "inventory/documents": "inventory_document",
  "inventory/locations": "inventory_location",
  "inventory/units": "handling_unit",
  "items/item": "item",
  "lots/lot": "inventory_lot",
  "lots/recalls": "lot_recall",
  "maintenance/orders": "maintenance_order",
  "maintenance/plans": "maintenance_plan",
  "maintenance/tools": "tool",
  "maintenance/work-centers": "work_center",
  "people/skills": "skill",
  "production/instructions": "work_instruction",
  "production/orders": "work_order",
  "purchasing/bills": "supplier_bill",
  "purchasing/orders": "purchase_order",
  "purchasing/quotes": "supplier_quote",
  "purchasing/returns": "supplier_return",
  "purchasing/rfqs": "rfq",
  "purchasing/suppliers": "supplier",
  "quality/documents": "controlled_document",
  "quality/drawings": "drawing",
  "quality/fmea": "fmea",
  "quality/gauges": "gauge",
  "quality/issues": "quality_issue",
  "quality/lots": "inspection_lot",
  "quality/plans": "inspection_plan",
  "quality/risks": "risk",
  "quality/scars": "supplier_car",
  "sales/customers": "customer",
  "sales/invoices": "sales_invoice",
  "sales/orders": "sales_order",
  "sales/price-lists": "price_list",
  "sales/quotes": "sales_quote",
  "service/contracts": "service_contract",
  "service/customers": "customer",
  "service/invoices": "sales_invoice",
  "service/jobs": "service_job",
  "service/returns": "service_return",
  "service/units": "service_unit",
};

const RECORD_PATH =
  /^\/dashboard\/workspace\/([^/]+)\/([^/]+\/[^/]+)\/([^/]+)\/?$/;

/** The app record a page shows, as recents store it, or null. */
export function recordOfPath(pathname: string) {
  const match = pathname.match(RECORD_PATH);
  if (!match) return null;
  const [, workspaceId, page, recordId] = match;
  const recordType = Object.hasOwn(RECORD_PAGES, page)
    ? RECORD_PAGES[page]
    : null;
  return recordType
    ? { workspaceId, entityId: `${recordType}:${recordId}` }
    : null;
}

/** A page only passed through on the way elsewhere is not a visit. */
export const RECORD_VISIT_AFTER_MS = 1500;

/**
 * Records visits to the module's records (orders, items, suppliers, ...), so
 * Recents, the command bar and the desktop app's tray and taskbar list them
 * beside tasks and pages. Mounted once by the app shell: the address says
 * which record is open. A closed record is refused by the API, as for tasks.
 */
export function RecordVisits() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { cannotReadProjects, isCheckingPermissions } =
    useWorkspacePermission();
  const [stayedOn, setStayedOn] = useState<string | null>(null);
  const record = recordOfPath(pathname);
  const isRecord = record !== null;

  useEffect(() => {
    if (!isRecord) return;
    const timer = setTimeout(
      () => setStayedOn(pathname),
      RECORD_VISIT_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [isRecord, pathname]);

  // The route asks for project read, whatever the record.
  const allowed = !isCheckingPermissions && !cannotReadProjects();
  useRecordVisit({
    workspaceId: record?.workspaceId,
    entityType: "app_record",
    entityId: allowed && stayedOn === pathname ? record?.entityId : undefined,
  });
  return null;
}
