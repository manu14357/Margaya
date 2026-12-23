import { Link } from "@tanstack/react-router";
import { BadgeCheck, CircleAlert } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { usePreflight } from "@/components/app-record/preflight-dialog";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import type { SupplierStatus } from "@/fetchers/purchasing/suppliers";
import { cn } from "@/lib/cn";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";

export const SUPPLIER_RECORD = "supplier";
export const SUPPLIER_STATUSES: readonly SupplierStatus[] = [
  "active",
  "pending",
  "inactive",
  "rejected",
];

const STATUS_DOT: Record<SupplierStatus, string> = {
  active: "bg-(--status-completed)",
  pending: "bg-(--status-started)",
  inactive: "bg-(--status-backlog)",
  rejected: "bg-(--status-cancelled)",
};

export function useSupplierStatusLabels(): Record<SupplierStatus, string> {
  const { t } = useTranslation();
  return {
    active: t("purchasing:suppliers.status.active"),
    pending: t("purchasing:suppliers.status.pending"),
    inactive: t("purchasing:suppliers.status.inactive"),
    rejected: t("purchasing:suppliers.status.rejected"),
  };
}

export function SupplierStatusBadge({ status }: { status: SupplierStatus }) {
  const labels = useSupplierStatusLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
      />
      {labels[status]}
    </Badge>
  );
}

/**
 * Beside the status. "Not approved" shows only where the workspace requires
 * approval; a pending supplier says so already.
 */
export function SupplierApprovalMark({
  approved,
  required,
  status,
}: {
  approved: boolean;
  required: boolean;
  status: SupplierStatus;
}) {
  const { t } = useTranslation();
  if (!approved && (!required || status !== "active")) return null;
  const Icon = approved ? BadgeCheck : CircleAlert;
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
      <Icon
        aria-hidden
        className={cn("size-3.5", approved && "text-(--status-completed)")}
      />
      {approved
        ? t("purchasing:suppliers.approval.approved")
        : t("purchasing:suppliers.approval.notApproved")}
    </span>
  );
}

/** A link to a supplier's page; give it the content as children. */
export function supplierLink(
  workspaceId: string,
  supplierId: string,
  children?: ReactNode,
): ReactElement<{ className?: string; children?: ReactNode }> {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/purchasing/suppliers/$supplierId"
      params={{ workspaceId, supplierId }}
    >
      {children}
    </Link>
  );
}

export const TEXT_LINK =
  "rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * A failed write in words. Problems the API lists as JSON get the app's own
 * sentence, everything else the server's.
 */
export function usePurchasingError() {
  const { t } = useTranslation();
  const describe = useSupplierProblem();
  return (caught: unknown, fallback = t("purchasing:suppliers.saveError")) => {
    const preflight = readPreflight(caught);
    if (preflight) {
      return preflight.problems.map((problem) => describe(problem)).join(" ");
    }
    if (readStatusConflict(caught)) {
      return t("purchasing:suppliers.movedOn");
    }
    return errorText(caught, fallback);
  };
}

/** The app's sentence for a problem code; the API's text for the rest. */
export function useSupplierProblem() {
  const { t } = useTranslation();
  return (problem: PostingProblem): string => {
    const values = {
      number: String(problem.values?.number ?? ""),
      name: String(problem.values?.name ?? ""),
      policy: String(problem.values?.policy ?? ""),
      supplier: String(problem.values?.supplier ?? ""),
    };
    switch (problem.code) {
      case "supplier_name_taken":
        return t("purchasing:suppliers.problems.nameTaken", values);
      case "supplier_similar":
        return t("purchasing:suppliers.problems.similar", values);
      case "supplier_approval_open":
        return t("purchasing:suppliers.problems.approvalOpen");
      case "supplier_approval_lost":
        return t("purchasing:suppliers.problems.approvalLost");
      case "supplier_approval_policy":
        return t("purchasing:suppliers.problems.approvalPolicy", values);
      case "approval_project_missing":
        return t("purchasing:suppliers.problems.approvalProject");
      case "supplier_prices_per_unit":
        return t("purchasing:suppliers.problems.pricesPerUnit");
      case "supplier_inactive":
        return t("purchasing:suppliers.problems.turnedOff", values);
      case "supplier_rejected":
        return t("purchasing:suppliers.problems.rejected", values);
      case "supplier_not_approved":
        return t("purchasing:suppliers.problems.notApproved", values);
      case "supplier_approval_pending":
        return t("purchasing:suppliers.problems.pending", values);
      case "supplier_contact_missing":
        return t("purchasing:suppliers.problems.noContact", values);
      case "request_approval_pending":
        return t("purchasing:requests.problems.approvalPending");
      case "request_changes_requested":
        return t("purchasing:requests.problems.changesRequested");
      case "request_rejected":
        return t("purchasing:requests.problems.rejected");
      case "request_closed":
        return t("purchasing:requests.problems.closed");
      default:
        return problem.message;
    }
  };
}

/**
 * Saves with warn and acknowledge: the preflight dialog shows what the API
 * asks about, every other failure goes to `onError`, also one that comes
 * after the warnings were accepted. Render <PreflightDialog {...dialogProps}/>.
 */
export function useGuardedSave<T>(onError: (caught: unknown) => void) {
  const { run, dialogProps } = usePreflight<T>();
  const save = (send: (acknowledgedWarnings: string[]) => Promise<T>) =>
    run(async (codes) => {
      try {
        return await send(codes);
      } catch (caught) {
        if (!readPreflight(caught)) onError(caught);
        throw caught;
      }
    }).catch(() => undefined);
  return { save, dialogProps };
}

/** The history's sentence for a warning someone accepted. */
export function useSupplierWarning() {
  const { t } = useTranslation();
  return (code: string): string | null => {
    switch (code) {
      case "supplier_similar":
        return t("purchasing:suppliers.history.warnSimilar");
      case "supplier_approval_lost":
        return t("purchasing:suppliers.history.warnApprovalLost");
      default:
        return null;
    }
  };
}

/** A labelled form field with an optional hint under it. */
export function FormField({
  id,
  label,
  hint,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-destructive-foreground text-sm">
      {children}
    </p>
  );
}

/** Text as the API stores it: trimmed, or null when empty. */
export const orNull = (value: string) => value.trim() || null;

/** A typed whole number of days; null when empty, undefined when wrong. */
export function readDays(value: string): number | null | undefined {
  const text = value.trim();
  if (!text) return null;
  return /^\d{1,4}$/.test(text) ? Number(text) : undefined;
}
