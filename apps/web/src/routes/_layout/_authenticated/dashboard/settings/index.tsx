import { createFileRoute } from "@tanstack/react-router";
import { SettingsOverview } from "@/components/settings/settings-overview";

// Settings' front page: every group of settings as a card, with search.
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/",
)({
  component: SettingsOverview,
});
