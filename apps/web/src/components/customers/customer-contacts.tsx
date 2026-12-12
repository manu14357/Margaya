import { Mail, MapPin, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import {
  type AddressField,
  useAddressLabels,
} from "@/components/purchasing/supplier-contacts";
import {
  FormError,
  FormField,
  orNull,
  TEXT_LINK,
} from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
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
import { Switch } from "@/components/ui/switch";
import type {
  CustomerAddress,
  CustomerContact,
} from "@/fetchers/customers/customers";
import { useCustomerParts } from "@/hooks/mutations/customers/use-customer-mutations";
import { toast } from "@/lib/toast";
import {
  CONTACT_ROLES,
  useContactRoleLabels,
  useCustomerError,
} from "./customer-ui";

type SectionProps = {
  workspaceId: string;
  customerId: string;
  canEdit: boolean;
};

const ACTION_BUTTON = "text-muted-foreground hover:text-foreground";

/** The pencil and the bin at the end of a row. */
export function RowActions({
  name,
  onEdit,
  onRemove,
}: {
  name: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const edit = t("customers:actions.editNamed", { name });
  const remove = t("customers:actions.removeNamed", { name });
  return (
    <span className="flex shrink-0 items-center">
      <Button
        variant="ghost"
        size="icon-sm"
        className={ACTION_BUTTON}
        aria-label={edit}
        title={edit}
        onClick={onEdit}
      >
        <Pencil aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className={ACTION_BUTTON}
        aria-label={remove}
        title={remove}
        onClick={onRemove}
      >
        <Trash2 aria-hidden />
      </Button>
    </span>
  );
}

export function AddButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button variant="ghost" size="xs" className="gap-1" onClick={onClick}>
      <Plus aria-hidden className="size-3" />
      {children}
    </Button>
  );
}

/** A switch with its sentence; the whole row can be tapped. */
export function SwitchRow({
  id,
  checked,
  onChange,
  disabled,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
    >
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
      {children}
    </label>
  );
}

