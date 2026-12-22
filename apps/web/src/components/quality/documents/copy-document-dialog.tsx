import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import duplicatePage from "@/fetchers/page/duplicate-page";
import type { DocumentDetail } from "@/fetchers/quality/documents";
import { useCopyDocument } from "@/hooks/mutations/quality/use-documents-mutations";
import { toast } from "@/lib/toast";
import { errorText } from "../quality-states";

/**
 * Copy a document as a new draft. Its page can be duplicated first, so the
 * two documents' texts can change apart; a file body is never copied.
 */
export function CopyDocumentDialog({
  workspaceId,
  document,
  canCreatePages,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  document: DocumentDetail;
  canCreatePages: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const ids = { title: useId(), ownPage: useId() };
  const copy = useCopyDocument(workspaceId, document.id);
  const body = document.revisions[0]?.body ?? null;
  // Only a page the caller can see (it has a name) can be duplicated.
  const page = body?.kind === "page" && body.id && body.name ? body : null;
  const mayDuplicate = Boolean(page) && canCreatePages;
  const [title, setTitle] = useState("");
  const [ownPage, setOwnPage] = useState(true);
  const [duplicating, setDuplicating] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle(
        t("quality:documents.copy.defaultTitle", { title: document.title }),
      );
      setOwnPage(true);
    }
  }, [open, document.title, t]);

  const submit = async () => {
    const name = title.trim();
    if (!name) return;
    try {
      let bodyPageId: string | undefined;
      if (page?.id && mayDuplicate && ownPage) {
        setDuplicating(true);
        bodyPageId = (await duplicatePage(page.id)).id;
      }
      const made = await copy.mutateAsync({
        title: name.slice(0, 200),
        ...(bodyPageId ? { bodyPageId } : {}),
      });
      toast.success(t("quality:documents.copy.done", { number: made.number }));
      onOpenChange(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/quality/documents/$documentId",
        params: { workspaceId, documentId: made.id },
      });
    } catch (caught) {
      toast.error(errorText(caught, t("quality:documents.copy.error")));
    } finally {
      setDuplicating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("quality:documents.copy.title")}</DialogTitle>
            <DialogDescription>
              {t("quality:documents.copy.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.title}>
                {t("quality:documents.fields.title")}
              </Label>
              <Input
                id={ids.title}
                value={title}
                maxLength={200}
                autoFocus
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            {mayDuplicate ? (
              <div className="space-y-1">
                <label
                  htmlFor={ids.ownPage}
                  className="flex items-center gap-2 text-sm"
                >
                  <Checkbox
                    id={ids.ownPage}
                    checked={ownPage}
                    onCheckedChange={(checked) => setOwnPage(checked === true)}
                  />
                  {t("quality:documents.copy.ownPage")}
                </label>
                <p className="text-muted-foreground text-xs">
                  {ownPage
                    ? t("quality:documents.copy.ownPageHint", {
                        page: page?.name,
                      })
                    : t("quality:documents.copy.samePageHint")}
                </p>
              </div>
            ) : page ? (
              <p className="text-muted-foreground text-xs">
                {t("quality:documents.copy.samePageHint")}
              </p>
            ) : body?.kind === "file" ? (
              <p className="text-muted-foreground text-xs">
                {t("quality:documents.copy.fileHint")}
              </p>
            ) : (
              <p className="text-muted-foreground text-xs">
                {t("quality:documents.copy.noTextHint")}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!title.trim()}
              loading={duplicating || copy.isPending}
            >
              {t("quality:documents.copy.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
