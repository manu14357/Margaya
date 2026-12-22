import { useTranslation } from "react-i18next";
import { displayValue, fieldChanges } from "@/lib/app-record/history";

/** A customer field's name, for history and the import report. */
export function useCustomerFieldName() {
  const { t } = useTranslation();
  return (field: string): string | null => {
    switch (field) {
      case "name":
        return t("customers:fields.name");
      case "status":
        return t("customers:fields.status");
      case "type":
        return t("customers:fields.type");
      case "owner":
      case "ownerId":
        return t("customers:fields.owner");
      case "currency":
        return t("customers:fields.currency");
      case "email":
        return t("customers:fields.email");
      case "phone":
        return t("customers:fields.phone");
      case "website":
        return t("customers:fields.website");
      case "paymentTerms":
        return t("customers:fields.paymentTerms");
      case "paymentDays":
        return t("customers:fields.paymentDays");
      case "shippingMethod":
        return t("purchasing:shipping.method");
      case "incoterm":
        return t("purchasing:shipping.incoterm");
      case "carrier":
        return t("purchasing:shipping.carrier");
      case "priceList":
      case "priceListId":
        return t("customers:fields.priceList");
      case "taxId":
        return t("customers:fields.taxId");
      case "taxPercent":
        return t("customers:fields.taxPercent");
      case "externalRef":
        return t("customers:fields.externalRef");
      case "notes":
        return t("customers:fields.notes");
      case "contact":
        return t("customers:fields.contact");
      case "address":
        return t("customers:addresses.title");
      case "partNumber":
        return t("customers:parts.number");
      case "note":
        return t("customers:status.reason");
      default:
        return null;
    }
  };
}

/** What happened, in the customer's history. */
export function useCustomerHistoryAction() {
  const { t } = useTranslation();
  return (action: string, changes: Record<string, unknown>): string | null => {
    const name = displayValue(changes.name);
    const item = displayValue(changes.item);
    const file = displayValue(changes.file);
    switch (action) {
      case "contact_added":
        return t("customers:history.contactAdded", { name });
      case "contact_updated":
        return t("customers:history.contactUpdated", { name });
      case "contact_removed":
        return t("customers:history.contactRemoved", { name });
      case "address_added":
        return t("customers:history.addressAdded", { name });
      case "address_updated":
        return t("customers:history.addressUpdated", { name });
      case "address_removed":
        return t("customers:history.addressRemoved", { name });
      case "part_number_set": {
        const number = fieldChanges(changes).find(
          ({ field }) => field === "partNumber",
        )?.to;
        return t("customers:history.partNumberSet", { item, number });
      }
      case "part_number_removed":
        return t("customers:history.partNumberRemoved", { item });
      case "file_shared":
        return t("customers:history.fileShared", { file });
      case "file_unshared":
        return t("customers:history.fileUnshared", { file });
      default:
        return null;
    }
  };
}

/** A warning someone went past, in the history. */
export function useCustomerWarning() {
  const { t } = useTranslation();
  return (code: string): string | null =>
    code === "customer_similar" ? t("customers:history.warnSimilar") : null;
}
