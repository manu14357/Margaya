import { Mail, MapPin, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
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
  SupplierContact,
  SupplierLocation,
} from "@/fetchers/purchasing/suppliers";
import { useSupplierParts } from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { usePortalAccounts } from "@/hooks/queries/purchasing/use-supplier-portal";
import { toast } from "@/lib/toast";
import {
  FormError,
  FormField,
  orNull,
  TEXT_LINK,
  usePurchasingError,
} from "./supplier-ui";

type SectionProps = {
  workspaceId: string;
  supplierId: string;
  canEdit: boolean;
};

const ACTION_BUTTON = "text-muted-foreground hover:text-foreground";

function RowActions({
  name,
  onEdit,
  onRemove,
}: {
  name: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const edit = t("purchasing:suppliers.contacts.editNamed", { name });
  const remove = t("purchasing:suppliers.contacts.removeNamed", { name });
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

/** The people at a supplier. The main one is who orders are addressed to. */
export function SupplierContactsSection({
  workspaceId,
  supplierId,
  canEdit,
  contacts,
}: SectionProps & { contacts: readonly SupplierContact[] }) {
  const { t } = useTranslation();
  const parts = useSupplierParts(workspaceId, supplierId);
  const explain = usePurchasingError();
  const [editing, setEditing] = useState<SupplierContact | "new" | null>(null);
  const [removing, setRemoving] = useState<SupplierContact | null>(null);

  return (
    <RecordSection
      id={`supplier-contacts-${supplierId}`}
      title={t("purchasing:suppliers.contacts.title")}
      actions={
        canEdit && (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setEditing("new")}
          >
            <Plus aria-hidden className="size-3" />
            {t("purchasing:suppliers.contacts.add")}
          </Button>
        )
      }
    >
      {contacts.length === 0 ? (
        <SectionEmpty>{t("purchasing:suppliers.contacts.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {contacts.map((contact) => (
            <li key={contact.id} className="flex items-start gap-2 px-3 py-2">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-sm">
                  <span className="min-w-0 break-words">{contact.name}</span>
                  {contact.isDefault && (
                    <Badge variant="outline">
                      {t("purchasing:suppliers.contacts.main")}
                    </Badge>
                  )}
                  {contact.role && (
                    <span className="font-normal text-muted-foreground text-xs">
                      {contact.role}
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
          supplierId={supplierId}
          contact={editing === "new" ? null : editing}
          open={editing !== null}
          first={contacts.length === 0}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("purchasing:suppliers.contacts.removeHint")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={parts.deleteContact.isPending}
        onConfirm={() =>
          removing &&
          parts.deleteContact.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </RecordSection>
  );
}

function ContactDialog({
  workspaceId,
  supplierId,
  contact,
  open,
  first,
  onClose,
}: {
  workspaceId: string;
  supplierId: string;
  contact: SupplierContact | null;
  open: boolean;
  /** The first contact is the main one anyway. */
  first: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { saveContact } = useSupplierParts(workspaceId, supplierId);
  const explain = usePurchasingError();
  const portal = usePortalAccounts(
    workspaceId,
    supplierId,
    open && contact !== null,
  );
  const signsIn = portal.data?.accounts.some(
    (account) =>
      account.contactId === contact?.id && account.status !== "disabled",
  );
  const [draft, setDraft] = useState({
    name: "",
    email: "",
    phone: "",
    role: "",
    isDefault: false,
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft({
      name: contact?.name ?? "",
      email: contact?.email ?? "",
      phone: contact?.phone ?? "",
      role: contact?.role ?? "",
      isDefault: contact?.isDefault ?? false,
    });
    setError(null);
  }, [open, contact]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    saveContact.mutate(
      {
        id: contact?.id,
        input: {
          name: draft.name.trim(),
          email: orNull(draft.email),
          phone: orNull(draft.phone),
          role: orNull(draft.role),
          ...(draft.isDefault ? { isDefault: true } : {}),
        },
      },
      { onSuccess: onClose, onError: (caught) => setError(explain(caught)) },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {contact
                ? t("purchasing:suppliers.contacts.editTitle")
                : t("purchasing:suppliers.contacts.newTitle")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField
              id={`${id}-name`}
              label={t("purchasing:suppliers.contacts.name")}
            >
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
              <FormField
                id={`${id}-email`}
                label={t("purchasing:suppliers.fields.email")}
                hint={
                  signsIn && t("purchasing:suppliers.contacts.portalEmailHint")
                }
              >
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
              <FormField
                id={`${id}-phone`}
                label={t("purchasing:suppliers.fields.phone")}
              >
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
            <FormField
              id={`${id}-role`}
              label={t("purchasing:suppliers.contacts.role")}
            >
              <Input
                id={`${id}-role`}
                maxLength={100}
                placeholder={t("purchasing:suppliers.contacts.roleExample")}
                value={draft.role}
                onChange={(event) =>
                  setDraft({ ...draft, role: event.target.value })
                }
              />
            </FormField>
            {!first && !contact?.isDefault && (
              <label
                htmlFor={`${id}-main`}
                className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
              >
                <Switch
                  id={`${id}-main`}
                  checked={draft.isDefault}
                  onCheckedChange={(isDefault) =>
                    setDraft({ ...draft, isDefault })
                  }
                />
                {t("purchasing:suppliers.contacts.makeMain")}
              </label>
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
              {t("purchasing:suppliers.form.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const ADDRESS_FIELDS = [
  "addressLine1",
  "addressLine2",
  "city",
  "region",
  "postalCode",
  "country",
] as const;
export type AddressField = (typeof ADDRESS_FIELDS)[number];

/** An address's lines, without the empty parts. */
export function addressText(
  address: Record<AddressField, string | null>,
): string {
  return [
    address.addressLine1,
    address.addressLine2,
    [address.postalCode, address.city].filter(Boolean).join(" "),
    address.region,
    address.country,
  ]
    .filter(Boolean)
    .join(", ");
}

export function useAddressLabels(): Record<AddressField, string> {
  const { t } = useTranslation();
  return {
    addressLine1: t("companyProfile:fields.addressLine1"),
    addressLine2: t("companyProfile:fields.addressLine2"),
    city: t("companyProfile:fields.city"),
    region: t("companyProfile:fields.region"),
    postalCode: t("companyProfile:fields.postalCode"),
    country: t("companyProfile:fields.country"),
  };
}

/** Where a supplier is. The main address is printed on orders. */
export function SupplierLocationsSection({
  workspaceId,
  supplierId,
  canEdit,
  locations,
}: SectionProps & { locations: readonly SupplierLocation[] }) {
  const { t } = useTranslation();
  const parts = useSupplierParts(workspaceId, supplierId);
  const explain = usePurchasingError();
  const [editing, setEditing] = useState<SupplierLocation | "new" | null>(null);
  const [removing, setRemoving] = useState<SupplierLocation | null>(null);

  return (
    <RecordSection
      id={`supplier-locations-${supplierId}`}
      title={t("purchasing:suppliers.locations.title")}
      actions={
        canEdit && (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setEditing("new")}
          >
            <Plus aria-hidden className="size-3" />
            {t("purchasing:suppliers.locations.add")}
          </Button>
        )
      }
    >
      {locations.length === 0 ? (
        <SectionEmpty>{t("purchasing:suppliers.locations.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {locations.map((location) => (
            <li key={location.id} className="flex items-start gap-2 px-3 py-2">
              <MapPin
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
                  <span className="min-w-0 break-words">{location.name}</span>
                  {location.isDefault && (
                    <Badge variant="outline">
                      {t("purchasing:suppliers.contacts.main")}
                    </Badge>
                  )}
                </p>
                <p className="break-words text-muted-foreground text-xs">
                  {addressText(location) ||
                    t("purchasing:suppliers.locations.noLines")}
                </p>
              </div>
              {canEdit && (
                <RowActions
                  name={location.name}
                  onEdit={() => setEditing(location)}
                  onRemove={() => setRemoving(location)}
                />
              )}
            </li>
          ))}
        </SectionList>
      )}
      {canEdit && (
        <LocationDialog
          workspaceId={workspaceId}
          supplierId={supplierId}
          location={editing === "new" ? null : editing}
          open={editing !== null}
          first={locations.length === 0}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("purchasing:suppliers.locations.removeHint")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={parts.deleteLocation.isPending}
        onConfirm={() =>
          removing &&
          parts.deleteLocation.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </RecordSection>
  );
}

type LocationDraft = Record<AddressField | "name", string> & {
  isDefault: boolean;
};

function LocationDialog({
  workspaceId,
  supplierId,
  location,
  open,
  first,
  onClose,
}: {
  workspaceId: string;
  supplierId: string;
  location: SupplierLocation | null;
  open: boolean;
  first: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useAddressLabels();
  const { saveLocation } = useSupplierParts(workspaceId, supplierId);
  const explain = usePurchasingError();
  const [draft, setDraft] = useState<LocationDraft>(() => locationDraft(null));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(locationDraft(location));
    setError(null);
  }, [open, location]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    saveLocation.mutate(
      {
        id: location?.id,
        input: {
          name: draft.name.trim(),
          addressLine1: orNull(draft.addressLine1),
          addressLine2: orNull(draft.addressLine2),
          city: orNull(draft.city),
          region: orNull(draft.region),
          postalCode: orNull(draft.postalCode),
          country: orNull(draft.country),
          ...(draft.isDefault ? { isDefault: true } : {}),
        },
      },
      { onSuccess: onClose, onError: (caught) => setError(explain(caught)) },
    );
  };

  const field = (name: AddressField, className?: string) => (
    <FormField id={`${id}-${name}`} label={labels[name]} className={className}>
      <Input
        id={`${id}-${name}`}
        maxLength={name === "postalCode" ? 30 : 100}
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
              {location
                ? t("purchasing:suppliers.locations.editTitle")
                : t("purchasing:suppliers.locations.newTitle")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField
              id={`${id}-name`}
              label={t("purchasing:suppliers.locations.name")}
            >
              <Input
                id={`${id}-name`}
                required
                autoFocus
                maxLength={200}
                placeholder={t("purchasing:suppliers.locations.nameExample")}
                value={draft.name}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </FormField>
            {field("addressLine1")}
            {field("addressLine2")}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("postalCode")}
              {field("city")}
              {field("region")}
              {field("country")}
            </div>
            {!first && !location?.isDefault && (
              <label
                htmlFor={`${id}-main`}
                className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
              >
                <Switch
                  id={`${id}-main`}
                  checked={draft.isDefault}
                  onCheckedChange={(isDefault) =>
                    setDraft({ ...draft, isDefault })
                  }
                />
                {t("purchasing:suppliers.locations.makeMain")}
              </label>
            )}
            <FormError>{error}</FormError>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={saveLocation.isPending}
              disabled={!draft.name.trim()}
            >
              {t("purchasing:suppliers.form.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function locationDraft(location: SupplierLocation | null): LocationDraft {
  return {
    name: location?.name ?? "",
    addressLine1: location?.addressLine1 ?? "",
    addressLine2: location?.addressLine2 ?? "",
    city: location?.city ?? "",
    region: location?.region ?? "",
    postalCode: location?.postalCode ?? "",
    country: location?.country ?? "",
    isDefault: location?.isDefault ?? false,
  };
}
