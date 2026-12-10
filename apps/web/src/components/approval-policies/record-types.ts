// Static keys per record type (the i18n check reads them literally). A new
// record type with approval policies adds its two keys here.
export const RECORD_TYPE_LABELS: Record<string, string> = {
  change_request: "approvalPolicies:recordTypes.change_request",
};

export const RECORD_TYPE_DESCRIPTIONS: Record<string, string> = {
  change_request: "approvalPolicies:recordTypeDescriptions.change_request",
};
