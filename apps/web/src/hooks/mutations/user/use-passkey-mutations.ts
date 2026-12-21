import { useMutation, useQueryClient } from "@tanstack/react-query";
import { passkeysQueryKey } from "@/hooks/queries/user/use-passkeys";
import { addPasskey, removePasskey, renamePasskey } from "@/lib/passkeys";
import { withReauth } from "@/lib/reauth";

function useRefreshPasskeys() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: passkeysQueryKey });
}

export function useAddPasskey() {
  const refresh = useRefreshPasskeys();
  return useMutation({
    mutationFn: (name: string) => withReauth(() => addPasskey(name), "account"),
    onSuccess: refresh,
  });
}

export function useRenamePasskey() {
  const refresh = useRefreshPasskeys();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      renamePasskey(id, name),
    onSuccess: refresh,
  });
}

export function useRemovePasskey() {
  const refresh = useRefreshPasskeys();
  return useMutation({
    mutationFn: (id: string) => withReauth(() => removePasskey(id), "account"),
    onSuccess: refresh,
  });
}
