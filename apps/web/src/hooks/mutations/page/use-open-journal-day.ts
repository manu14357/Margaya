import { useMutation, useQueryClient } from "@tanstack/react-query";
import openJournalDay from "@/fetchers/page/open-journal-day";
import { pageQueryKeys } from "@/hooks/queries/page/page-query-keys";
import { invalidatePageQueries } from "./invalidate-page-queries";

type Variables = { projectId: string; date: string; title?: string };

/** Opens (creating if needed) the caller's journal entry for a day. */
export function useOpenJournalDay() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, ...json }: Variables) =>
      openJournalDay(projectId, json),
    onSuccess: ({ created, page }, { projectId }) => {
      queryClient.setQueryData(pageQueryKeys.detail(page.id), page);
      if (created)
        invalidatePageQueries(queryClient, { projectIds: [projectId] });
    },
  });
}
