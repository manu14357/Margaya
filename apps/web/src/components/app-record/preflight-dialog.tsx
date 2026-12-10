import { AlertTriangle, Ban } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  type PostingProblem,
  type Preflight,
  readPreflight,
  warningCodes,
} from "@/lib/posting/preflight";

type PreflightDialogProps = {
  preflight: Preflight | null;
  /** Sends the posting again with every warning acknowledged. */
  onAcknowledge: (acknowledgedWarnings: string[]) => void;
  onClose: () => void;
  pending?: boolean;
  /** The app's own sentence for a problem code; the API's text otherwise. */
  describe?: (problem: PostingProblem) => ReactNode;
};

/**
 * Shows what a posting answered with. Warnings can be acknowledged and sent
 * again; blocking problems can only be read, then fixed.
 */
export function PreflightDialog({
  preflight,
  onAcknowledge,
  onClose,
  pending = false,
  describe,
}: PreflightDialogProps) {
  const { t } = useTranslation();
  const blocked = preflight?.kind === "blocked";
  const problems = preflight?.problems ?? [];
  const blocking = problems.filter((problem) => problem.severity === "block");
  const warnings = problems.filter((problem) => problem.severity === "warn");

  const list = (items: PostingProblem[], kind: "block" | "warn") =>
    items.length > 0 && (
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {items.map((problem, index) => (
          <li
            // A code can repeat for different targets.
            key={`${problem.code}-${problem.target?.id ?? index}`}
            className="flex items-start gap-2.5 px-3 py-2 text-start text-sm leading-5"
          >
            {kind === "block" ? (
              <Ban
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-destructive"
              />
            ) : (
              <AlertTriangle
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-warning"
              />
            )}
            <span className="min-w-0 break-words">
              <span className="sr-only">
                {kind === "block"
                  ? t("records:preflight.blockLabel")
                  : t("records:preflight.warnLabel")}
              </span>
              {describe?.(problem) ?? problem.message}
            </span>
          </li>
        ))}
      </ul>
    );

  return (
    <AlertDialog
      open={Boolean(preflight)}
      onOpenChange={(open) => !open && onClose()}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {blocked
              ? t("records:preflight.blockedTitle")
              : t("records:preflight.warningsTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {blocked
              ? t("records:preflight.blockedDescription")
              : t("records:preflight.warningsDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* A long list scrolls between the fixed header and footer. */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pb-5">
          {list(blocking, "block")}
          {list(warnings, "warn")}
        </div>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {blocked
              ? t("records:preflight.close")
              : t("records:preflight.cancel")}
          </AlertDialogClose>
          {!blocked && (
            <Button
              loading={pending}
              onClick={() => onAcknowledge(warningCodes(warnings))}
            >
              {t("records:preflight.acknowledge")}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/**
 * Runs a posting through warn and acknowledge:
 *
 *   const preflight = usePreflight();
 *   preflight.run((acknowledgedWarnings) =>
 *     post.mutateAsync({ ...input, acknowledgedWarnings }),
 *   );
 *   <PreflightDialog {...preflight.dialogProps} />
 *
 * Errors that are not a preflight answer are thrown back to the caller.
 */
export function usePreflight<T = unknown>() {
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [pending, setPending] = useState(false);
  const sendRef = useRef<((codes: string[]) => Promise<T>) | null>(null);

  const attempt = useCallback(async (codes: string[]) => {
    const send = sendRef.current;
    if (!send) return undefined;
    setPending(true);
    try {
      const result = await send(codes);
      setPreflight(null);
      return result;
    } catch (error) {
      const answer = readPreflight(error);
      if (!answer) throw error;
      setPreflight(answer);
      return undefined;
    } finally {
      setPending(false);
    }
  }, []);

  const run = useCallback(
    (send: (acknowledgedWarnings: string[]) => Promise<T>) => {
      sendRef.current = send;
      return attempt([]);
    },
    [attempt],
  );

  const close = useCallback(() => {
    setPreflight(null);
    sendRef.current = null;
  }, []);

  return {
    run,
    preflight,
    pending,
    dialogProps: {
      preflight,
      pending,
      onClose: close,
      onAcknowledge: (codes: string[]) => {
        // A failure other than a new preflight answer stays with the caller's
        // own error handling (toast in the mutation's onError).
        void attempt(codes).catch(() => undefined);
      },
    },
  };
}
