import { useMutation } from "@tanstack/react-query";
import { confirmPassword } from "@/fetchers/user/confirm-password";

/** Opens the recent sign-in window for passkey changes (10 minutes). */
export function useConfirmPassword() {
  return useMutation({
    mutationFn: (password: string) => confirmPassword(password),
  });
}
