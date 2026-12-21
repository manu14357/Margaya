import { useMutation } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SupplierField } from "@/components/purchasing/public-supplier-frame";
import { FormError } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type PortalSignInResult,
  signInToPortal,
} from "@/fetchers/purchasing/supplier-portal-public";
import { HttpError } from "@/lib/http-error";
import { PortalFrame } from "./portal-frame";

type Choice = NonNullable<PortalSignInResult["choices"]>[number];

/** The words for a refused sign-in or password; the reason stays unsaid. */
export function usePortalRefusal() {
  const { t } = useTranslation();
  return (caught: unknown) =>
    caught instanceof HttpError && caught.status === 429
      ? t("supplierPortal:errors.tooMany")
      : caught instanceof HttpError && caught.status === 401
        ? t("supplierPortal:signIn.refused")
        : t("supplierPortal:errors.generic");
}

/**
 * The portal's sign-in: email and password. An email that has accounts at
 * several companies on this server picks one, then signs in with it.
 */
export function PortalSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const refusal = usePortalRefusal();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const signIn = useMutation({
    mutationFn: (accountId: string | null) =>
      signInToPortal({ email, password, accountId }),
    onSuccess: (result) => {
      if (result.session) onSignedIn();
      else setChoices(result.choices ?? []);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!signIn.isPending) signIn.mutate(null);
  };

  return (
    <PortalFrame title={t("supplierPortal:signIn.title")}>
      <div className="mx-auto flex w-full max-w-sm flex-col gap-6 py-8">
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-sm">
            {t("supplierPortal:title")}
          </p>
          <h1 className="font-semibold text-2xl tracking-tight">
            {choices
              ? t("supplierPortal:signIn.chooseTitle")
              : t("supplierPortal:signIn.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {choices
              ? t("supplierPortal:signIn.chooseDescription")
              : t("supplierPortal:signIn.description")}
          </p>
        </div>
        {choices ? (
          <div className="flex flex-col gap-2">
            {choices.map((choice) => (
              <Button
                key={choice.accountId}
                variant="outline"
                className="h-auto justify-start whitespace-normal py-3 text-start"
                disabled={signIn.isPending}
                onClick={() => signIn.mutate(choice.accountId)}
              >
                <Building2 aria-hidden />
                <span className="min-w-0 break-words">{choice.company}</span>
              </Button>
            ))}
            <FormError>{signIn.error && refusal(signIn.error)}</FormError>
            <Button
              variant="ghost"
              onClick={() => {
                setChoices(null);
                signIn.reset();
              }}
            >
              {t("supplierPortal:signIn.back")}
            </Button>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            <SupplierField
              id={`${id}-email`}
              label={t("supplierPortal:signIn.email")}
            >
              <Input
                id={`${id}-email`}
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </SupplierField>
            <SupplierField
              id={`${id}-password`}
              label={t("supplierPortal:signIn.password")}
            >
              <Input
                id={`${id}-password`}
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </SupplierField>
            <FormError>{signIn.error && refusal(signIn.error)}</FormError>
            <Button
              type="submit"
              loading={signIn.isPending}
              disabled={!email.trim() || !password}
            >
              {t("supplierPortal:signIn.submit")}
            </Button>
            <p className="text-muted-foreground text-xs">
              {t("supplierPortal:signIn.forgot")}
            </p>
          </form>
        )}
      </div>
    </PortalFrame>
  );
}
