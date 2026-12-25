import { CloudOff, Link2Off } from "lucide-react";
import { type ReactNode, useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import PageTitle from "@/components/page-title";
import { MargayaBranding } from "@/components/public-project/margaya-branding";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { PublicCompany } from "@/fetchers/purchasing/public-supplier";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { FormError } from "./supplier-ui";

// The frame of the two pages a supplier opens from a link. Their address
// holds the link's token, so the page sends no Referer to anyone and stays
// out of search results.

/** In a layout effect: it is in place before the first request goes out. */
function usePrivateAddress() {
  useLayoutEffect(() => {
    const tags = [
      ["referrer", "no-referrer"],
      ["robots", "noindex, nofollow"],
    ].map(([name = "", content = ""]) => {
      const meta = document.createElement("meta");
      meta.name = name;
      meta.content = content;
      document.head.appendChild(meta);
      return meta;
    });
    return () => {
      for (const tag of tags) tag.remove();
    };
  }, []);
}

function Message({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-24">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <span aria-hidden className="text-muted-foreground [&_svg]:size-6">
          {icon}
        </span>
        <div className="space-y-1.5">
          <h1 className="font-semibold text-2xl">{title}</h1>
          <p className="text-muted-foreground text-sm">{description}</p>
        </div>
        {action}
      </div>
    </main>
  );
}

/**
 * The whole page: the sender's name on top, the document, then a quiet
 * footer. Every link that does not work gets the same words.
 */
export function SupplierFrame({
  title,
  query,
  goneAction,
  children,
}: {
  /** The browser tab's title once there is something to show. */
  title?: string;
  query: {
    isPending: boolean;
    error: unknown;
    hasData: boolean;
    refetch: () => void;
  };
  /** Where to go from a page that can't be shown. */
  goneAction?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  usePrivateAddress();
  const gone = query.error instanceof HttpError && query.error.status === 404;
  const busy = query.error instanceof HttpError && query.error.status === 429;
  return (
    <div className="flex h-dvh w-full flex-col overflow-y-auto bg-background text-foreground">
      <PageTitle title={title ?? t("purchasing:public.documentTitle")} />
      {query.hasData && !gone ? (
        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6 sm:py-12">
          {children}
        </main>
      ) : query.isPending ? (
        <main
          aria-busy="true"
          className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 py-8 sm:px-6 sm:py-12"
        >
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-8 w-3/5" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </main>
      ) : gone ? (
        <Message
          icon={<Link2Off />}
          title={t("purchasing:public.unavailableTitle")}
          description={t("purchasing:public.unavailableDescription")}
          action={goneAction}
        />
      ) : (
        <Message
          icon={<CloudOff />}
          title={t("purchasing:public.errorTitle")}
          description={
            busy
              ? t("purchasing:public.tooMany")
              : t("purchasing:public.errorDescription")
          }
          action={
            <Button variant="outline" onClick={query.refetch}>
              {t("purchasing:public.retry")}
            </Button>
          }
        />
      )}
      <footer className="flex shrink-0 justify-center px-4 py-6 text-muted-foreground text-xs">
        <MargayaBranding />
      </footer>
    </div>
  );
}

/** Who sends it and what it is: the page's letterhead. */
export function SupplierHeader({
  company,
  eyebrow,
  title,
  to,
  children,
}: {
  company: PublicCompany;
  eyebrow: ReactNode;
  title: string;
  to: string;
  children?: ReactNode;
}) {
  const contact = [company.phone, company.email, company.website].filter(
    Boolean,
  );
  return (
    <header className="flex flex-col gap-6">
      <div className="space-y-0.5 text-muted-foreground text-xs">
        <p className="font-semibold text-foreground text-sm">{company.name}</p>
        {company.address.length > 0 && <p>{company.address.join(", ")}</p>}
        {contact.length > 0 && (
          <p className="break-words">{contact.join(" · ")}</p>
        )}
      </div>
      <div className="space-y-2">
        <p className="text-muted-foreground text-sm">{eyebrow}</p>
        <h1 className="break-words font-semibold text-2xl tracking-tight">
          {title}
        </h1>
        <p className="text-muted-foreground text-sm">{to}</p>
        {children}
      </div>
    </header>
  );
}

/** A state of the whole page: sent, declined, closed, confirmed. */
export function StateNote({
  tone = "muted",
  icon,
  title,
  children,
  action,
}: {
  tone?: "success" | "muted";
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section
      role="status"
      className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden
          className={cn(
            "mt-0.5 [&_svg]:size-5",
            tone === "success"
              ? "text-(--status-completed)"
              : "text-muted-foreground",
          )}
        >
          {icon}
        </span>
        <div className="min-w-0 space-y-0.5">
          <h2 className="font-medium text-sm">{title}</h2>
          {children && (
            <div className="break-words text-muted-foreground text-sm">
              {children}
            </div>
          )}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </section>
  );
}

/** A labelled field on the supplier pages. */
export function SupplierField({
  id,
  label,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  /** What is wrong with what was typed, right under the field. */
  error?: string | null | false;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      <FormError>{error}</FormError>
    </div>
  );
}
