import { KeyRound } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { refreshSession, signInWithPasskey } from "@/lib/passkeys";
import { toast } from "@/lib/toast";
import { isPasskeyCancel, passkeysSupported } from "@/lib/webauthn";

/**
 * "Sign in with a passkey": the browser's own prompt, then a session. Shows
 * nothing in a browser without passkeys.
 */
export function PasskeySignInButton({
  onSuccess,
  disabled = false,
}: {
  onSuccess: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  if (!passkeysSupported()) return null;

  const signIn = async () => {
    setPending(true);
    try {
      await signInWithPasskey();
      // The next page must find the person signed in, not wait for it.
      await refreshSession();
      toast.success(t("auth:signInForm.signedInSuccess"));
      onSuccess();
    } catch (error) {
      if (isPasskeyCancel(error)) return;
      const message = error instanceof Error ? error.message : "";
      toast.error(message || t("auth:passkey.failed"));
    } finally {
      setPending(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      loading={pending}
      disabled={disabled}
      onClick={() => void signIn()}
    >
      <KeyRound className="size-4" aria-hidden />
      {t("auth:passkey.signIn")}
    </Button>
  );
}
