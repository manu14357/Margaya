import { useMutation } from "@tanstack/react-query";
import { submitMcpAuthorizationDecision } from "@/fetchers/mcp/submit-authorization-decision";
import { toast } from "@/lib/toast";

export function useMcpAuthorizationDecision() {
  return useMutation({
    mutationFn: ({
      requestId,
      approved,
      write,
    }: {
      requestId: string;
      approved: boolean;
      write?: boolean;
    }) => submitMcpAuthorizationDecision(requestId, approved, write),
    onError: (error) => toast.error(error.message),
  });
}
