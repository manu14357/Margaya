import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listNotifyGroups,
  type NotifyTopic,
  setNotifyGroups,
} from "@/fetchers/notify-group/notify-groups";

export const notifyGroupKeys = {
  all: (workspaceId: string) => ["notify-groups", workspaceId] as const,
};

/** Every module event that can be told to groups, with its groups. */
export function useNotifyGroups(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: notifyGroupKeys.all(workspaceId),
    queryFn: () => listNotifyGroups(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useSetNotifyGroups(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { topic: NotifyTopic; groupIds: string[] }) =>
      setNotifyGroups(workspaceId, input.topic, input.groupIds),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: notifyGroupKeys.all(workspaceId),
      }),
  });
}
