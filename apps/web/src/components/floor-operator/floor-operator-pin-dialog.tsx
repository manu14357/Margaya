import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FloorOperatorWithPin } from "@/fetchers/floor-operator/floor-operators";

/**
 * Shows an operator's new PIN. The API keeps only a hash, so this is the
 * one chance to read it; it is never copied anywhere by the app.
 */
export function FloorOperatorPinDialog({
  result,
  onClose,
}: {
  result: FloorOperatorWithPin | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={result !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("floorOperators:pin.title")}</DialogTitle>
          <DialogDescription>
            {t("floorOperators:pin.description", {
              name: result?.operator.name ?? "",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-4">
          <output
            aria-label={t("floorOperators:pin.label")}
            className="select-all rounded-lg border bg-muted px-4 py-3 ps-[calc(1rem+0.4em)] text-center font-mono text-3xl tabular-nums tracking-[0.4em]"
          >
            {result?.pin}
          </output>
          <ol className="list-decimal space-y-1 ps-5 text-muted-foreground text-sm">
            <li>{t("floorOperators:pin.step1")}</li>
            <li>{t("floorOperators:pin.step2")}</li>
          </ol>
          <Alert>
            <AlertDescription>
              {t("floorOperators:pin.warning")}
            </AlertDescription>
          </Alert>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={onClose}>{t("floorOperators:pin.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
