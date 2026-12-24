import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SupplierField } from "@/components/purchasing/public-supplier-frame";
import { FormError } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { acceptPortalInvite } from "@/fetchers/purchasing/supplier-portal-public";
import { usePortalInvite } from "@/hooks/queries/purchasing/use-supplier-portal-public";
import { HttpError } from "@/lib/http-error";
import { PortalFrame } from "./portal-frame";

const MIN_PASSWORD = 10;

/**
 * The invite's token is the address's fragment: browsers never send it to a
 * server. It is read once, then taken off the address so it stays out of
 * history and screenshots.
 */
function useInviteToken() {
  const [token] = useState(() => {
    const value = window.location.hash.replace(/^#/, "");
    if (value) {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
    }
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  });
  return token;
}

/** From the invite email: set a password, then the portal opens. */
export function PortalAccept() {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const token = useInviteToken();
  const invite = usePortalInvite(token);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [tried, setTried] = useState(false);
  const accept = useMutation({
    mutationFn: () => acceptPortalInvite(token ?? "", password),
    onSuccess: () => void navigate({ to: "/supplier-portal", replace: true }),
  });

  const short = password.length < MIN_PASSWORD;
  const differs = password !== again;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!short && !differs && !accept.isPending) accept.mutate();
  };

  const acceptError =
    accept.error instanceof HttpError && accept.error.status === 404
      ? t("supplierPortal:accept.gone")
      : accept.error instanceof HttpError && accept.error.status === 429
        ? t("supplierPortal:errors.tooMany")
        : // The length was checked here already.
          accept.error instanceof HttpError && accept.error.status === 400
          ? t("supplierPortal:accept.tooCommon")
          : accept.error && t("supplierPortal:errors.generic");

  return (
    <PortalFrame
      title={t("supplierPortal:accept.title")}
      query={{
        isPending: Boolean(token) && invite.isPending,
        // No token at all reads like one that ran out.
        error: token ? invite.error : new HttpError(404, "Not found"),
        hasData: Boolean(invite.data),
        refetch: () => void invite.refetch(),
      }}
    >
      {invite.data && (
        <div className="mx-auto flex w-full max-w-sm flex-col gap-6 py-8">
          <div className="space-y-1.5">
            <p className="text-muted-foreground text-sm">
              {invite.data.company}
            </p>
            <h1 className="font-semibold text-2xl tracking-tight">
              {invite.data.reset
                ? t("supplierPortal:accept.resetTitle")
                : t("supplierPortal:accept.title")}
            </h1>
            <p className="text-muted-foreground text-sm">
              {t("supplierPortal:accept.description", {
                company: invite.data.company,
                supplier: invite.data.supplierName,
              })}
            </p>
          </div>
          <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
            <SupplierField
              id={`${id}-email`}
              label={t("supplierPortal:signIn.email")}
            >
              <Input
                id={`${id}-email`}
                type="email"
                autoComplete="username"
                readOnly
                value={invite.data.email}
              />
            </SupplierField>
            <SupplierField
              id={`${id}-password`}
              label={t("supplierPortal:accept.password")}
              error={
                tried &&
                short &&
                t("supplierPortal:accept.tooShort", { count: MIN_PASSWORD })
              }
            >
              <Input
                id={`${id}-password`}
                type="password"
                autoComplete="new-password"
                aria-describedby={`${id}-hint`}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </SupplierField>
            <p
              id={`${id}-hint`}
              className="-mt-2 text-muted-foreground text-xs"
            >
              {t("supplierPortal:accept.hint", { count: MIN_PASSWORD })}
            </p>
            <SupplierField
              id={`${id}-again`}
              label={t("supplierPortal:accept.again")}
              error={
                tried &&
                !short &&
                differs &&
                t("supplierPortal:accept.mismatch")
              }
            >
              <Input
                id={`${id}-again`}
                type="password"
                autoComplete="new-password"
                value={again}
                onChange={(event) => setAgain(event.target.value)}
              />
            </SupplierField>
            <FormError>{acceptError}</FormError>
            <Button type="submit" loading={accept.isPending}>
              {t("supplierPortal:accept.submit")}
            </Button>
          </form>
        </div>
      )}
    </PortalFrame>
  );
}
