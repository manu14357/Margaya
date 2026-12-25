import { Link } from "@tanstack/react-router";
import { ArrowLeft, LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SupplierFrame } from "@/components/purchasing/public-supplier-frame";
import { Button } from "@/components/ui/button";
import { usePortalSignOut } from "@/hooks/queries/purchasing/use-supplier-portal-public";

export type PortalTab =
  | "orders"
  | "quotes"
  | "corrective-actions"
  | "documents";

type Query = {
  isPending: boolean;
  error: unknown;
  hasData: boolean;
  refetch: () => void;
};

const READY: Query = {
  isPending: false,
  error: null,
  hasData: true,
  refetch: () => {},
};

/**
 * Every supplier portal page: the link pages' frame (no Referer, out of
 * search results, the same words for whatever can't be shown), with a bar
 * on top to go back and to sign out once signed in.
 */
export function PortalFrame({
  title,
  query = READY,
  back,
  signedIn = false,
  children,
}: {
  title?: string;
  query?: Query;
  /** Back to the portal's list on this tab. */
  back?: PortalTab;
  signedIn?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const signOut = usePortalSignOut();
  return (
    <SupplierFrame
      title={title ?? t("supplierPortal:title")}
      query={query}
      goneAction={
        back && (
          <Button
            variant="outline"
            render={<Link to="/supplier-portal" search={{ tab: back }} />}
          >
            <ArrowLeft aria-hidden />
            {t("supplierPortal:nav.back")}
          </Button>
        )
      }
    >
      {(back || signedIn) && (
        <nav
          aria-label={t("supplierPortal:nav.label")}
          className="-mb-4 flex items-center justify-between gap-2"
        >
          {back ? (
            <Button
              variant="ghost"
              size="sm"
              className="-ms-2"
              render={<Link to="/supplier-portal" search={{ tab: back }} />}
            >
              <ArrowLeft aria-hidden />
              {t("supplierPortal:nav.back")}
            </Button>
          ) : (
            <span className="font-medium text-muted-foreground text-sm">
              {t("supplierPortal:title")}
            </span>
          )}
          {signedIn && (
            <Button
              variant="ghost"
              size="sm"
              className="-me-2"
              loading={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              <LogOut aria-hidden />
              {t("supplierPortal:nav.signOut")}
            </Button>
          )}
        </nav>
      )}
      {children}
    </SupplierFrame>
  );
}
