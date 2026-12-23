import { useTranslation } from "react-i18next";
import { displayValue } from "@/lib/app-record/history";

/** A supplier field's name, for history, the import report and forms. */
export function useSupplierFieldName() {
  const { t } = useTranslation();
  return (field: string): string | null => {
    switch (field) {
      case "name":
        return t("purchasing:suppliers.fields.name");
      case "status":
        return t("purchasing:suppliers.fields.status");
      case "stage":
        return t("purchasing:suppliers.fields.stage");
      case "currency":
        return t("purchasing:suppliers.fields.currency");
      case "email":
        return t("purchasing:suppliers.fields.email");
      case "phone":
        return t("purchasing:suppliers.fields.phone");
      case "website":
        return t("purchasing:suppliers.fields.website");
      case "paymentTerms":
        return t("purchasing:suppliers.fields.paymentTerms");
      case "leadTimeDays":
        return t("purchasing:suppliers.fields.leadTimeDays");
      case "shippingMethod":
        return t("purchasing:shipping.method");
      case "incoterm":
        return t("purchasing:shipping.incoterm");
      case "carrier":
        return t("purchasing:shipping.carrier");
      case "accountNumber":
        return t("purchasing:suppliers.fields.accountNumber");
      case "taxId":
        return t("purchasing:suppliers.fields.taxId");
      case "externalRef":
        return t("purchasing:suppliers.fields.externalRef");
      case "notes":
        return t("purchasing:suppliers.fields.notes");
      case "contact":
        return t("purchasing:suppliers.fields.contact");
      case "address":
        return t("purchasing:suppliers.fields.address");
      case "note":
        return t("purchasing:suppliers.approval.note");
      default:
        return null;
    }
  };
}

export function useSupplierFieldLabel() {
  const name = useSupplierFieldName();
  return (field: string) => name(field) ?? field;
}

/** What happened, in the supplier's history. Prices are never in it. */
export function useSupplierHistoryAction() {
  const { t } = useTranslation();
  return (action: string, changes: Record<string, unknown>): string | null => {
    const name = displayValue(changes.name);
    const item = displayValue(changes.item);
    switch (action) {
      case "approved":
        return t("purchasing:suppliers.history.approved");
      case "approval_removed":
        return t("purchasing:suppliers.history.approvalRemoved");
      case "contact_added":
        return t("purchasing:suppliers.history.contactAdded", { name });
      case "contact_updated":
        return t("purchasing:suppliers.history.contactUpdated", { name });
      case "contact_removed":
        return t("purchasing:suppliers.history.contactRemoved", { name });
      case "location_added":
        return t("purchasing:suppliers.history.addressAdded", { name });
      case "location_updated":
        return t("purchasing:suppliers.history.addressUpdated", { name });
      case "location_removed":
        return t("purchasing:suppliers.history.addressRemoved", { name });
      case "item_added":
        return t("purchasing:suppliers.history.itemAdded", { item });
      case "item_updated":
        return t("purchasing:suppliers.history.itemUpdated", { item });
      case "item_removed":
        return t("purchasing:suppliers.history.itemRemoved", { item });
      case "items_imported":
        return t("purchasing:suppliers.history.itemsImported", {
          added: displayValue(changes.added),
          updated: displayValue(changes.updated),
        });
      case "prices_changed":
      case "price_saved":
        return t("purchasing:suppliers.history.pricesChanged", { item });
      default:
        return null;
    }
  };
}
