import { createFileRoute } from "@tanstack/react-router";
import { AiGovernancePage } from "@/components/ai/ai-governance";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/ai-governance",
)({
  component: AiGovernancePage,
});
