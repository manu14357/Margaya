import { errorCode } from "@/lib/ai/schedules";
import { HttpError } from "@/lib/http-error";
import { isPasskeyCancel } from "@/lib/webauthn";

// The refusals of a signing step (apps/api/src/signature/service.ts), as
// i18n keys. null: the error is not about the signature.
const KEYS: Record<string, string> = {
  SIGNATURE_INVALID: "signatures:errors.invalid",
  SIGNATURE_REQUIRED: "signatures:errors.required",
  SIGNATURE_MEANING: "signatures:errors.meaning",
  SIGNATURE_NO_PASSWORD: "signatures:errors.noPassword",
  SIGNATURE_SESSION_REQUIRED: "signatures:errors.sessionRequired",
  SIGNATURE_PASSKEY_INVALID: "signatures:errors.passkeyInvalid",
  SIGNATURE_NO_PASSKEY: "signatures:errors.noPasskey",
};

export function signatureErrorKey(error: unknown): string | null {
  if (isPasskeyCancel(error)) return "signatures:errors.passkeyCancelled";
  if (error instanceof HttpError && error.status === 429) {
    return "signatures:errors.tooMany";
  }
  const code = errorCode(error);
  return (code && KEYS[code]) || null;
}
