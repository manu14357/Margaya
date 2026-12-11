import { useNavigate } from "@tanstack/react-router";
import { ScanLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { resolveScan, type ScanMatch } from "@/fetchers/scan/resolve-scan";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { isScannerClaimed } from "@/lib/scan/claim";
import { createWedgeDetector, isEditableTarget } from "@/lib/scan/wedge";
import { toast } from "@/lib/toast";

function matchHref(workspaceId: string, match: ScanMatch) {
  return `/dashboard/workspace/${workspaceId}/${match.path}`;
}

/**
 * The one scan router: a keyboard-wedge scanner (or a phone's scan app that
 * types) anywhere outside a text field opens what the code names. A scan
 * only ever opens a page; writing is a tap on that page. Listening starts
 * once an app is on, so workspaces without apps see no change.
 */
export default function ScanRouter({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { enabledKeys } = useWorkspaceApps(workspaceId);
  const active = Boolean(workspaceId) && enabledKeys.length > 0;
  const [choices, setChoices] = useState<{
    code: string;
    matches: ScanMatch[];
  } | null>(null);
  // The latest scan wins: an answer to an older one is dropped.
  const scanSeq = useRef(0);

  useEffect(() => {
    if (!active) return;
    const detector = createWedgeDetector();

    const open = async (code: string) => {
      const seq = ++scanSeq.current;
      try {
        const matches = await resolveScan(workspaceId, code);
        if (seq !== scanSeq.current) return;
        if (matches.length === 0) {
          toast.info(t("records:scan.noMatch", { code }));
        } else if (matches.length === 1 && matches[0]) {
          navigate({ href: matchHref(workspaceId, matches[0]) });
        } else {
          setChoices({ code, matches });
        }
      } catch {
        if (seq === scanSeq.current) toast.error(t("records:scan.error"));
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        detector.reset();
        return;
      }
      // The open page reads the scanner itself (lib/scan/claim.ts).
      if (isScannerClaimed() || isEditableTarget(event.target)) {
        detector.reset();
        return;
      }
      const code = detector.feed(event.key, event.timeStamp);
      if (code) {
        // The Enter that ends a scan must not also press a focused button.
        event.preventDefault();
        void open(code);
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [active, navigate, t, workspaceId]);

  return (
    <Dialog
      open={choices !== null}
      onOpenChange={(open) => !open && setChoices(null)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine aria-hidden className="size-4" />
            {t("records:scan.chooseTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("records:scan.chooseDescription", { code: choices?.code ?? "" })}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1 px-6 pb-6">
          {(choices?.matches ?? []).map((match) => (
            <li key={`${match.kind}:${match.recordType}:${match.path}`}>
              <Button
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setChoices(null);
                  navigate({ href: matchHref(workspaceId, match) });
                }}
              >
                <span className="truncate">{match.label}</span>
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
