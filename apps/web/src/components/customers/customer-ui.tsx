import { useId } from "react";
import { useTranslation } from "react-i18next";
import { usePreflight } from "@/components/app-record/preflight-dialog";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type {
  CustomerContact,
  CustomerStatus,
} from "@/fetchers/customers/customers";
import { useCustomerTypes } from "@/hooks/queries/customers/use-customers";
import { cn } from "@/lib/cn";
import { type PostingProblem, readPreflight } from "@/lib/posting/preflight";

export const CUSTOMER_RECORD = "customer";
export const CUSTOMER_STATUSES: readonly CustomerStatus[] = [
  "prospect",
  "active",
  "on_hold",
  "inactive",
];

const STATUS_DOT: Record<CustomerStatus, string> = {
  prospect: "bg-(--status-started)",
  active: "bg-(--status-completed)",
  on_hold: "bg-warning",
  inactive: "bg-(--status-backlog)",
};

export function useCustomerStatusLabels(): Record<CustomerStatus, string> {
  const { t } = useTranslation();
  return {
    prospect: t("customers:status.prospect"),
    active: t("customers:status.active"),
    on_hold: t("customers:status.on_hold"),
    inactive: t("customers:status.inactive"),
  };
}

export function CustomerStatusBadge({ status }: { status: CustomerStatus }) {
  const labels = useCustomerStatusLabels();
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

export const CONTACT_ROLES: readonly CustomerContact["role"][] = [
  "buyer",
  "engineering",
  "accounts",
  "receiving",
  "service",
  "other",
];

export function useContactRoleLabels(): Record<
  CustomerContact["role"],
  string
> {
  const { t } = useTranslation();
  return {
    buyer: t("customers:contacts.roles.buyer"),
    engineering: t("customers:contacts.roles.engineering"),
    accounts: t("customers:contacts.roles.accounts"),
    receiving: t("customers:contacts.roles.receiving"),
    service: t("customers:contacts.roles.service"),
    other: t("customers:contacts.roles.other"),
  };
}

/**
 * The app's sentence for what a customer or a sales rule stops or warns
 * about; null for any other problem. Quotes, orders and jobs use it too.
 */
export function useCustomerProblem() {
  const { t } = useTranslation();
  return (problem: PostingProblem): string | null => {
    const text = (key: string) => String(problem.values?.[key] ?? "");
    const customer = {
      customer: text("customer") || text("name"),
      number: text("number"),
      name: text("name"),
    };
    // A rule's own words win over the general sentence.
    const own = text("text");
    const rule = {
      item: text("item") || t("sales:rules.problems.thisLine"),
      limit: text("limit"),
      rule: text("rule"),
    };
    switch (problem.code) {
      case "customer_name_taken":
        return t("customers:problems.nameTaken", customer);
      case "customer_similar":
        return t("customers:problems.similar", customer);
      case "customer_inactive":
        return t("customers:problems.inactive", customer);
      case "customer_on_hold":
        return problem.severity === "block"
          ? t("customers:problems.onHold", customer)
          : t("customers:problems.onHoldDraft", customer);
      case "sales_rule_not_sold":
        return own || t("sales:rules.problems.notSold", rule);
      case "sales_rule_min_quantity":
        return own || t("sales:rules.problems.minQuantity", rule);
      case "sales_rule_max_quantity":
        return own || t("sales:rules.problems.maxQuantity", rule);
      case "sales_rule_quantity_multiple":
        return own || t("sales:rules.problems.quantityMultiple", rule);
      case "sales_rule_min_unit_price":
        return own || t("sales:rules.problems.minUnitPrice", rule);
      case "sales_rule_max_discount_percent":
        return own || t("sales:rules.problems.maxDiscount", rule);
      default:
        return null;
    }
  };
}

/** For a PreflightDialog: every problem in words. */
export function useDescribeCustomerProblem() {
  const describe = useCustomerProblem();
  return (problem: PostingProblem) => describe(problem) ?? problem.message;
}

/** A failed write in words. */
export function useCustomerError() {
  const { t } = useTranslation();
  const describe = useDescribeCustomerProblem();
  return (caught: unknown, fallback = t("customers:saveError")) => {
    const preflight = readPreflight(caught);
    return preflight
      ? preflight.problems.map((problem) => describe(problem)).join(" ")
      : errorText(caught, fallback);
  };
}

/**
 * Saves with warn and acknowledge: the preflight dialog shows what the API
 * asks about, every other failure goes to `onError`. Render
 * <PreflightDialog {...dialogProps} describe={…} />.
 */
export function useAskedSave<T>(onError: (caught: unknown) => void) {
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

/** A customer type: free text, with the types in use as suggestions. */
export function CustomerTypeInput({
  workspaceId,
  value,
  onChange,
  id,
  disabled,
  placeholder,
}: {
  workspaceId: string;
  value: string;
  onChange: (value: string) => void;
  id: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  const listId = useId();
  const types = useCustomerTypes(workspaceId);
  return (
    <>
      <Input
        id={id}
        list={listId}
        value={value}
        maxLength={60}
        autoComplete="off"
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <datalist id={listId}>
        {types.data?.types.map(({ type }) => (
          <option key={type} value={type} />
        ))}
      </datalist>
    </>
  );
}
