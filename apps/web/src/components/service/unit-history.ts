import { useTranslation } from "react-i18next";
import { useDay } from "@/components/purchasing/quote-ui";
import type { UnitStatus } from "@/fetchers/service/units";
import { useUnitStatusLabels } from "./unit-ui";

type Change = { from?: unknown; to?: unknown };

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";
const change = (value: unknown): Change =>
  typeof value === "object" && value !== null ? (value as Change) : {};

/** How the shared history tells what happened to a unit, owners included. */
export function useUnitHistory() {
  const { t } = useTranslation();
  const day = useDay();
  const statuses = useUnitStatusLabels();
  const statusOf = (value: unknown) =>
    statuses[text(value) as UnitStatus] ?? text(value);
  const why = (said: string, reason: string) =>
    reason ? t("service:history.why", { said, reason }) : said;

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const customer = change(changes.customer);
    const [from, to] = [text(customer.from), text(customer.to)];
    const shipment = text(changes.shipment);
    switch (action) {
      case "created":
        return changes.imported
          ? t("service:units.history.imported")
          : t("service:units.history.created");
      case "moved": {
        const said = t("service:units.history.moved", {
          from,
          to,
          date: changes.movedOn ? day(text(changes.movedOn)) : "",
        });
        return why(
          changes.warrantyRestarted
            ? t("service:units.history.warrantyRestarted", { said })
            : said,
          text(changes.note),
        );
      }
      case "shipped":
        return from && from !== to
          ? t("service:units.history.shippedFrom", { shipment, from, to })
          : t("service:units.history.shipped", { shipment, to });
      case "shipment_reversed":
        return to
          ? t("service:units.history.shipmentReversedTo", { shipment, to })
          : t("service:units.history.shipmentReversed", { shipment });
      case "asset_linked":
        return t("service:units.history.assetLinked", {
          asset: text(changes.asset),
        });
      case "asset_unlinked":
        return t("service:units.history.assetUnlinked", {
          asset: text(changes.asset),
        });
      case "plan_created":
        return t("service:plans.history.created", { plan: text(changes.plan) });
      case "plan_changed":
        return t("service:plans.history.changed", { plan: text(changes.plan) });
      case "plan_deleted":
        return t("service:plans.history.deleted", { plan: text(changes.plan) });
      case "plan_job_created":
        return t("service:plans.history.jobCreated", {
          plan: text(changes.plan),
          job: text(changes.job),
        });
      case "meter_read":
        return t("service:plans.history.meterRead", {
          hours: text(changes.hours),
          date: changes.day ? day(text(changes.day)) : "",
        });
      default:
        return null;
    }
  };
  const fields: Record<string, string> = {
    name: t("service:units.fields.name"),
    serialNumber: t("service:units.fields.serialNumber"),
    item: t("service:units.fields.item"),
    site: t("service:units.fields.address"),
    shippedOn: t("service:units.fields.shippedOn"),
    labourWarrantyEnds: t("service:units.fields.labourWarranty"),
    partsWarrantyEnds: t("service:units.fields.partsWarranty"),
    notes: t("service:units.fields.notes"),
    reason: t("service:units.retire.reason"),
  };
  const describeField = (field: string) => fields[field] ?? null;
  const DAYS = ["shippedOn", "labourWarrantyEnds", "partsWarrantyEnds"];
  // The shared history tells a status change; only the words are ours.
  const describeValue = (field: string, value: string) => {
    if (field === "status") return statusOf(value) || null;
    return DAYS.includes(field) && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? day(value)
      : null;
  };
  return { describeAction, describeField, describeValue };
}
