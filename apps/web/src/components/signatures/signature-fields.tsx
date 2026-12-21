import { PenLine } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type {
  SignatureInput,
  SignatureMeaning,
} from "@/fetchers/signature/signature";
import { useSignatureSettings } from "@/hooks/queries/signature/use-signatures";
import { authClient } from "@/lib/auth-client";
import { MEANING_KEYS } from "./sign-dialog";
import { signatureErrorKey } from "./signature-errors";
import type { SignatureKind } from "./use-signature-step";

/**
 * The signing step inside an action's own dialog (release, publish): a
 * password and the meaning, shown only while the workspace asks for a
 * signature on this kind of record.
 *
 *   const signing = useInlineSignature(workspaceId, "change_request", ["released"]);
 *   …{signing.fields}
 *   await action({ …, signature: signing.signature });
 *   catch (error) { if (!signing.showError(error)) toast… }
 */
export function useInlineSignature(
  workspaceId: string | undefined,
  kind: SignatureKind,
  meanings: readonly SignatureMeaning[],
) {
  const { t } = useTranslation();
  const settings = useSignatureSettings(workspaceId);
  // A refusal says it too: the setting was turned on a moment ago.
  const [demanded, setDemanded] = useState(false);
  const required =
    demanded ||
    Boolean(
      settings.data?.kinds.find((entry) => entry.kind === kind)?.required,
    );
  const [password, setPassword] = useState("");
  const [meaning, setMeaning] = useState<SignatureMeaning>(
    meanings[0] ?? "approved",
  );
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const signature: SignatureInput | undefined = required
    ? { password, meaning }
    : undefined;

  /** Shows a signature refusal in the fields; false: not about signing. */
  const showError = (error: unknown) => {
    const key = signatureErrorKey(error);
    setErrorKey(key);
    if (key) {
      setPassword("");
      setDemanded(true);
      if (!required) void settings.refetch();
    }
    return key !== null;
  };

  const reset = () => {
    setPassword("");
    setErrorKey(null);
    setDemanded(false);
  };

  const fields: ReactNode = required ? (
    <SignatureFields
      meanings={meanings}
      meaning={meaning}
      onMeaningChange={setMeaning}
      password={password}
      onPasswordChange={(value) => {
        setPassword(value);
        setErrorKey(null);
      }}
      errorKey={errorKey}
    />
  ) : settings.data === undefined && settings.isError ? (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 text-destructive text-sm"
    >
      {t("signatures:errors.settingsFailed")}
      <Button
        type="button"
        size="sm"
        variant="outline"
        loading={settings.isFetching}
        onClick={() => void settings.refetch()}
      >
        {t("signatures:errors.retry")}
      </Button>
    </div>
  ) : null;

  return {
    required,
    isLoading: settings.isPending,
    /**
     * False until it is known whether a signature is needed, and while one is
     * and no password is typed.
     */
    ready: required ? password.length > 0 : settings.data !== undefined,
    signature,
    fields,
    showError,
    reset,
  };
}

export function SignatureFields({
  meanings,
  meaning,
  onMeaningChange,
  password,
  onPasswordChange,
  errorKey,
}: {
  meanings: readonly SignatureMeaning[];
  meaning: SignatureMeaning;
  onMeaningChange: (meaning: SignatureMeaning) => void;
  password: string;
  onPasswordChange: (password: string) => void;
  errorKey: string | null;
}) {
  const { t } = useTranslation();
  const { data: session } = authClient.useSession();
  const passwordId = useId();
  const meaningId = useId();
  return (
    <fieldset
      className="space-y-3 rounded-lg border bg-muted/30 p-3"
      data-testid="signature-fields"
    >
      <legend className="flex items-center gap-1.5 px-1 font-medium text-sm">
        <PenLine className="size-3.5" aria-hidden />
        {t("signatures:dialog.title")}
      </legend>
      <p className="text-muted-foreground text-xs">
        {t("signatures:dialog.description", {
          name: session?.user?.name ?? "",
        })}
      </p>
      {meanings.length > 1 ? (
        <div className="space-y-1.5">
          <Label id={meaningId}>{t("signatures:dialog.meaning")}</Label>
          <RadioGroup
            aria-labelledby={meaningId}
            value={meaning}
            onValueChange={(value) => {
              const next = meanings.find((item) => item === value);
              if (next) onMeaningChange(next);
            }}
            className="flex flex-wrap gap-4"
          >
            {meanings.map((item) => (
              <Label key={item} className="flex items-center gap-2 font-normal">
                <RadioGroupItem value={item} />
                {t(MEANING_KEYS[item])}
              </Label>
            ))}
          </RadioGroup>
        </div>
      ) : (
        <p className="text-sm">
          {t("signatures:dialog.meaningIs", {
            meaning: t(MEANING_KEYS[meaning]),
          })}
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={passwordId}>{t("signatures:dialog.password")}</Label>
        <Input
          id={passwordId}
          type="password"
          autoComplete="current-password"
          value={password}
          maxLength={512}
          onChange={(event) => onPasswordChange(event.target.value)}
        />
      </div>
      {errorKey && (
        <p role="alert" className="text-destructive text-sm">
          {t(errorKey)}
        </p>
      )}
    </fieldset>
  );
}
