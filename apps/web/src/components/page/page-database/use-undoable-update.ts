import { normalizeDatabase } from "@margaya/editor-schema";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { revertChange } from "@/lib/page-database/revert";
import { toast } from "@/lib/toast";
import { useDatabase } from "./database-context";
import type { DatabaseChange } from "./use-database-store";

/** Deletes something and says so, with a way to take it back. */
export function useUndoableUpdate() {
  const { t } = useTranslation();
  const { data, update } = useDatabase();
  return useCallback(
    (change: DatabaseChange, message: string) => {
      const after = normalizeDatabase(change(data));
      update(change);
      toast.success(message, {
        action: {
          label: t("common:actions.undo"),
          onClick: () => update((now) => revertChange(now, data, after)),
        },
      });
    },
    [data, update, t],
  );
}
