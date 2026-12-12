import { Code, ExternalLink, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { APP_VERSION } from "@/components/version-display";

/** Served by every install next to the app (scripts/licenses). */
export const THIRD_PARTY_NOTICES_PATH = "/third-party-notices.txt";

/**
 * Help → About Margaya: the version, the licence, the source code (the
 * AGPL-3.0 asks that people using an instance can get it) and the notices
 * of the open source packages Margaya ships with.
 */
export function AboutDialog({
  open,
  onOpenChange,
  sourceUrl,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceUrl: string;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("navigation:shell.aboutTitle")}</DialogTitle>
          <DialogDescription>
            {t("navigation:shell.aboutVersion", { version: APP_VERSION })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3 text-sm">
          <p>{t("navigation:shell.aboutLicense")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              render={
                <a href={sourceUrl} target="_blank" rel="noopener noreferrer" />
              }
            >
              <Code aria-hidden />
              {t("navigation:shell.sourceCode")}
              <ExternalLink aria-hidden className="text-muted-foreground" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              render={
                <a
                  href={THIRD_PARTY_NOTICES_PATH}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <FileText aria-hidden />
              {t("navigation:shell.thirdPartyNotices")}
              <ExternalLink aria-hidden className="text-muted-foreground" />
            </Button>
          </div>
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
