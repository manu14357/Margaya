import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { useCustomer } from "@/hooks/queries/customers/use-customers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { AddressDialog, addressLine, ContactDialog } from "./customer-contacts";

// The parts of a customer that documents, jobs and units point at.

type PartSelectProps = {
  workspaceId: string;
  /** Null while no customer is chosen: the select is off. */
  customerId: string | null;
  value: string | null;
  onChange: (id: string | null) => void;
  id?: string;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  disabled?: boolean;
  className?: string;
};

/** Who at the customer. One that is missing can be added on the spot. */
export function ContactSelect({
  workspaceId,
  customerId,
  value,
  onChange,
  id,
  label,
  disabled,
  className,
}: PartSelectProps) {
  const { t } = useTranslation();
  const customer = useCustomer(workspaceId, customerId);
  const contacts = customer.data?.contacts ?? [];
  const [adding, setAdding] = useState(false);
  return (
    <SelectWithAdd
      customerId={customerId}
      disabled={disabled}
      addLabel={t("customers:contacts.add")}
      onAdd={() => setAdding(true)}
      className={className}
      select={
        <OptionSelect
          id={id}
          label={label}
          value={value}
          disabled={disabled || !customer.data}
          noneLabel={t("customers:contacts.none")}
          options={contacts.map((contact) => ({
            value: contact.id,
            label: contact.name,
          }))}
          onChange={onChange}
        />
      }
    >
      {customerId && (
        <ContactDialog
          workspaceId={workspaceId}
          customerId={customerId}
          contact={null}
          open={adding}
          first={contacts.length === 0}
          onClose={() => setAdding(false)}
          onSaved={(contact) => onChange(contact.id)}
        />
      )}
    </SelectWithAdd>
  );
}

/** One of the customer's addresses; `kind` keeps to the fitting ones. */
export function AddressSelect({
  workspaceId,
  customerId,
  value,
  onChange,
  kind,
  id,
  label,
  disabled,
  className,
}: PartSelectProps & { kind?: "ship_to" | "bill_to" }) {
  const { t } = useTranslation();
  const customer = useCustomer(workspaceId, customerId);
  const addresses = (customer.data?.addresses ?? []).filter(
    (address) =>
      // The one a document already names stays, whatever it is for now.
      address.id === value ||
      !kind ||
      (kind === "ship_to" ? address.isShipTo : address.isBillTo),
  );
  const chosen = addresses.find((address) => address.id === value);
  const [adding, setAdding] = useState(false);
  return (
    <div className="min-w-0 space-y-1">
      <SelectWithAdd
        customerId={customerId}
        disabled={disabled}
        addLabel={t("customers:addresses.add")}
        onAdd={() => setAdding(true)}
        className={className}
        select={
          <OptionSelect
            id={id}
            label={label}
            value={value}
            disabled={disabled || !customer.data}
            noneLabel={t("customers:addresses.none")}
            options={addresses.map((address) => ({
              value: address.id,
              label: address.name,
            }))}
            onChange={onChange}
          />
        }
      >
        {customerId && (
          <AddressDialog
            workspaceId={workspaceId}
            customerId={customerId}
            address={null}
            open={adding}
            onClose={() => setAdding(false)}
            onSaved={(address) => onChange(address.id)}
          />
        )}
      </SelectWithAdd>
      {chosen && addressLine(chosen) && (
        <p className="break-words text-muted-foreground text-xs">
          {addressLine(chosen)}
        </p>
      )}
    </div>
  );
}

function SelectWithAdd({
  customerId,
  disabled,
  addLabel,
  onAdd,
  className,
  select,
  children,
}: {
  customerId: string | null;
  disabled?: boolean;
  addLabel: string;
  onAdd: () => void;
  className?: string;
  select: ReactNode;
  children: ReactNode;
}) {
  const { canUpdateCustomers } = useWorkspacePermission();
  const canAdd = canUpdateCustomers() && !disabled && customerId !== null;
  return (
    <div className={cn("flex min-w-0 items-center gap-1", className)}>
      <div className="min-w-0 flex-1">{select}</div>
      {canAdd && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0 text-muted-foreground"
          aria-label={addLabel}
          title={addLabel}
          onClick={onAdd}
        >
          <Plus aria-hidden />
        </Button>
      )}
      {canAdd && children}
    </div>
  );
}

/** The app whose page a customer opens on. */
export type CustomerApp = "sales" | "service";

export const customerTo = (app: CustomerApp) =>
  app === "sales"
    ? "/dashboard/workspace/$workspaceId/sales/customers/$customerId"
    : "/dashboard/workspace/$workspaceId/service/customers/$customerId";

/** The link a list row turns into its whole surface. */
export const customerLink = (
  app: CustomerApp,
  workspaceId: string,
  customerId: string,
): ReactElement<{ className?: string; children?: ReactNode }> => (
  <Link to={customerTo(app)} params={{ workspaceId, customerId }} />
);

/** A customer's name, linked to its page for people who may open it. */
export function CustomerLink({
  workspaceId,
  customerId,
  name,
  app,
  className,
}: {
  workspaceId: string;
  customerId: string;
  name: string;
  app: CustomerApp;
  className?: string;
}) {
  const { canReadCustomers } = useWorkspacePermission();
  if (!canReadCustomers()) return <span className={className}>{name}</span>;
  return (
    <Link
      to={customerTo(app)}
      params={{ workspaceId, customerId }}
      className={cn(
        "rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {name}
    </Link>
  );
}