/** The people at a customer. Documents go to the main one unless changed. */
export function CustomerContactsSection({
  workspaceId,
  customerId,
  canEdit,
  contacts,
}: SectionProps & { contacts: readonly CustomerContact[] }) {
  const { t } = useTranslation();
  const roles = useContactRoleLabels();
  const { deleteContact } = useCustomerParts(workspaceId, customerId);
  const explain = useCustomerError();
  const [editing, setEditing] = useState<CustomerContact | "new" | null>(null);
  const [removing, setRemoving] = useState<CustomerContact | null>(null);

  return (
    <RecordSection
      id={`customer-contacts-${customerId}`}
      title={t("customers:contacts.title")}
      actions={
        canEdit && (
          <AddButton onClick={() => setEditing("new")}>
            {t("customers:contacts.add")}
          </AddButton>
        )
      }
    >
      {contacts.length === 0 ? (
        <SectionEmpty>{t("customers:contacts.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {contacts.map((contact) => (
            <li key={contact.id} className="flex items-start gap-2 px-3 py-2">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-sm">
                  <span className="min-w-0 break-words">{contact.name}</span>
                  {contact.isPrimary && (
                    <Badge variant="outline">
                      {t("customers:contacts.main")}
                    </Badge>
                  )}
                  {contact.role !== "other" && (
                    <span className="font-normal text-muted-foreground text-xs">
                      {roles[contact.role]}
                    </span>
                  )}
                </p>
                {(contact.email || contact.phone) && (
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
                    {contact.email && (
                      <a
                        href={`mailto:${contact.email}`}
                        className={`inline-flex min-w-0 items-center gap-1.5 ${TEXT_LINK}`}
                      >
                        <Mail aria-hidden className="size-3.5 shrink-0" />
                        <span className="min-w-0 break-all">
                          {contact.email}
                        </span>
                      </a>
                    )}
                    {contact.phone && (
                      <a
                        href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`}
                        className={`inline-flex items-center gap-1.5 ${TEXT_LINK}`}
                      >
                        <Phone aria-hidden className="size-3.5 shrink-0" />
                        {contact.phone}
                      </a>
                    )}
                  </p>
                )}
                {contact.notes && (
                  <p className="whitespace-pre-line break-words text-muted-foreground text-xs">
                    {contact.notes}
                  </p>
                )}
              </div>
              {canEdit && (
                <RowActions
                  name={contact.name}
                  onEdit={() => setEditing(contact)}
                  onRemove={() => setRemoving(contact)}
                />
              )}
            </li>
          ))}
        </SectionList>
      )}
      {canEdit && (
        <ContactDialog
          workspaceId={workspaceId}
          customerId={customerId}
          contact={editing === "new" ? null : editing}
          open={editing !== null}
          first={contacts.length === 0}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("customers:contacts.removeHint")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={deleteContact.isPending}
        onConfirm={() =>
          removing &&
          deleteContact.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </RecordSection>
  );
}

const NEW_CONTACT = {
  name: "",
  email: "",
  phone: "",
  role: "other" as CustomerContact["role"],
  notes: "",
  isPrimary: false,
};

export function ContactDialog({
  workspaceId,
  customerId,
  contact,
  open,
  first,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  customerId: string;
  contact: CustomerContact | null;
  open: boolean;
  /** The first contact is the main one anyway. */
  first: boolean;
  onClose: () => void;
  onSaved?: (contact: CustomerContact) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const roles = useContactRoleLabels();
  const { saveContact } = useCustomerParts(workspaceId, customerId);
  const explain = useCustomerError();
  const [draft, setDraft] = useState(NEW_CONTACT);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(
      contact
        ? {
            name: contact.name,
            email: contact.email ?? "",
            phone: contact.phone ?? "",
            role: contact.role,
            notes: contact.notes ?? "",
            isPrimary: contact.isPrimary,
          }
        : NEW_CONTACT,
    );
    setError(null);
  }, [open, contact]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setError(null);
    saveContact.mutate(
      {
        id: contact?.id,
        input: {
          name: draft.name.trim(),
          email: orNull(draft.email),
          phone: orNull(draft.phone),
          role: draft.role,
          notes: orNull(draft.notes),
          ...(draft.isPrimary ? { isPrimary: true } : {}),
        },
      },
      {
        onSuccess: (saved) => {
          onClose();
          onSaved?.(saved);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {contact
                ? t("customers:contacts.editTitle")
                : t("customers:contacts.newTitle")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField id={`${id}-name`} label={t("customers:contacts.name")}>
              <Input
                id={`${id}-name`}
                required
                autoFocus
                maxLength={200}
                value={draft.name}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id={`${id}-email`} label={t("customers:fields.email")}>
                <Input
                  id={`${id}-email`}
                  type="email"
                  maxLength={200}
                  value={draft.email}
                  onChange={(event) =>
                    setDraft({ ...draft, email: event.target.value })
                  }
                />
              </FormField>
              <FormField id={`${id}-phone`} label={t("customers:fields.phone")}>
                <Input
                  id={`${id}-phone`}
                  type="tel"
                  maxLength={60}
                  value={draft.phone}
                  onChange={(event) =>
                    setDraft({ ...draft, phone: event.target.value })
                  }
                />
              </FormField>
            </div>
            <FormField id={`${id}-role`} label={t("customers:contacts.role")}>
              <OptionSelect
                id={`${id}-role`}
                value={draft.role}
                options={CONTACT_ROLES.map((role) => ({
                  value: role,
                  label: roles[role],
                }))}
                onChange={(role) =>
                  setDraft({
                    ...draft,
                    role: (role ?? "other") as CustomerContact["role"],
                  })
                }
              />
            </FormField>
            <FormField id={`${id}-notes`} label={t("customers:fields.notes")}>
              <Input
                id={`${id}-notes`}
                maxLength={500}
                value={draft.notes}
                onChange={(event) =>
                  setDraft({ ...draft, notes: event.target.value })
                }
              />
            </FormField>
            {!first && !contact?.isPrimary && (
              <SwitchRow
                id={`${id}-main`}
                checked={draft.isPrimary}
                onChange={(isPrimary) => setDraft({ ...draft, isPrimary })}
              >
                {t("customers:contacts.makeMain")}
              </SwitchRow>
            )}
            <FormError>{error}</FormError>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={saveContact.isPending}
              disabled={!draft.name.trim()}
            >
              {t("customers:form.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const LINES = [
  "line1",
  "line2",
  "city",
  "region",
  "postalCode",
  "country",
] as const;
type AddressLine = (typeof LINES)[number];

/** An address on one line, without the empty parts. */
export function addressLine(
  address: Record<AddressLine, string | null>,
): string {
  return [
    address.line1,
    address.line2,
    [address.postalCode, address.city].filter(Boolean).join(" "),
    address.region,
    address.country,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Where a customer gets goods and invoices. */
export function CustomerAddressesSection({
  workspaceId,
  customerId,
  canEdit,
  addresses,
}: SectionProps & { addresses: readonly CustomerAddress[] }) {
  const { t } = useTranslation();
  const { deleteAddress } = useCustomerParts(workspaceId, customerId);
  const explain = useCustomerError();
  const [editing, setEditing] = useState<CustomerAddress | "new" | null>(null);
  const [removing, setRemoving] = useState<CustomerAddress | null>(null);

  return (
    <RecordSection
      id={`customer-addresses-${customerId}`}
      title={t("customers:addresses.title")}
      actions={
        canEdit && (
          <AddButton onClick={() => setEditing("new")}>
            {t("customers:addresses.add")}
          </AddButton>
        )
      }
    >
      {addresses.length === 0 ? (
        <SectionEmpty>{t("customers:addresses.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {addresses.map((address) => (
            <li key={address.id} className="flex items-start gap-2 px-3 py-2">
              <MapPin
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
                  <span className="min-w-0 break-words">{address.name}</span>
                  {address.isShipTo && (
                    <Badge variant="outline">
                      {t("customers:addresses.shipTo")}
                    </Badge>
                  )}
                  {address.isBillTo && (
                    <Badge variant="outline">
                      {t("customers:addresses.billTo")}
                    </Badge>
                  )}
                </p>
                <p className="break-words text-muted-foreground text-xs">
                  {addressLine(address) || t("customers:addresses.noLines")}
                </p>
                {address.notes && (
                  <p className="whitespace-pre-line break-words text-muted-foreground text-xs">
                    {address.notes}
                  </p>
                )}
              </div>
              {canEdit && (
                <RowActions
                  name={address.name}
                  onEdit={() => setEditing(address)}
                  onRemove={() => setRemoving(address)}
                />
              )}
            </li>
          ))}
        </SectionList>
      )}
      {canEdit && (
        <AddressDialog
          workspaceId={workspaceId}
          customerId={customerId}
          address={editing === "new" ? null : editing}
          open={editing !== null}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("customers:addresses.removeHint")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={deleteAddress.isPending}
        onConfirm={() =>
          removing &&
          deleteAddress.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </RecordSection>
  );
}

type AddressDraft = Record<AddressLine | "name" | "notes", string> & {
  isShipTo: boolean;
  isBillTo: boolean;
};

const addressDraft = (address: CustomerAddress | null): AddressDraft => ({
  name: address?.name ?? "",
  line1: address?.line1 ?? "",
  line2: address?.line2 ?? "",
  city: address?.city ?? "",
  region: address?.region ?? "",
  postalCode: address?.postalCode ?? "",
  country: address?.country ?? "",
  notes: address?.notes ?? "",
  isShipTo: address?.isShipTo ?? true,
  isBillTo: address?.isBillTo ?? true,
});

const LABEL_OF: Record<AddressLine, AddressField> = {
  line1: "addressLine1",
  line2: "addressLine2",
  city: "city",
  region: "region",
  postalCode: "postalCode",
  country: "country",
};

export function AddressDialog({
  workspaceId,
  customerId,
  address,
  open,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  customerId: string;
  address: CustomerAddress | null;
  open: boolean;
  onClose: () => void;
  onSaved?: (address: CustomerAddress) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useAddressLabels();
  const { saveAddress } = useCustomerParts(workspaceId, customerId);
  const explain = useCustomerError();
  const [draft, setDraft] = useState<AddressDraft>(() => addressDraft(null));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(addressDraft(address));
    setError(null);
  }, [open, address]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setError(null);
    saveAddress.mutate(
      {
        id: address?.id,
        input: {
          name: draft.name.trim(),
          ...Object.fromEntries(
            LINES.map((line) => [line, orNull(draft[line])]),
          ),
          notes: orNull(draft.notes),
          isShipTo: draft.isShipTo,
          isBillTo: draft.isBillTo,
        },
      },
      {
        onSuccess: (saved) => {
          onClose();
          onSaved?.(saved);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  const field = (name: AddressLine) => (
    <FormField id={`${id}-${name}`} label={labels[LABEL_OF[name]]}>
      <Input
        id={`${id}-${name}`}
        maxLength={name === "postalCode" ? 30 : 200}
        value={draft[name]}
        onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
      />
    </FormField>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {address
                ? t("customers:addresses.editTitle")
                : t("customers:addresses.newTitle")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField id={`${id}-name`} label={t("customers:addresses.name")}>
              <Input
                id={`${id}-name`}
                required
                autoFocus
                maxLength={200}
                placeholder={t("customers:addresses.nameExample")}
                value={draft.name}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </FormField>
            {field("line1")}
            {field("line2")}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("postalCode")}
              {field("city")}
              {field("region")}
              {field("country")}
            </div>
            <FormField
              id={`${id}-notes`}
              label={t("customers:fields.notes")}
              hint={t("customers:addresses.notesHint")}
            >
              <Input
                id={`${id}-notes`}
                maxLength={500}
                value={draft.notes}
                onChange={(event) =>
                  setDraft({ ...draft, notes: event.target.value })
                }
              />
            </FormField>
            <div className="space-y-1">
              <SwitchRow
                id={`${id}-ship`}
                checked={draft.isShipTo}
                onChange={(isShipTo) => setDraft({ ...draft, isShipTo })}
              >
                {t("customers:addresses.useShipTo")}
              </SwitchRow>
              <SwitchRow
                id={`${id}-bill`}
                checked={draft.isBillTo}
                onChange={(isBillTo) => setDraft({ ...draft, isBillTo })}
              >
                {t("customers:addresses.useBillTo")}
              </SwitchRow>
            </div>
            <FormError>{error}</FormError>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={saveAddress.isPending}
              disabled={!draft.name.trim()}
            >
              {t("customers:form.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
