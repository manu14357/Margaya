import type { QueryClient } from "@tanstack/react-query";
import { implementationKeys } from "@/hooks/queries/implementation/use-implementation-hub";

// The Get started checklist follows every hint that can tick one of its
// steps: its own manual ticks, members, the company profile, projects,
// sites, apps, and module records (module steps). Called from
// lib/workspace-realtime.ts. The query is mounted only on its page, so the
// others just mark it stale.

const HUB_HINTS: ReadonlySet<string> = new Set([
  "IMPLEMENTATION_UPDATED",
  "WORKSPACE_MEMBERS_UPDATED",
  "WORKSPACE_UPDATED",
  "PROJECTS_UPDATED",
  "SITES_UPDATED",
  "WORKSPACE_APPS_UPDATED",
]);

export function invalidateImplementationOnHint(
  queryClient: QueryClient,
  message: {
    type?: string;
    workspaceId?: string | null;
    recordType?: string | null;
  },
): void {
  const type = message.type ?? "";
  const relevant =
    HUB_HINTS.has(type) ||
    type.endsWith("_CHANGED") ||
    Boolean(message.recordType);
  if (!relevant) return;
  void queryClient.invalidateQueries({
    queryKey: message.workspaceId
      ? implementationKeys.hub(message.workspaceId)
      : ["implementation"],
  });
}
