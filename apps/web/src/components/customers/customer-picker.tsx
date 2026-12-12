import { ChevronsUpDown, Plus } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { selectTriggerVariants } from "@/components/ui/select";
import type { CustomerSummary } from "@/fetchers/customers/customers";
import {
  useCustomer,
  useCustomerOptions,
} from "@/hooks/queries/customers/use-customers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { CustomerFormDialog } from "./customer-form-dialog";

export type CustomerOption = Pick<
  CustomerSummary,
  "id" | "number" | "name" | "status" | "currency"
>;

const NONE: CustomerOption = {
  id: "",
  number: "",
  name: "",
  status: "active",
  currency: "",
};

/**
 * One customer that new documents may go to, found as you type. A chosen one
 * that was turned off since keeps its name. Holds only the id; `onChange`
 * also gets the customer picked.
 */
export function CustomerPicker({
  workspaceId,
  value,
  onChange,
  disabled,
  allowCreate = false,
  noneLabel,
  id,
  label,
  invalid,
  size = "default",
  className,
}: {
  workspaceId: string;
  value: string | null;
  onChange: (
    customerId: string | null,
    customer: CustomerOption | null,
  ) => void;
  disabled?: boolean;
  /** Offers "New customer" to people who may add one. */
  allowCreate?: boolean;
  /** Offers "none" (null) first. */
  noneLabel?: string;
  id?: string;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  invalid?: boolean;
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  const { t } = useTranslation();
  const { canCreateCustomers } = useWorkspacePermission();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const q = useDeferredValue(search.trim());
  const list = useCustomerOptions(
    workspaceId,
    { status: "usable", ...(q ? { q } : {}) },
    open,
  );
  const options: readonly CustomerOption[] = list.data?.customers ?? [];
  const inList = options.find((option) => option.id === value);
  const { data: detail } = useCustomer(workspaceId, inList ? null : value);
  const chosen: CustomerOption | null = inList ?? detail ?? null;
  const items =
    noneLabel !== undefined && !search.trim() ? [NONE, ...options] : options;
  const placeholder = t("customers:picker.placeholder");

  return (
    <>
      <Combobox<CustomerOption>
        items={items}
        // The server did the matching.
        filter={null}
        value={value ? chosen : null}
        disabled={disabled}
        inputValue={search}
        onInputValueChange={setSearch}
        open={open}
        onOpenChange={(next) => {
          if (!next) setSearch("");
          setOpen(next);
        }}
        onValueChange={(next) =>
          next?.id ? onChange(next.id, next) : onChange(null, null)
        }
        isItemEqualToValue={(a, b) => a.id === b.id}
        itemToStringLabel={(option) => option.name}
      >
        <ComboboxTrigger
          id={id}
          aria-label={label}
          aria-invalid={invalid || undefined}
          className={cn(selectTriggerVariants({ size }), "min-w-0", className)}
        >
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              !value && "text-muted-foreground/72",
            )}
          >
            {value
              ? (chosen?.name ?? t("customers:picker.loading"))
              : (noneLabel ?? placeholder)}
          </span>
          <ChevronsUpDown aria-hidden className="-me-1" />
        </ComboboxTrigger>
        <ComboboxPopup
          aria-label={label ?? placeholder}
          // A long name is cut off instead of widening the list.
          className="w-[min(26rem,var(--available-width))]"
        >
          <div className="border-b p-1.5">
            <ComboboxInput
              showTrigger={false}
              placeholder={t("customers:picker.search")}
              aria-label={t("customers:picker.search")}
            />
          </div>
          {list.data ? (
            <>
              <ComboboxEmpty>
                {q
                  ? t("customers:picker.noMatch")
                  : t("customers:picker.empty")}
              </ComboboxEmpty>
              <ComboboxList>
                {(option: CustomerOption) => (
                  <ComboboxItem
                    key={option.id || "none"}
                    value={option}
                    className="grid-cols-[1rem_minmax(0,1fr)] pointer-coarse:min-h-11"
                  >
                    {option.id ? (
                      <CustomerRow customer={option} />
                    ) : (
                      <span className="text-muted-foreground">{noneLabel}</span>
                    )}
                  </ComboboxItem>
                )}
              </ComboboxList>
            </>
          ) : (
            <p
              role={list.isError ? "alert" : "status"}
              className="px-3 py-3 text-muted-foreground text-sm"
            >
              {list.isError
                ? t("customers:picker.error")
                : t("customers:picker.loading")}
            </p>
          )}
          {allowCreate && canCreateCustomers() && (
            <div className="border-t p-1">
              <Button
                type="button"
                variant="ghost"
                className="w-full justify-start gap-2 font-normal"
                onClick={() => {
                  setCreating(search.trim());
                  setOpen(false);
                }}
              >
                <Plus aria-hidden className="size-4 shrink-0" />
                <span className="min-w-0 truncate">
                  {search.trim()
                    ? t("customers:picker.createNamed", { name: search.trim() })
                    : t("customers:new")}
                </span>
              </Button>
            </div>
          )}
        </ComboboxPopup>
      </Combobox>
      {allowCreate && (
        <CustomerFormDialog
          workspaceId={workspaceId}
          initialName={creating ?? ""}
          open={creating !== null}
          onOpenChange={(next) => !next && setCreating(null)}
          onSaved={(customer) => onChange(customer.id, customer)}
        />
      )}
    </>
  );
}

function CustomerRow({ customer }: { customer: CustomerOption }) {
  const { t } = useTranslation();
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{customer.name}</span>
        <span className="truncate font-mono text-[11px] text-muted-foreground">
          {customer.number}
        </span>
      </span>
      {customer.status === "on_hold" && (
        <span className="shrink-0 text-muted-foreground text-xs">
          {t("customers:status.on_hold")}
        </span>
      )}
    </span>
  );
}
