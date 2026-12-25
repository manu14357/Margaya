import { UsersRound } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { MarkdownRenderer } from "@/components/public-project/markdown-renderer";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import type { EditConflict } from "./task-edit-saves";

type DescriptionConflictProps = {
  conflict: EditConflict;
  /** This person's text as it is now; they may go on writing. */
  myText: () => string;
  onResolve: (keep: "mine" | "theirs") => void;
};

/**
 * Someone else saved this description while this person was writing. Nothing
 * is saved over anybody's text until they say which one stays.
 */
export default function DescriptionConflict({
  conflict,
  myText,
  onResolve,
}: DescriptionConflictProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  // Taken when the comparison opens.
  const [mine, setMine] = useState<string | null>(null);
  const { by, at, theirs } = conflict;
  const title = !by
    ? t("tasks:detail.conflict.titleUnknown")
    : by.id === user?.id
      ? t("tasks:detail.conflict.titleOwn")
      : t("tasks:detail.conflict.title", { name: by.name });

  const resolve = (keep: "mine" | "theirs") => {
    setMine(null);
    onResolve(keep);
  };
  const choices = (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => resolve("theirs")}
      >
        {t("tasks:detail.conflict.takeTheirs")}
      </Button>
      <Button type="button" size="sm" onClick={() => resolve("mine")}>
        {t("tasks:detail.conflict.keepMine")}
      </Button>
    </>
  );

  return (
    <Alert variant="warning">
      <UsersRound aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {t("tasks:detail.conflict.body")}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setMine(myText())}
          >
            {t("tasks:detail.conflict.seeBoth")}
          </Button>
          {choices}
        </div>
      </AlertDescription>

      <Dialog
        open={mine !== null}
        onOpenChange={(open) => !open && setMine(null)}
      >
        <DialogContent className="sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{t("tasks:detail.conflict.compareTitle")}</DialogTitle>
            <DialogDescription>
              {t("tasks:detail.conflict.body")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-h-0 gap-4 overflow-y-auto px-6 pb-6 md:grid-cols-2">
            <Text
              heading={t("tasks:detail.conflict.mine")}
              detail={t("tasks:detail.conflict.notSaved")}
              markdown={mine ?? ""}
            />
            <Text
              heading={
                by && by.id !== user?.id
                  ? t("tasks:detail.conflict.theirs", { name: by.name })
                  : t("tasks:detail.conflict.saved")
              }
              detail={at ? formatDateTime(at) : null}
              markdown={theirs}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="sm:mr-auto"
              onClick={async () => {
                if (await copyToClipboard(mine ?? "")) {
                  toast.success(t("tasks:detail.conflict.copied"));
                } else {
                  toast.error(t("tasks:detail.conflict.copyError"));
                }
              }}
            >
              {t("tasks:detail.conflict.copyMine")}
            </Button>
            {choices}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Alert>
  );
}

function Text({
  heading,
  detail,
  markdown,
}: {
  heading: string;
  detail: string | null;
  markdown: string;
}) {
  const { t } = useTranslation();
  return (
    <section className="min-w-0 rounded-lg border border-border">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 border-border border-b px-3 py-2">
        <h3 className="font-medium text-sm">{heading}</h3>
        {detail && (
          <span className="text-muted-foreground text-xs">{detail}</span>
        )}
      </header>
      <div className="max-h-[50vh] overflow-y-auto px-3 py-2 text-sm">
        {markdown.trim() ? (
          <MarkdownRenderer content={markdown} />
        ) : (
          <p className="text-muted-foreground">
            {t("tasks:detail.conflict.empty")}
          </p>
        )}
      </div>
    </section>
  );
}
