import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * Asked only when BOMs use an older revision of the number: release, and
 * move those BOMs here in the same step (ticked by default).
 */
export function ReleaseRevisionDialog({
  code,
  lines,
  open,
  onOpenChange,
  onRelease,
  pending,
}: {
  code: string;
  /** BOM lines that use an older revision and would move. */
  lines: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRelease: (useInBoms: boolean) => void;
  pending?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [useInBoms, setUseInBoms] = useState(true);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setUseInBoms(true);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("items:revisions.releaseTitle", { code })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("items:revisions.releaseDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label
          htmlFor={`${id}-use`}
          className="flex items-start gap-2 px-6 text-sm"
        >
          <Checkbox
            id={`${id}-use`}
            className="mt-0.5"
            checked={useInBoms}
            onCheckedChange={(checked) => setUseInBoms(checked === true)}
          />
          {t("items:revisions.useInBoms", { count: lines })}
        </label>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {t("items:actions.cancel")}
          </AlertDialogClose>
          <Button loading={pending} onClick={() => onRelease(useInBoms)}>
            {t("items:revisions.release")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
