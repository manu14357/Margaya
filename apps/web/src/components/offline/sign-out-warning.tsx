import { useState } from "react";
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
import { unsyncedCount } from "@/lib/offline-tasks/runtime";

/**
 * Signing out wipes the device's offline data, changes not yet synced
 * included: say so first. `guard(signOut)` signs out at once when nothing
 * is waiting; `dialog` goes next to the menu.
 */
export function useSignOutGuard() {
  const { t } = useTranslation();
  const [proceed, setProceed] = useState<(() => void) | null>(null);
  const [count, setCount] = useState(0);

  const guard = (signOut: () => void) => {
    const waiting = unsyncedCount();
    if (waiting === 0) {
      signOut();
      return;
    }
    setCount(waiting);
    setProceed(() => signOut);
  };

  const dialog = (
    <AlertDialog
      open={proceed !== null}
      onOpenChange={(open) => !open && setProceed(null)}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("offline:signOut.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("offline:signOut.body", { count })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {t("offline:signOut.cancel")}
          </AlertDialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              const signOut = proceed;
              setProceed(null);
              signOut?.();
            }}
          >
            {t("offline:signOut.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );

  return { guard, dialog };
}
