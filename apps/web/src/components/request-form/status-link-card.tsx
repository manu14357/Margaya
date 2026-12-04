import { Copy, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { generateLink } from "@/lib/generate-link";
import { toast } from "@/lib/toast";

/** After sending: the reporter's private status link, to copy or open. */
export function StatusLinkCard({ path }: { path: string }) {
  const { t } = useTranslation();
  const url = generateLink(path);
  return (
    <div className="w-full space-y-2 rounded-md border p-3 text-left">
      <p className="font-medium text-sm">
        {t("intake:publicForm.statusLinkTitle")}
      </p>
      <p className="text-muted-foreground text-xs">
        {t("intake:publicForm.statusLinkHint")}
      </p>
      <code className="block truncate rounded bg-muted px-2 py-1.5 text-xs">
        {url}
      </code>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void copyToClipboard(url).then((copied) => {
              if (copied) {
                toast.success(t("intake:publicForm.statusLinkCopied"));
              }
            })
          }
        >
          <Copy className="size-4" />
          {t("intake:publicForm.copyStatusLink")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          render={<a href={url} target="_blank" rel="noopener noreferrer" />}
        >
          <ExternalLink className="size-4" />
          {t("intake:publicForm.openStatus")}
        </Button>
      </div>
    </div>
  );
}
