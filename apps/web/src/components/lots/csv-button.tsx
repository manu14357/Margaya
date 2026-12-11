import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

/** Downloads a CSV, and says when it doesn't hold every row. */
export function CsvButton({
  name,
  label,
  download,
  className,
}: {
  /** The file's name, without the day and the ending. */
  name: string;
  label?: string;
  download: () => Promise<{ blob: Blob; truncated: boolean }>;
  className?: string;
}) {
  const { t } = useTranslation();
  const text = label ?? t("records:export.button");
  const file = useMutation({
    mutationFn: download,
    onSuccess: ({ blob, truncated }) => {
      saveFile(blob, `${name}-${new Date().toISOString().slice(0, 10)}.csv`);
      if (truncated) toast.warning(t("records:export.truncated"));
    },
    onError: () => toast.error(t("records:export.error")),
  });
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn("h-7.5 text-xs sm:h-7.5 sm:text-xs", className)}
      title={text}
      loading={file.isPending}
      onClick={() => file.mutate()}
    >
      <Download aria-hidden />
      <span className="max-sm:sr-only">{text}</span>
    </Button>
  );
}
