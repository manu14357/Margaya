import type { AppKey } from "@margaya/apps";

// The record kinds a workspace can ask signatures for, each with the app it
// belongs to (the settings page lists a kind only while its app is on). A
// lane that adds a signing step adds its kind here, with one line.

export const SIGNATURE_KINDS = {
  change_request: { appKey: "items" },
  work_instruction: { appKey: "production" },
  controlled_document: { appKey: "quality" },
  inspection_review: { appKey: "quality" },
  supplier_bill: { appKey: "purchasing" },
  quality_issue_close: { appKey: "quality" },
  quality_disposition: { appKey: "quality" },
  calibration_record: { appKey: "quality" },
  inspection_decision: { appKey: "quality" },
} as const satisfies Record<string, { appKey: AppKey }>;

export type SignatureKind = keyof typeof SIGNATURE_KINDS;

export const SIGNATURE_KIND_KEYS = Object.keys(
  SIGNATURE_KINDS,
) as SignatureKind[];

export function isSignatureKind(value: string): value is SignatureKind {
  return Object.hasOwn(SIGNATURE_KINDS, value);
}
