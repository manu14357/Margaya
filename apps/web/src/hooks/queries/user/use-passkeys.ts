import { useQuery } from "@tanstack/react-query";
import { listPasskeys } from "@/lib/passkeys";

export const passkeysQueryKey = ["user", "passkeys"] as const;

/** The signed-in user's passkeys. */
function usePasskeys(enabled = true) {
  return useQuery({
    queryKey: passkeysQueryKey,
    queryFn: listPasskeys,
    enabled,
  });
}

export default usePasskeys;
