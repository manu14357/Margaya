import { useCallback } from "react";
import { useTranslation } from "react-i18next";

// Static i18n keys per catalog family. A family the web build doesn't know
// yet (a newer API) falls back to its key, which is an identifier.

const FAMILY_LABEL_KEYS = {
  project: {
    label: "settings:workspaceWebhooks.families.project.label",
    description: "settings:workspaceWebhooks.families.project.description",
  },
  column: {
    label: "settings:workspaceWebhooks.families.column.label",
    description: "settings:workspaceWebhooks.families.column.description",
  },
  task: {
    label: "settings:workspaceWebhooks.families.task.label",
    description: "settings:workspaceWebhooks.families.task.description",
  },
  comment: {
    label: "settings:workspaceWebhooks.families.comment.label",
    description: "settings:workspaceWebhooks.families.comment.description",
  },
  reaction: {
    label: "settings:workspaceWebhooks.families.reaction.label",
    description: "settings:workspaceWebhooks.families.reaction.description",
  },
  time_entry: {
    label: "settings:workspaceWebhooks.families.time_entry.label",
    description: "settings:workspaceWebhooks.families.time_entry.description",
  },
  cycle: {
    label: "settings:workspaceWebhooks.families.cycle.label",
    description: "settings:workspaceWebhooks.families.cycle.description",
  },
  module: {
    label: "settings:workspaceWebhooks.families.module.label",
    description: "settings:workspaceWebhooks.families.module.description",
  },
  page: {
    label: "settings:workspaceWebhooks.families.page.label",
    description: "settings:workspaceWebhooks.families.page.description",
  },
  view: {
    label: "settings:workspaceWebhooks.families.view.label",
    description: "settings:workspaceWebhooks.families.view.description",
  },
  intake: {
    label: "settings:workspaceWebhooks.families.intake.label",
    description: "settings:workspaceWebhooks.families.intake.description",
  },
  estimate: {
    label: "settings:workspaceWebhooks.families.estimate.label",
    description: "settings:workspaceWebhooks.families.estimate.description",
  },
  inspection: {
    label: "quality:webhookFamilies.inspection.label",
    description: "quality:webhookFamilies.inspection.description",
  },
  quality: {
    label: "quality:webhookFamilies.quality.label",
    description: "quality:webhookFamilies.quality.description",
  },
  change_request: {
    label: "changeRequests:webhookFamily.label",
    description: "changeRequests:webhookFamily.description",
  },
  lot: {
    label: "lots:list.webhookFamily.label",
    description: "lots:list.webhookFamily.description",
  },
  work_order: {
    label: "production:orders.webhookFamily.label",
    description: "production:orders.webhookFamily.description",
  },
  customer: {
    label: "customers:webhookFamily.label",
    description: "customers:webhookFamily.description",
  },
  sales_opportunity: {
    label: "sales:pipeline.webhookFamily.label",
    description: "sales:pipeline.webhookFamily.description",
  },
  sales_quote: {
    label: "sales:quotes.webhookFamily.label",
    description: "sales:quotes.webhookFamily.description",
  },
  sales_order: {
    label: "sales:orders.webhookFamily.label",
    description: "sales:orders.webhookFamily.description",
  },
  sales_invoice: {
    label: "sales:invoices.webhookFamily.label",
    description: "sales:invoices.webhookFamily.description",
  },
  service_unit: {
    label: "service:units.webhookFamily.label",
    description: "service:units.webhookFamily.description",
  },
  service_return: {
    label: "service:returns.webhookFamily.label",
    description: "service:returns.webhookFamily.description",
  },
  work_instruction: {
    label: "production:instructions.webhookFamily.label",
    description: "production:instructions.webhookFamily.description",
  },
  person: {
    label: "people:people.webhookFamilies.person.label",
    description: "people:people.webhookFamilies.person.description",
  },
  member_absence: {
    label: "people:people.webhookFamilies.absence.label",
    description: "people:people.webhookFamilies.absence.description",
  },
  member_skill: {
    label: "people:people.webhookFamilies.skill.label",
    description: "people:people.webhookFamilies.skill.description",
  },
  purchase_order: {
    label: "purchasing:orders.webhookFamily.label",
    description: "purchasing:orders.webhookFamily.description",
  },
  supplier: {
    label: "purchasing:suppliers.webhookFamily.label",
    description: "purchasing:suppliers.webhookFamily.description",
  },
  item: {
    label: "items:webhookFamily.label",
    description: "items:webhookFamily.description",
  },
  stock: {
    label: "inventory:webhookFamily.label",
    description: "inventory:webhookFamily.description",
  },
  record: {
    label: "records:webhookFamily.label",
    description: "records:webhookFamily.description",
  },
  maintenance: {
    label: "maintenance:webhookFamily.label",
    description: "maintenance:webhookFamily.description",
  },
  supplier_bill: {
    label: "purchasing:bills.webhookFamily.label",
    description: "purchasing:bills.webhookFamily.description",
  },
} as const;

type FamilyKey = keyof typeof FAMILY_LABEL_KEYS;

/** Translates a family's label and description, or shows its raw key. */
export function useFamilyText() {
  const { t } = useTranslation();
  return useCallback(
    (family: string) => {
      if (!Object.hasOwn(FAMILY_LABEL_KEYS, family)) {
        return { label: family, description: "" };
      }
      const keys = FAMILY_LABEL_KEYS[family as FamilyKey];
      return { label: t(keys.label), description: t(keys.description) };
    },
    [t],
  );
}
