import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { documentKeys } from "@/hooks/queries/inventory/use-documents";
import { readPreflight, readStatusConflict } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";
import { useDescribeStockProblem } from "./document-labels";

/**
 * Runs a stock change and shows what it answers with: problems and warnings
 * in the dialog (render `dialog` once), anything else through `onError` or a
 * toast. When someone else changed the document first, that is said in a toast
 * and `onChanged` runs. `run` resolves with true when the change went through
 * at once.
 */
export function useStockPosting(workspaceId: string) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const describe = useDescribeStockProblem();
  const preflight = usePreflight<boolean>();

  const run = async (
    send: (acknowledgedWarnings: string[]) => Promise<unknown>,
    options: {
      onDone?: () => void;
      onError?: (message: string) => void;
      onChanged?: () => void;
    } = {},
  ): Promise<boolean> => {
    const result = await preflight.run(async (codes) => {
      try {
        await send(codes);
      } catch (caught) {
        if (readPreflight(caught)) throw caught;
        if (readStatusConflict(caught)) {
          // Someone else was faster. What was asked no longer fits, so the
          // question goes away and the page shows what the document is now.
          toast.error(t("inventory:documents.toast.changed"));
          void queryClient.invalidateQueries({
            queryKey: documentKeys.all(workspaceId),
          });
          options.onChanged?.();
          return false;
        }
        const message = inventoryErrorText(
          caught,
          t("inventory:documents.toast.failed"),
        );
        if (options.onError) options.onError(message);
        else toast.error(message);
        return false;
      }
      options.onDone?.();
      return true;
    });
    return result === true;
  };

  return {
    run,
    pending: preflight.pending,
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}
