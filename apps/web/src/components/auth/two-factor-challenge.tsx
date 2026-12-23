import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { isBannedError, lockedMinutes } from "@/lib/sign-in-error";

type TwoFactorChallengeProps = {
  onSuccess: () => void;
  onBack: () => void;
};

/**
 * The second sign-in step for accounts with two-factor on: a code from the
 * authenticator app, or one of the recovery codes. Better Auth keeps the
 * half-finished sign-in in a short-lived cookie (10 minutes).
 */
export function TwoFactorChallenge({
  onSuccess,
  onBack,
}: TwoFactorChallengeProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"totp" | "recovery">("totp");
  const [code, setCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeId = useId();
  const trustId = useId();

  const challengeError = (error: {
    code?: string;
    retryAfter?: unknown;
  }): string => {
    if (isBannedError(error)) return t("auth:signIn.errors.banned_user");
    const minutes = lockedMinutes(error);
    if (minutes !== null) {
      return t("accountSecurity:platform.challenge.locked", { count: minutes });
    }
    switch (error.code) {
      // Better Auth's own lock after ten wrong codes in a row; it gives no
      // time, and lasts 15 minutes.
      case "ACCOUNT_TEMPORARILY_LOCKED":
        return t("accountSecurity:platform.challenge.locked", { count: 15 });
      // The half-finished sign-in ran out (10 minutes) or used up its five
      // tries: no code can finish it any more.
      case "INVALID_TWO_FACTOR_COOKIE":
      case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
        return t("accountSecurity:platform.challenge.expired");
      default:
        return t("accountSecurity:platform.challenge.invalid");
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const result =
        mode === "totp"
          ? await authClient.twoFactor.verifyTotp({
              code: code.trim(),
              trustDevice,
            })
          : await authClient.twoFactor.verifyBackupCode({
              code: code.trim(),
              trustDevice,
            });
      if (result.error) {
        setError(challengeError(result.error));
        return;
      }
      onSuccess();
    } catch {
      // The request never got an answer, so it says nothing about the code.
      setError(t("auth:signInForm.failedSignIn"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="space-y-1">
        <h2 className="text-base font-semibold">
          {t("accountSecurity:platform.challenge.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {mode === "totp"
            ? t("accountSecurity:platform.challenge.totpHint")
            : t("accountSecurity:platform.challenge.recoveryHint")}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={codeId}>
          {mode === "totp"
            ? t("accountSecurity:platform.twoFactor.code")
            : t("accountSecurity:platform.challenge.recoveryCode")}
        </Label>
        <Input
          id={codeId}
          autoFocus
          autoComplete="one-time-code"
          inputMode={mode === "totp" ? "numeric" : "text"}
          // Apps show and copy "123 456": cut after the space is gone.
          maxLength={mode === "totp" ? undefined : 32}
          className="font-mono tracking-widest"
          value={code}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${codeId}-error` : undefined}
          onChange={(event) =>
            setCode(
              mode === "totp"
                ? event.target.value.replace(/\D/g, "").slice(0, 6)
                : event.target.value,
            )
          }
        />
        {error && (
          <p
            id={`${codeId}-error`}
            role="alert"
            className="text-xs text-destructive-foreground"
          >
            {error}
          </p>
        )}
      </div>
      <Label htmlFor={trustId} className="flex items-center gap-2 font-normal">
        <Checkbox
          id={trustId}
          checked={trustDevice}
          onCheckedChange={(checked) => setTrustDevice(checked === true)}
        />
        {t("accountSecurity:platform.challenge.trustDevice")}
      </Label>
      <Button
        type="submit"
        className="w-full"
        loading={busy}
        disabled={mode === "totp" ? code.length !== 6 : code.trim().length < 4}
      >
        {t("accountSecurity:platform.twoFactor.verify")}
      </Button>
      <div className="flex flex-wrap justify-between gap-2 text-xs">
        <button
          type="button"
          className="text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
          onClick={() => {
            setMode(mode === "totp" ? "recovery" : "totp");
            setCode("");
            setError(null);
          }}
        >
          {mode === "totp"
            ? t("accountSecurity:platform.challenge.useRecovery")
            : t("accountSecurity:platform.challenge.useApp")}
        </button>
        <button
          type="button"
          className="text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
          onClick={onBack}
        >
          {t("accountSecurity:platform.challenge.back")}
        </button>
      </div>
    </form>
  );
}
