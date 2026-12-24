import { DATABASE_LIMITS } from "@margaya/editor-schema";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { useDatabase } from "./database-context";

/** Whether another row fits; says so when it doesn't. */
export function useRowRoom(): () => boolean {
  const { t } = useTranslation();
  const { data } = useDatabase();
  const full = data.rows.length >= DATABASE_LIMITS.rows;
  return useCallback(() => {
    if (full) {
      toast.info(t("pages:database.full", { limit: DATABASE_LIMITS.rows }));
    }
    return !full;
  }, [full, t]);
}
