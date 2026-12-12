// Static keys per record type (the i18n check reads them literally). A new
// record type with approval policies adds its two keys here.
export const RECORD_TYPE_LABELS: Record<string, string> = {
  change_request: "approvalPolicies:recordTypes.change_request",
  purchase_order: "approvalPolicies:recordTypes.purchase_order",
  sales_order: "sales:orders.approvalPolicy.name",
  supplier: "approvalPolicies:recordTypes.supplier",
  inventory_count: "inventory:counts.approvalType",
  inventory_adjustment: "inventory:documents.approvalPolicy.name",
};

export const RECORD_TYPE_DESCRIPTIONS: Record<string, string> = {
  change_request: "approvalPolicies:recordTypeDescriptions.change_request",
  purchase_order: "approvalPolicies:recordTypeDescriptions.purchase_order",
  sales_order: "sales:orders.approvalPolicy.description",
  supplier: "approvalPolicies:recordTypeDescriptions.supplier",
  inventory_count: "inventory:counts.approvalTypeDescription",
  inventory_adjustment: "inventory:documents.approvalPolicy.description",
};
