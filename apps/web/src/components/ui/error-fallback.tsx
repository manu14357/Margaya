import {
  type ErrorComponentProps,
  isNotFound,
  useRouter,
} from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DesktopTitleBar } from "@/components/desktop/desktop-title-bar";
import { WanderingPathIllustration } from "@/components/illustrations/wandering-path";
import { isChunkLoadFailure } from "@/lib/chunk-load";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { EmptyState } from "./empty";
import {
  buildErrorDetails,
  CopyDetailsButton,
  ErrorDisplay,
  GoBackButton,
  GoHomeButton,
  useCanGoBack,
} from "./error-display";

type ErrorFallbackProps = {
  error: Error;
  resetError: () => void;
  errorId?: string;
};

/** A full-screen error for an error boundary. */
export function ErrorFallback({
  error,
  resetError,
  errorId,
}: ErrorFallbackProps) {
  return (
    <ErrorDisplay
      className="min-h-svh bg-background"
      error={error}
      errorId={errorId}
      onRetry={resetError}
    />
  );
}

/**
 * The app-level crash screen, outside the router: a reload is the only
 * reliable recovery, and the raw message is copied rather than shown.
 */
export function CrashFallback({
  error,
  errorId,
}: {
  error: Error;
  resetError: () => void;
  errorId?: string;
}) {
  const { t } = useTranslation();
  return (
    <>
      {/* The router is gone, and with it the root's title bar. */}
      <DesktopTitleBar />
      <ErrorDisplay
        className="min-h-svh bg-background"
        description={t("common:states.crash.description")}
        error={error}
        errorId={errorId}
        title={t("common:states.crash.title")}
      />
    </>
  );
}

/**
 * "This page wandered off": an unknown URL or a missing record. "Go back"
 * leads when this tab came from somewhere; otherwise (a new tab, a shared
 * link) "Go home" does.
 */
export function NotFoundPage({ className }: { className?: string }) {
  const { t } = useTranslation();
  const canGoBack = useCanGoBack();
  return (
    <EmptyState
      action={
        canGoBack ? (
          <GoBackButton variant="default" />
        ) : (
          <GoHomeButton variant="default" />
        )
      }
      className={cn("min-h-full w-full", className)}
      data-slot="not-found"
      description={t("common:states.notFound.description")}
      illustration={<WanderingPathIllustration />}
      secondaryAction={
        <>
          {canGoBack ? <GoHomeButton /> : null}
          <Button
            onClick={() => window.location.reload()}
            size="sm"
            variant="outline"
          >
            <RefreshCw />
            {t("common:states.error.reload")}
          </Button>
          <CopyDetailsButton
            getDetails={() =>
              buildErrorDetails(
                new Error(`Not found: ${window.location.pathname}`),
                { type: "unknown", status: 404 },
              )
            }
          />
        </>
      }
      title={t("common:states.notFound.title")}
    />
  );
}

/** The router's error screen: retry re-runs the route's loaders. */
export function RouteErrorPage({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const { t } = useTranslation();
  if (isNotFound(error)) {
    return <NotFoundPage />;
  }
  // The page's code would not load, even after retries: a reload fetches it
  // again (and a new release's file names, if one went out meanwhile).
  if (isChunkLoadFailure(error)) {
    return (
      <ErrorDisplay
        className="min-h-full w-full"
        description={t("common:states.loadFailed.description")}
        error={error}
        goBack
        title={t("common:states.loadFailed.title")}
      />
    );
  }
  return (
    <ErrorDisplay
      className="min-h-full w-full"
      error={error}
      goBack
      onRetry={() => {
        reset();
        void router.invalidate();
      }}
    />
  );
}
