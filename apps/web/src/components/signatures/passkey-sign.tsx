import { KeyRound } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  createSignaturePasskeyChallenge,
  type SignaturePasskeyAnswer,
} from "@/fetchers/signature/signature";
import usePasskeys from "@/hooks/queries/user/use-passkeys";
import { askForPasskey, passkeysSupported } from "@/lib/webauthn";

/**
 * Signs with one of the person's passkeys: asks the API for a challenge,
 * lets the browser have the passkey sign it (PIN, fingerprint or face) and
 * returns the answer for the step's `signature.passkey`.
 */
export async function signWithPasskey(): Promise<SignaturePasskeyAnswer> {
  const options = await createSignaturePasskeyChallenge();
  const answer = await askForPasskey(options);
  // The browser's extension results are a typed object without an index
  // signature; the API takes them as a plain record of what came back.
  const clientExtensionResults: Record<string, unknown> = Object.fromEntries(
    Object.entries(answer.clientExtensionResults ?? {}),
  );
  return { ...answer, clientExtensionResults, type: "public-key" };
}

/** Whether to offer passkey signing: the browser can, and the person has one. */
export function usePasskeySigning() {
  const supported = typeof window !== "undefined" && passkeysSupported();
  const passkeys = usePasskeys(supported);
  return supported && (passkeys.data?.length ?? 0) > 0;
}

/**
 * The "Sign with a passkey" button of a signing step. `onAnswer` gets the
 * passkey's answer; a closed prompt or a refused challenge goes to
 * `onError` (signatureErrorKey reads both).
 */
export function PasskeySignButton({
  disabled,
  onAnswer,
  onError,
}: {
  disabled?: boolean;
  onAnswer: (answer: SignaturePasskeyAnswer) => void | Promise<void>;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState(false);
  const run = async () => {
    setWaiting(true);
    try {
      const answer = await signWithPasskey();
      await onAnswer(answer);
    } catch (error) {
      onError(error);
    } finally {
      setWaiting(false);
    }
  };
  return (
    <div className="space-y-1.5">
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2 sm:w-auto"
        loading={waiting}
        disabled={disabled}
        onClick={() => void run()}
      >
        <KeyRound aria-hidden className="size-4" />
        {waiting
          ? t("signatures:dialog.passkeyWaiting")
          : t("signatures:dialog.usePasskey")}
      </Button>
      <p className="text-muted-foreground text-xs">
        {t("signatures:dialog.passkeyHint")}
      </p>
    </div>
  );
}
