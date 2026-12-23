import { useMutation } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type ExtensionLaunch,
  launchExtension,
} from "@/fetchers/workspace-extension/extensions";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";

// The frame runs the extension's page with scripts but no access to this
// page: it is cross-origin (the API refuses Margaya's own origins), so even
// with allow-same-origin it reaches only its own storage.
export const EXTENSION_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";

export const CONTEXT_MESSAGE = "margaya:context";
export const TOKEN_REQUEST_MESSAGE = "margaya:token-request";

function originOf(address: string): string | null {
  try {
    return new URL(address).origin;
  } catch {
    return null;
  }
}

/**
 * One extension in a sandboxed frame. The signed context token never goes in
 * the URL (it would land in the extension's logs and history): it is posted
 * to the frame's exact origin once the frame loads, and again whenever the
 * frame asks with `{ type: "margaya:token-request" }`.
 */
export function ExtensionFrame({
  workspaceId,
  extension,
  context,
  className,
}: {
  workspaceId: string;
  extension: { id: string; name: string };
  context: { projectId?: string; taskId?: string };
  className?: string;
}) {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [launch, setLaunch] = useState<ExtensionLaunch | null>(null);
  const { projectId, taskId } = context;
  const start = useMutation({
    mutationFn: () =>
      launchExtension(workspaceId, extension.id, { projectId, taskId }),
  });
  const { mutateAsync } = start;
  // An origin this server's page policy kept out of a frame
  // (MARGAYA_EXTENSION_ORIGINS): the frame would stay empty, so say why.
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    const onRefused = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective !== "frame-src") return;
      setRefused(originOf(event.blockedURI));
    };
    document.addEventListener("securitypolicyviolation", onRefused);
    return () =>
      document.removeEventListener("securitypolicyviolation", onRefused);
  }, []);

  const post = useCallback((next: ExtensionLaunch) => {
    frameRef.current?.contentWindow?.postMessage(
      {
        type: CONTEXT_MESSAGE,
        token: next.token,
        expiresAt: next.expiresAt,
      },
      next.origin,
    );
  }, []);

  useEffect(() => {
    let live = true;
    setLaunch(null);
    mutateAsync()
      .then((next) => {
        if (live) setLaunch(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [mutateAsync]);

  useEffect(() => {
    if (!launch) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.origin !== launch.origin) return;
      const data = event.data as { type?: unknown } | null;
      if (data?.type !== TOKEN_REQUEST_MESSAGE) return;
      void mutateAsync()
        .then((next) => post(next))
        .catch(() => undefined);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [launch, mutateAsync, post]);

  // Only while nothing is loaded: a token that couldn't be renewed must not
  // take away a page someone is working in. The page can ask again.
  if (start.isError && !launch) {
    const gone =
      start.error instanceof HttpError &&
      (start.error.status === 403 || start.error.status === 404);
    return (
      <div
        role="alert"
        className={cn(
          "flex flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground text-sm",
          className,
        )}
      >
        <p>
          {gone
            ? t("settings:extensions.frame.unavailable")
            : t("settings:extensions.frame.loadError")}
        </p>
        {!gone && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void mutateAsync()
                .then(setLaunch)
                .catch(() => undefined);
            }}
          >
            <RefreshCw aria-hidden />
            {t("settings:extensions.frame.retry")}
          </Button>
        )}
      </div>
    );
  }

  if (!launch) {
    return <Skeleton className={cn("h-full min-h-64 w-full", className)} />;
  }

  if (refused === launch.origin) {
    return (
      <div
        role="alert"
        className={cn(
          "flex flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground text-sm",
          className,
        )}
      >
        <p className="max-w-md">
          {t("settings:extensions.frame.blocked", { origin: launch.origin })}
        </p>
      </div>
    );
  }

  return (
    <iframe
      ref={frameRef}
      src={launch.url}
      title={t("settings:extensions.frame.title", { name: extension.name })}
      sandbox={EXTENSION_SANDBOX}
      referrerPolicy="no-referrer"
      allow=""
      className={cn("h-full min-h-64 w-full border-0 bg-background", className)}
      onLoad={() => post(launch)}
    />
  );
}
